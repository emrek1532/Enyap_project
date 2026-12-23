-- "Bekleyen işlerin var" bildirimi: sipariş bekleyen teklif yokken `o := null` kaydı tanımsız kalıyor
-- (record "o" is not assigned yet), o saatteki hatırlatma hiç kimseye gitmiyordu. Ayrı değişkenlere çevrildi; metin aynı.
create or replace function public.send_assigned_reminders() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  p record;
  n int := 0;
  t timestamp := now() at time zone 'Europe/Istanbul';
  c_notes int; c_req int; c_ord int;
  o_id text; o_no text; o_name text; o_at timestamptz;
  parts text[];
  body text;
  url text;
begin
  if extract(hour from t) < 8 or extract(hour from t) >= 20 or extract(dow from t) = 0 then return 0; end if;
  for p in select pr.* from public.profiles pr where pr.status = 'active' loop
    select count(*) into c_notes from public.notes where assigned_to = p.id and not done;
    select count(*) into c_req from public.quote_requests
      where assigned_to = p.id and status in ('yeni', 'hazirlaniyor') and deleted_at is null;
    c_ord := 0; o_id := null; o_no := null; o_name := null; o_at := null;
    if not p.is_admin and coalesce(p.perms->>'quotes', 'none') = 'edit' then
      select count(*) into c_ord from public.quotes q
      where q.status = 'onaylandi' and q.approved_at is not null and q.processed_at is null
        and (coalesce(p.perms->>'others', 'edit') <> 'none' or q.owner_id = p.id or p.id = any(coalesce(q.shared_with, '{}')));
      if c_ord > 0 then
        select q.id, q.quote_number, q.customer_name, q.approved_at into o_id, o_no, o_name, o_at from public.quotes q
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
    if o_id is not null then
      body := body || ' En eski: ' || coalesce(o_no, '-') || ' ' || coalesce(o_name, '')
        || ' · ' || (current_date - (o_at at time zone 'Europe/Istanbul')::date) || ' gündür bekliyor. Dokun, aç, "Siparişe aldım" de.';
      url := '/?open-quote=' || o_id;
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
