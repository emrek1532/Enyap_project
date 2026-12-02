-- Sipariş bekleyen teklif hatırlatması işe dönüşsün:
-- 1) Kişiye giden özet en eski bekleyen teklifi adıyla yazar; dokununca o teklif açılır ("Siparişe aldım" tek dokunuş).
-- 2) Sıklık 30 dk yerine günde 4 kez (İstanbul 09, 11, 14, 17; pazar hariç).
-- 3) Yöneticiye her sabah tek özet: kimde kaç sipariş bekleyen teklif var, en eskisi kaç gündür bekliyor.

create or replace function public.send_assigned_reminders() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  p record;
  n int := 0;
  t timestamp := now() at time zone 'Europe/Istanbul';
  c_notes int; c_req int; c_ord int;
  o record;
  parts text[];
  body text;
  url text;
begin
  if extract(hour from t) < 8 or extract(hour from t) >= 20 or extract(dow from t) = 0 then return 0; end if;
  for p in select pr.* from public.profiles pr where pr.status = 'active' loop
    select count(*) into c_notes from public.notes where assigned_to = p.id and not done;
    select count(*) into c_req from public.quote_requests
      where assigned_to = p.id and status in ('yeni', 'hazirlaniyor') and deleted_at is null;
    c_ord := 0; o := null;
    if not p.is_admin and coalesce(p.perms->>'quotes', 'none') = 'edit' then
      select count(*) into c_ord from public.quotes q
      where q.status = 'onaylandi' and q.approved_at is not null and q.processed_at is null
        and (coalesce(p.perms->>'others', 'edit') <> 'none' or q.owner_id = p.id or p.id = any(coalesce(q.shared_with, '{}')));
      if c_ord > 0 then
        select q.id, q.quote_number, q.customer_name, q.approved_at into o from public.quotes q
        where q.status = 'onaylandi' and q.approved_at is not null and q.processed_at is null
          and (coalesce(p.perms->>'others', 'edit') <> 'none' or q.owner_id = p.id or p.id = any(coalesce(q.shared_with, '{}')))
        order by q.approved_at limit 1;
      end if;
    end if;
    continue when c_notes + c_req + c_ord = 0;
    parts := '{}';
    if c_ord > 0 then parts := parts || (c_ord || ' sipariş bekleyen teklif'); end if;
    if c_req > 0 then parts := parts || (c_req || ' talep'); end if;
    if c_notes > 0 then parts := parts || (c_notes || ' görev/not'); end if;
    body := array_to_string(parts, ' · ') || '.';
    url := '/';
    if o.id is not null then
      body := body || ' En eski: ' || coalesce(o.quote_number, '-') || ' ' || coalesce(o.customer_name, '')
        || ' · ' || (current_date - (o.approved_at at time zone 'Europe/Istanbul')::date) || ' gündür bekliyor. Dokun, aç, "Siparişe aldım" de.';
      url := '/?open-quote=' || o.id;
    else
      body := body || ' Bitirince işaretlemeyi unutma.';
    end if;
    begin
      perform private.push_to_user(p.id, '⏰ Bekleyen işlerin var', body, url, 'assigned-reminder');
      n := n + 1;
    exception when others then null;
    end;
  end loop;
  return n;
end $$;
revoke execute on function public.send_assigned_reminders() from anon, authenticated, public;

-- Günde 4 kez: UTC 06,08,11,14 = İstanbul 09,11,14,17; pazartesi-cumartesi.
select cron.schedule('assigned-reminders', '0 6,8,11,14 * * 1-6', 'select public.send_assigned_reminders()');

-- Yöneticiye sabah özeti: kimde kaç sipariş bekleyen teklif var.
create or replace function public.send_order_waiting_digest() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  a record; p record;
  c int; oldest timestamptz;
  parts text[] := '{}';
  n int := 0;
begin
  for p in select pr.* from public.profiles pr
    where pr.status = 'active' and not pr.is_admin and coalesce(pr.perms->>'quotes', 'none') = 'edit' loop
    select count(*), min(q.approved_at) into c, oldest from public.quotes q
    where q.status = 'onaylandi' and q.approved_at is not null and q.processed_at is null
      and (coalesce(p.perms->>'others', 'edit') <> 'none' or q.owner_id = p.id or p.id = any(coalesce(q.shared_with, '{}')));
    continue when c = 0;
    parts := parts || (split_part(coalesce(nullif(p.full_name, ''), p.email), ' ', 1) || ': ' || c
      || ' (en eski ' || (current_date - (oldest at time zone 'Europe/Istanbul')::date) || ' gün)');
  end loop;
  if cardinality(parts) = 0 then return 0; end if;
  for a in select pr.id from public.profiles pr where pr.status = 'active' and pr.is_admin loop
    begin
      perform private.push_to_user(a.id, '📋 Siparişe alınmamış onaylı teklifler',
        array_to_string(parts, ' · '), '/', 'order-waiting-digest');
      n := n + 1;
    exception when others then null;
    end;
  end loop;
  return n;
end $$;
revoke execute on function public.send_order_waiting_digest() from anon, authenticated, public;

-- UTC 05:31 = İstanbul 08:31, pazartesi-cumartesi.
select cron.schedule('order-waiting-digest', '31 5 * * 1-6', 'select public.send_order_waiting_digest()');
