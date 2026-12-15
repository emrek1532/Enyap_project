-- Cihaz onayı girişte: onaysız cihaz şifre doğru olsa da oturum (token) alamaz.
-- 1) Giriş ekranı önce login_gate(email, cihaz anahtarı) çağırır: kısa ömürlü giriş denemesi yazılır.
-- 2) Supabase "Customize Access Token" kancası (custom_access_token_hook) token verirken bakar:
--    - Şifreyle giriş: son 2 dk'daki denemenin cihazı onaylıysa oturum o cihaza bağlanır, değilse reddedilir
--      (şifre doğruysa cihaz "onay bekliyor" olarak eklenir, yöneticiye bildirim gider).
--    - Token yenileme: oturum onaylı cihaza bağlı değilse reddedilir (engellenen cihaz düşer).
-- Kanca Supabase panelinden açılır: Authentication → Hooks → Customize Access Token → public.custom_access_token_hook

create table if not exists private.login_attempts (
  id bigserial primary key,
  user_id uuid not null,
  key_hash text not null,
  label text,
  user_agent text,
  ip text,
  created_at timestamptz not null default now(),
  used_at timestamptz
);
create index if not exists login_attempts_user on private.login_attempts (user_id, created_at desc);

-- Girişten hemen önce (oturumsuz) çağrılır; e-postanın var olup olmadığını belli etmez
create or replace function public.login_gate(p_email text, p_key text, p_label text, p_ua text) returns void
language plpgsql security definer set search_path to '' as $$
declare uid uuid; ipaddr text;
begin
  if coalesce(length(p_key), 0) < 20 or coalesce(length(p_email), 0) < 3 then return; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then return; end if;
  -- Aşırı deneme sınırı: kişi başına son 10 dk'da en çok 20
  if (select count(*) from private.login_attempts where user_id = uid and created_at > now() - interval '10 minutes') >= 20 then return; end if;
  ipaddr := left(trim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', 1)), 64);
  insert into private.login_attempts (user_id, key_hash, label, user_agent, ip)
    values (uid, encode(sha256(convert_to(p_key, 'UTF8')), 'hex'), left(p_label, 80), left(p_ua, 400), ipaddr);
end $$;
revoke execute on function public.login_gate(text, text, text, text) from public;
grant execute on function public.login_gate(text, text, text, text) to anon, authenticated;

create or replace function public.custom_access_token_hook(event jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  uid uuid := (event ->> 'user_id')::uuid;
  sid uuid := nullif(event -> 'claims' ->> 'session_id', '')::uuid;
  method text := coalesce(event ->> 'authentication_method', '');
  att private.login_attempts;
  dev public.user_devices;
  who text;
  a record;
begin
  -- Yenileme: oturum onaylı cihaza bağlı olmalı
  if method = 'token_refresh' then
    if exists (select 1 from private.device_sessions ds join public.user_devices d on d.id = ds.device_id
               where ds.session_id = sid and d.user_id = uid and d.status = 'approved') then
      return event;
    end if;
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Bu cihazın onayı yok. Yeniden giriş yapın.'));
  end if;

  -- Yeni giriş: son 2 dk'daki denemeler; onaylı cihazı olan önce
  select la.* into att from private.login_attempts la
    left join public.user_devices d on d.user_id = la.user_id and d.key_hash = la.key_hash
    where la.user_id = uid and la.used_at is null and la.created_at > now() - interval '2 minutes'
    order by (d.status = 'approved') desc nulls last, la.created_at desc
    limit 1;
  if att.id is null then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Bu cihazdan giriş kapalı. Uygulamayı yenileyip tekrar deneyin.'));
  end if;
  update private.login_attempts set used_at = now() where id = att.id;

  select * into dev from public.user_devices where user_id = uid and key_hash = att.key_hash;
  if dev.id is null then
    insert into public.user_devices (user_id, key_hash, label, user_agent, ip)
      values (uid, att.key_hash, att.label, att.user_agent, att.ip) returning * into dev;
    select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = uid;
    for a in select pr.id from public.profiles pr where pr.status = 'active' and pr.is_admin loop
      begin
        perform private.push_to_user(a.id, '🔐 Yeni cihaz giriş istiyor',
          coalesce(who, 'Bir kullanıcı') || ' · ' || coalesce(att.label, 'cihaz') || coalesce(' · IP ' || att.ip, '') || ' · Yönetim → Cihazlar', '/', 'device-' || dev.id);
      exception when others then null;
      end;
    end loop;
  else
    update public.user_devices set last_seen = now(), ip = coalesce(att.ip, ip), user_agent = coalesce(att.user_agent, user_agent) where id = dev.id;
  end if;

  if dev.status = 'approved' then
    if sid is not null then
      insert into private.device_sessions (session_id, device_id) values (sid, dev.id)
        on conflict (session_id) do update set device_id = excluded.device_id, bound_at = now();
    end if;
    return event;
  elsif dev.status = 'blocked' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Bu cihaz engellendi.'));
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Bu cihaz yönetici onayı bekliyor. Onaylandıktan sonra tekrar giriş yapın.'));
end $$;

grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook(jsonb) from public, anon, authenticated;
