-- Uygulamaya bakılmıyor uyarısı + yöneticiye günlük çalışma raporu.
-- 1) Son görülme artık uygulama her öne geldiğinde yazılır (istemci en fazla 10 dk'da bir çağırır);
--    30 dk'dan uzun aradan sonra gelen her açılış "giriş" sayılır (profile_visits).
-- 2) Mesai içinde (09-18, pzt-cmt) 3 saat bakmayan kişiye bildirim; 1 saat sonra hâlâ bakmadıysa yöneticiye.
-- 3) Yöneticiye her akşam 18:13 kişi başına: giriş sayısı, son görülme, güncellenen teklif,
--    siparişe alınan, biten görev, bekleyen iş.

create table if not exists public.profile_visits (
  id bigserial primary key,
  user_id uuid not null,
  at timestamptz not null default now()
);
create index if not exists profile_visits_user_at on public.profile_visits (user_id, at);
alter table public.profile_visits enable row level security;

create table if not exists private.idle_alerts (
  user_id uuid primary key,
  user_at timestamptz,
  admin_at timestamptz
);

create or replace function public.touch_profile() returns void
language plpgsql security definer set search_path = '' as $$
declare prev timestamptz;
begin
  select last_seen into prev from public.profiles where id = auth.uid();
  if not found then return; end if;
  if prev is null or prev < now() - interval '30 minutes' then
    insert into public.profile_visits (user_id) values (auth.uid());
  end if;
  update public.profiles set last_seen = now() where id = auth.uid();
end $$;

-- Ad karşılaştırma (updated_by gibi alanlar ad yazar; büyük/küçük ve I/ı farkını yok say)
create or replace function private.same_name(a text, b text) returns boolean
language sql immutable set search_path = '' as $$
  select lower(translate(coalesce(a, ''), 'IİıÇŞĞÜÖ', 'iiiçşğüö')) = lower(translate(coalesce(b, ''), 'IİıÇŞĞÜÖ', 'iiiçşğüö'))
$$;

