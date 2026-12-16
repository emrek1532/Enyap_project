-- Cihaz yönetimi: onayı kaldır, sil (listeden çıkar; cihaz yeniden onay ister), ad değiştir.
-- Girişte ad soyad da istenir: denemeye ve cihaza yazılır, yönetici listede görür (profildeki adla uyuşmazsa uyarı).

alter table private.login_attempts add column if not exists login_name text;
alter table public.user_devices add column if not exists login_name text;
alter table public.user_devices add column if not exists removed_at timestamptz;

-- Girişten hemen önce (oturumsuz): ad soyad ile birlikte giriş denemesi
create or replace function public.login_request(p_email text, p_key text, p_label text, p_ua text, p_name text) returns void
language plpgsql security definer set search_path to '' as $$
declare uid uuid; ipaddr text;
begin
  if coalesce(length(p_key), 0) < 20 or coalesce(length(p_email), 0) < 3 then return; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then return; end if;
  if (select count(*) from private.login_attempts where user_id = uid and created_at > now() - interval '10 minutes') >= 20 then return; end if;
  ipaddr := left(trim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', 1)), 64);
  insert into private.login_attempts (user_id, key_hash, label, user_agent, ip, login_name)
    values (uid, encode(sha256(convert_to(p_key, 'UTF8')), 'hex'), left(p_label, 80), left(p_ua, 400), ipaddr, nullif(left(trim(p_name), 80), ''));
  -- Kanca reddedince yazdıkları geri alınır; bekleyen cihaz + bildirim burada (20261216060000)
  perform private.note_pending_device(uid, encode(sha256(convert_to(p_key, 'UTF8')), 'hex'), p_label, p_ua, ipaddr, p_name);
  update public.user_devices set login_name = coalesce(nullif(left(trim(p_name), 80), ''), login_name)
    where user_id = uid and key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
end $$;
revoke execute on function public.login_request(text, text, text, text, text) from public;
grant execute on function public.login_request(text, text, text, text, text) to anon, authenticated;

-- Kanca: girişte yazılan adı cihaza yazar (gerisi aynı)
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
  if method = 'token_refresh' then
    if exists (select 1 from private.device_sessions ds join public.user_devices d on d.id = ds.device_id
               where ds.session_id = sid and d.user_id = uid and d.status = 'approved') then
      return event;
    end if;
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Bu cihazın onayı yok. Yeniden giriş yapın.'));
  end if;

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
  -- Silinmiş cihaz yeniden girmek isterse listeye "bekliyor" olarak döner
  if dev.id is not null and dev.removed_at is not null then
    update public.user_devices set removed_at = null, status = 'pending', login_name = coalesce(att.login_name, login_name), last_seen = now()
      where id = dev.id returning * into dev;
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Bu cihaz yönetici onayı bekliyor. Onaylandıktan sonra tekrar giriş yapın.'));
  end if;
  if dev.id is null then
    insert into public.user_devices (user_id, key_hash, label, user_agent, ip, login_name)
      values (uid, att.key_hash, att.label, att.user_agent, att.ip, att.login_name) returning * into dev;
    select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = uid;
    for a in select pr.id from public.profiles pr where pr.status = 'active' and pr.is_admin loop
      begin
        perform private.push_to_user(a.id, '🔐 Yeni cihaz giriş istiyor',
          coalesce(who, 'Bir kullanıcı') || coalesce(' (yazılan ad: ' || att.login_name || ')', '') || ' · ' || coalesce(att.label, 'cihaz')
          || coalesce(' · IP ' || att.ip, '') || ' · Yönetim → Cihazlar', '/', 'device-' || dev.id);
      exception when others then null;
      end;
    end loop;
  else
    update public.user_devices set last_seen = now(), ip = coalesce(att.ip, ip), user_agent = coalesce(att.user_agent, user_agent),
      login_name = coalesce(att.login_name, login_name)
      where id = dev.id;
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

-- Yönetici: onayla / onayı kaldır (beklet) / engelle / sil (removed) ya da yalnız ad değiştir (p_status null)
create or replace function public.set_device_status(p_id uuid, p_status text, p_label text default null) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_admin() then raise exception 'Yetki yok'; end if;
  if p_status is not null and p_status not in ('pending', 'approved', 'blocked', 'removed') then raise exception 'Geçersiz durum'; end if;
  if p_status is null then
    update public.user_devices set label = coalesce(nullif(left(trim(p_label), 80), ''), label) where id = p_id;
    return;
  end if;
  if p_status = 'removed' then
    -- Listeden çıkar: anahtar unutulur, cihaz bir daha girmek isterse yeniden onay ister
    update public.user_devices set status = 'pending', key_hash = null, removed_at = now(), decided_by = auth.uid(), decided_at = now()
      where id = p_id;
  else
    update public.user_devices set status = p_status, decided_by = auth.uid(), decided_at = now(),
      label = coalesce(nullif(left(trim(p_label), 80), ''), label)
      where id = p_id;
  end if;
  -- Onaylı olmayan cihazın açık oturumları kapanır
  if p_status <> 'approved' then
    update auth.sessions set not_after = now()
      where not_after is null and id in (select session_id from private.device_sessions where device_id = p_id);
    update auth.refresh_tokens set revoked = true, updated_at = now()
      where not revoked and session_id in (select session_id from private.device_sessions where device_id = p_id);
  end if;
end $$;

-- Eski oturum benimseme kuralı silinmiş cihaza uygulanmaz
create or replace function public.register_device(p_key text, p_label text, p_ua text) returns text
language plpgsql security definer set search_path to '' as $$
declare
  uid uuid := auth.uid();
  sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  h text;
  dev public.user_devices;
  ipaddr text;
begin
  if uid is null or sid is null or coalesce(length(p_key), 0) < 20 then return 'none'; end if;
  h := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  ipaddr := left(trim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', 1)), 64);
  select * into dev from public.user_devices where user_id = uid and key_hash = h;
  if not found then
    select d.* into dev from private.device_sessions ds join public.user_devices d on d.id = ds.device_id
      where ds.session_id = sid and d.user_id = uid and d.key_hash is null and d.removed_at is null and d.status = 'approved';
    if found then
      update public.user_devices set key_hash = h where id = dev.id;
    else
      -- Girişi kancadan geçmemiş oturum: cihaz kaydı açılmaz, onaysız sayılır
      return 'pending';
    end if;
  end if;
  insert into private.device_sessions (session_id, device_id) values (sid, dev.id)
    on conflict (session_id) do update set device_id = excluded.device_id, bound_at = now();
  update public.user_devices set last_seen = now(), user_agent = coalesce(left(p_ua, 400), user_agent),
    ip = coalesce(nullif(ipaddr, ''), ip) where id = dev.id;
  return case when dev.removed_at is not null then 'pending' else dev.status end;
end $$;
