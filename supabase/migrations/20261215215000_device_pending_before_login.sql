-- Kanca reddettiğinde Supabase kancanın yazdıklarını geri alıyor; bekleyen cihaz kaydı + yöneticiye bildirim
-- girişten hemen önceki login_gate / login_request adımında yapılır. Kötüye kullanıma karşı kişi başına saatte en çok 3 yeni cihaz.
create or replace function private.note_pending_device(uid uuid, h text, p_label text, p_ua text, ipaddr text, p_name text) returns void
language plpgsql security definer set search_path to '' as $$
declare dev_id uuid; who text; a record;
begin
  if exists (select 1 from public.user_devices where user_id = uid and key_hash = h) then return; end if;
  if (select count(*) from public.user_devices where user_id = uid and created_at > now() - interval '1 hour' and status = 'pending') >= 3 then return; end if;
  insert into public.user_devices (user_id, key_hash, label, user_agent, ip)
    values (uid, h, left(p_label, 80), left(p_ua, 400), ipaddr) returning id into dev_id;
  select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = uid;
  for a in select pr.id from public.profiles pr where pr.status = 'active' and pr.is_admin loop
    begin
      perform private.push_to_user(a.id, '🔐 Yeni cihaz giriş istiyor',
        coalesce(who, 'Bir kullanıcı') || coalesce(' (yazılan ad: ' || nullif(trim(p_name), '') || ')', '') || ' · ' || coalesce(left(p_label, 80), 'cihaz')
        || coalesce(' · IP ' || nullif(ipaddr, ''), '') || ' · Yönetim → Cihazlar', '/', 'device-' || dev_id);
    exception when others then null;
    end;
  end loop;
end $$;
revoke all on function private.note_pending_device(uuid, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.login_gate(p_email text, p_key text, p_label text, p_ua text) returns void
language plpgsql security definer set search_path to '' as $$
declare uid uuid; ipaddr text; h text;
begin
  if coalesce(length(p_key), 0) < 20 or coalesce(length(p_email), 0) < 3 then return; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then return; end if;
  if (select count(*) from private.login_attempts where user_id = uid and created_at > now() - interval '10 minutes') >= 20 then return; end if;
  ipaddr := left(trim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', 1)), 64);
  h := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  insert into private.login_attempts (user_id, key_hash, label, user_agent, ip) values (uid, h, left(p_label, 80), left(p_ua, 400), ipaddr);
  perform private.note_pending_device(uid, h, p_label, p_ua, ipaddr, null);
end $$;
