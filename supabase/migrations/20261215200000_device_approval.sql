-- Cihaz onayı: yönetici onaylamadığı cihaz/tarayıcı veriye ulaşamaz.
-- Her tarayıcı rastgele bir cihaz anahtarı üretir (yalnız o cihazda durur; sunucuda sha256 özeti).
-- Girişte register_device oturumu (JWT session_id) cihaza bağlar. Yetki fonksiyonları
-- (is_active, is_admin, can, can_remove) yalnız onaylı cihazın oturumunda true döner;
-- böylece tablo, dosya, RPC, canlı güncelleme ve Worker hepsi aynı kilide takılır.

create table if not exists public.user_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  key_hash text,
  label text,
  user_agent text,
  ip text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'blocked')),
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  unique (user_id, key_hash)
);
create index if not exists user_devices_status on public.user_devices (status, created_at desc);
alter table public.user_devices enable row level security;
-- Okuma: kişi kendi cihazlarını, yönetici hepsini. Yazma yalnız RPC ile.
create policy user_devices_read on public.user_devices for select
  using (user_id = (select auth.uid()) or (select public.is_admin()));

create table if not exists private.device_sessions (
  session_id uuid primary key,
  device_id uuid not null,
  bound_at timestamptz not null default now()
);
create index if not exists device_sessions_device on private.device_sessions (device_id);

-- Bu oturum onaylı bir cihaza mı ait?
create or replace function private.device_ok() returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from private.device_sessions ds
    join public.user_devices d on d.id = ds.device_id
    where ds.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
      and d.user_id = auth.uid() and d.status = 'approved')
$$;

-- Yetki fonksiyonları: eski kurala ek olarak onaylı cihaz şartı
create or replace function public.is_active() returns boolean
language sql stable security definer set search_path to '' as $$
  select coalesce((select status = 'active' from public.profiles where id = auth.uid()), false) and private.device_ok()
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path to '' as $$
  select coalesce((select is_admin and status = 'active' from public.profiles where id = auth.uid()), false) and private.device_ok()
$$;

create or replace function public.can_remove() returns boolean
language sql stable security definer set search_path to '' as $$
  select coalesce((
    select status = 'active' and (is_admin or coalesce(perms->>'remove', 'edit') <> 'none')
    from public.profiles where id = auth.uid()), false) and private.device_ok()
$$;

create or replace function public.can(m text, lvl text) returns boolean
language sql stable security definer set search_path to '' as $$
  select coalesce((
    select status = 'active' and (is_admin or
      case when lvl = 'view'
        then coalesce(perms->>m, case m when 'customers' then 'edit' when 'reports' then coalesce(perms->>'quotes','none') else 'none' end) in ('view','edit')
        else coalesce(perms->>m, case m when 'customers' then 'edit' else 'none' end) = 'edit' end)
    from public.profiles where id = auth.uid()), false) and private.device_ok()
$$;

-- Bildirim kutusu da onaylı cihaz ister
do $$
declare pol text;
begin
  for pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'notification_log' and cmd = 'SELECT' and qual = '(user_id = auth.uid())' loop
    execute format('alter policy %I on public.notification_log using (user_id = (select auth.uid()) and (select public.is_active()))', pol);
  end loop;
end $$;

-- Girişte çağrılır: cihazı kaydeder, oturumu bağlar, durumu döner (approved / pending / blocked / none)
create or replace function public.register_device(p_key text, p_label text, p_ua text) returns text
language plpgsql security definer set search_path to '' as $$
declare
  uid uuid := auth.uid();
  sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  h text;
  dev public.user_devices;
  ipaddr text;
  who text;
  a record;
begin
  if uid is null or sid is null or coalesce(length(p_key), 0) < 20 then return 'none'; end if;
  h := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  ipaddr := left(trim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', 1)), 64);

  select * into dev from public.user_devices where user_id = uid and key_hash = h;
  if not found then
    -- Cihaz onayından önce açık kalan (onaylı, anahtarsız) oturum: anahtarı bu cihaza yaz
    select d.* into dev from private.device_sessions ds join public.user_devices d on d.id = ds.device_id
      where ds.session_id = sid and d.user_id = uid and d.key_hash is null;
    if found then
      update public.user_devices set key_hash = h where id = dev.id;
    else
      insert into public.user_devices (user_id, key_hash, label, user_agent, ip)
        values (uid, h, left(p_label, 80), left(p_ua, 400), ipaddr) returning * into dev;
      select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = uid;
      for a in select pr.id from public.profiles pr where pr.status = 'active' and pr.is_admin loop
        begin
          perform private.push_to_user(a.id, '🔐 Yeni cihaz onay bekliyor',
            coalesce(who, 'Bir kullanıcı') || ' · ' || coalesce(left(p_label, 80), 'cihaz') || ' · Yönetim → Cihazlar', '/', 'device-' || dev.id);
        exception when others then null;
        end;
      end loop;
    end if;
  end if;

  insert into private.device_sessions (session_id, device_id) values (sid, dev.id)
    on conflict (session_id) do update set device_id = excluded.device_id, bound_at = now();
  update public.user_devices set last_seen = now(), user_agent = coalesce(left(p_ua, 400), user_agent),
    ip = coalesce(nullif(ipaddr, ''), ip), label = coalesce(label, left(p_label, 80))
    where id = dev.id;
  return dev.status;
end $$;

-- Yönetici: onayla / engelle / beklet, adını değiştir
create or replace function public.set_device_status(p_id uuid, p_status text, p_label text default null) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_admin() then raise exception 'Yetki yok'; end if;
  if p_status not in ('pending', 'approved', 'blocked') then raise exception 'Geçersiz durum'; end if;
  update public.user_devices set status = p_status, decided_by = auth.uid(), decided_at = now(),
    label = coalesce(nullif(trim(p_label), ''), label)
    where id = p_id;
  -- Engellenen cihazın açık oturumları kapanır
  if p_status = 'blocked' then
    update auth.sessions set not_after = now()
      where id in (select session_id from private.device_sessions where device_id = p_id);
    update auth.refresh_tokens set revoked = true, updated_at = now()
      where not revoked and session_id in (select session_id from private.device_sessions where device_id = p_id);
  end if;
end $$;

revoke execute on function public.register_device(text, text, text) from public, anon;
revoke execute on function public.set_device_status(uuid, text, text) from public, anon;
grant execute on function public.register_device(text, text, text), public.set_device_status(uuid, text, text) to authenticated;
revoke all on function private.device_ok() from public, anon;

-- Geçiş: yöneticinin şu an açık kalan 3 cihazı onaylı başlar (Android telefon, Windows, iPad)
do $$
declare r record; d uuid;
begin
  for r in select s.id sid, s.user_id, s.user_agent, host(s.ip) ip, v.label from auth.sessions s
    join (values ('05499281-7a69-4eb1-9520-49d7080a8def'::uuid, 'Android telefon'),
                 ('46ec65bc-3a80-4280-b76c-33a9d5c7809a'::uuid, 'Windows bilgisayar'),
                 ('93c7c4c8-2aae-4fe8-bf7d-2d5068dc08ae'::uuid, 'iPad')) v(id, label) on v.id = s.id
  loop
    insert into public.user_devices (user_id, label, user_agent, ip, status, decided_at)
      values (r.user_id, r.label, r.user_agent, r.ip, 'approved', now()) returning id into d;
    insert into private.device_sessions (session_id, device_id) values (r.sid, d) on conflict do nothing;
  end loop;
end $$;