create or replace function private.pending_work(uid uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare p public.profiles; c_notes int; c_req int; c_ord int := 0; parts text[] := '{}';
begin
  select * into p from public.profiles where id = uid;
  select count(*) into c_notes from public.notes where assigned_to = p.id and not done;
  select count(*) into c_req from public.quote_requests
    where assigned_to = p.id and status in ('yeni', 'hazirlaniyor') and deleted_at is null;
  if not p.is_admin and coalesce(p.perms->>'quotes', 'none') = 'edit' then
    select count(*) into c_ord from public.quotes q
    where q.status = 'onaylandi' and q.approved_at is not null and q.processed_at is null
      and (coalesce(p.perms->>'others', 'edit') <> 'none' or q.owner_id = p.id or p.id = any(coalesce(q.shared_with, '{}')));
  end if;
  if c_ord > 0 then parts := parts || (c_ord || ' sipariş bekleyen teklif'); end if;
  if c_req > 0 then parts := parts || (c_req || ' talep'); end if;
  if c_notes > 0 then parts := parts || (c_notes || ' görev'); end if;
  return array_to_string(parts, ' · ');
end $$;

create or replace function public.send_idle_alerts() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  p record; a record; al record;
  t timestamp := now() at time zone 'Europe/Istanbul';
  day_start timestamptz := (date_trunc('day', now() at time zone 'Europe/Istanbul') + interval '9 hours') at time zone 'Europe/Istanbul';
  eff timestamptz;
  work text;
  nm text;
  n int := 0;
begin
  if extract(hour from t) < 9 or extract(hour from t) >= 19 or extract(dow from t) = 0 then return 0; end if;
  for p in select pr.* from public.profiles pr where pr.status = 'active' and not pr.is_admin loop
    eff := greatest(coalesce(p.last_seen, day_start), day_start);
    continue when now() - eff < interval '3 hours';
    select * into al from private.idle_alerts where user_id = p.id;
    work := private.pending_work(p.id);
    nm := split_part(coalesce(nullif(p.full_name, ''), p.email), ' ', 1);
    if al.user_at is null or al.user_at < eff then
      begin
        perform private.push_to_user(p.id, '👀 3 saattir bakmadın',
          case when work = '' then 'Uygulamaya bir göz at; yeni talep veya teklif gelmiş olabilir.'
               else 'Seni bekleyenler: ' || work || '. Dokun, aç.' end, '/', 'idle-alert');
        n := n + 1;
      exception when others then null;
      end;
      insert into private.idle_alerts (user_id, user_at) values (p.id, now())
        on conflict (user_id) do update set user_at = now();
    elsif now() - al.user_at >= interval '1 hour' and (al.admin_at is null or al.admin_at < eff) then
      for a in select pr.id from public.profiles pr where pr.status = 'active' and pr.is_admin loop
        begin
          perform private.push_to_user(a.id, '⚠️ ' || nm || ' uygulamaya bakmıyor',
            nm || ' ' || extract(hour from now() - eff)::int || ' saattir uygulamayı açmadı'
            || case when p.last_seen is null then '' else ' (son: ' || to_char(p.last_seen at time zone 'Europe/Istanbul', 'DD.MM HH24:MI') || ')' end
            || case when work = '' then '.' else '. Bekleyen: ' || work || '.' end, '/', 'idle-admin-' || p.id);
          n := n + 1;
        exception when others then null;
        end;
      end loop;
      update private.idle_alerts set admin_at = now() where user_id = p.id;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.send_idle_alerts() from anon, authenticated, public;

-- Saat başı 5 geçe, İstanbul 10:05-18:05 (UTC 07-15), pzt-cmt.
select cron.schedule('idle-alerts', '5 7-15 * * 1-6', 'select public.send_idle_alerts()');

create or replace function public.send_daily_work_report() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  p record; a record;
  d0 timestamptz := date_trunc('day', now() at time zone 'Europe/Istanbul') at time zone 'Europe/Istanbul';
  c_vis int; c_upd int; c_new int; c_proc int; c_done int;
  work text; line text;
  lines text[] := '{}';
  n int := 0;
begin
  if extract(dow from now() at time zone 'Europe/Istanbul') = 0 then return 0; end if;
  for p in select pr.* from public.profiles pr where pr.status = 'active' and not pr.is_admin loop
    select count(*) into c_vis from public.profile_visits where user_id = p.id and at >= d0;
    select count(*) into c_upd from public.quotes where updated_at >= d0 and private.same_name(updated_by, p.full_name);
    select count(*) into c_proc from public.quotes where processed_at >= d0 and private.same_name(processed_by, p.full_name);
    select count(*) into c_done from public.notes where done_at >= d0 and private.same_name(done_by, p.full_name);
    select count(*) into c_new from public.quote_requests where created_at >= d0 and created_by = p.id;
    work := private.pending_work(p.id);
    line := split_part(coalesce(nullif(p.full_name, ''), p.email), ' ', 1) || ': '
      || case when p.last_seen is null or p.last_seen < d0 then 'bugün hiç girmedi'
              else c_vis || ' giriş, son ' || to_char(p.last_seen at time zone 'Europe/Istanbul', 'HH24:MI') end
      || ' · ' || c_upd || ' teklif işledi'
      || case when c_proc > 0 then ', ' || c_proc || ' siparişe aldı' else '' end
      || case when c_new > 0 then ', ' || c_new || ' talep girdi' else '' end
      || case when c_done > 0 then ', ' || c_done || ' görev bitirdi' else '' end
      || case when work = '' then '' else ' · bekleyen: ' || work end;
    lines := lines || line;
  end loop;
  if cardinality(lines) = 0 then return 0; end if;
  for a in select pr.id from public.profiles pr where pr.status = 'active' and pr.is_admin loop
    begin
      perform private.push_to_user(a.id, '📊 Bugün ekip', array_to_string(lines, E'\n'), '/', 'daily-work-report');
      n := n + 1;
    exception when others then null;
    end;
  end loop;
  return n;
end $$;
revoke execute on function public.send_daily_work_report() from anon, authenticated, public;

-- İstanbul 18:13 (UTC 15:13), pzt-cmt.
select cron.schedule('daily-work-report', '13 15 * * 1-6', 'select public.send_daily_work_report()');
