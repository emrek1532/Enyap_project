-- Talepten hazırlanan teklif için onay adımı: yönetici olmayan kişi teklifi kaydedince talep "Onay bekliyor" olur
-- (check_state = bekliyor; durum hazirlaniyor kalır), teklif uygulamada Teklifler'de görünmez.
-- Yönetici ya da talebi giren (hazırlayan kendisi değilse) "Onayla" (durum yuklendi) ya da "Revize iste" (not ile) der.
alter table public.quote_requests
  add column if not exists check_state text check (check_state in ('bekliyor', 'revize', 'onaylandi')),
  add column if not exists check_note text,
  add column if not exists checked_by uuid references public.profiles(id),
  add column if not exists checked_at timestamptz;

-- Onay / revize yalnız onaylayabilen kişi; bekleyen talep onaysız "yüklendi" yapılamaz
create or replace function private.quote_requests_check_guard() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  approver boolean := auth.uid() is null or public.is_admin()
    or (old.created_by = auth.uid() and old.assigned_to is distinct from auth.uid());
begin
  if new.check_state is distinct from old.check_state and new.check_state in ('onaylandi', 'revize') then
    if not approver then raise exception 'Teklifi yalnız yönetici ya da talebi giren onaylayabilir'; end if;
    new.checked_by := auth.uid();
    new.checked_at := now();
  end if;
  if old.check_state in ('bekliyor', 'revize') and new.status = 'yuklendi' and old.status <> 'yuklendi'
     and new.check_state is not distinct from old.check_state and not approver then
    raise exception 'Teklif onay bekliyor';
  end if;
  return new;
end $$;
create or replace trigger quote_requests_check_guard before update on public.quote_requests
  for each row execute function private.quote_requests_check_guard();

-- Bildirimler (önceki sürüm + onay adımı)
create or replace function private.quote_requests_notify() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  who text;
  how text;
  a record;
begin
  select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = auth.uid();
  if new.assigned_to is not null and new.assigned_to is distinct from auth.uid()
     and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to) and new.status in ('yeni', 'hazirlaniyor') then
    perform private.push_to_user(new.assigned_to, 'Yeni müşteri talebi',
      new.customer_name || ' için yeni talep' || coalesce(' (' || who || ')', '') || coalesce(': ' || left(new.note, 80), ''),
      '/?open-request=' || new.id, 'req-' || new.id);
  end if;
  if tg_op = 'UPDATE' and new.status = 'hazirlaniyor' and old.status is distinct from 'hazirlaniyor'
     and new.created_by is not null and new.created_by is distinct from auth.uid() then
    perform private.push_to_user(new.created_by, '🛠 Talep hazırlanıyor',
      coalesce(who, 'Ekip') || ', ' || new.customer_name || ' talebinin teklifini hazırlamaya başladı.',
      '/?open-request=' || new.id, 'req-prep-' || new.id);
  end if;
  -- Teklif onaya gönderildi: yöneticiler + talebi giren
  if tg_op = 'UPDATE' and new.check_state = 'bekliyor' and old.check_state is distinct from 'bekliyor' then
    for a in
      select id from public.profiles where id is distinct from auth.uid() and status = 'active'
        and (is_admin or id = new.created_by)
    loop
      perform private.push_to_user(a.id, '🔎 Teklif onay bekliyor' || coalesce(' · ' || who, ''),
        new.customer_name || ' talebinin teklifi onayınızı bekliyor. Dokunun, inceleyin.',
        '/?open-request=' || new.id, 'req-check-' || new.id);
    end loop;
  end if;
  -- Revize istendi: hazırlayana
  if tg_op = 'UPDATE' and new.check_state = 'revize' and old.check_state is distinct from 'revize'
     and new.assigned_to is not null and new.assigned_to is distinct from auth.uid() then
    perform private.push_to_user(new.assigned_to, '✏️ Revize istendi' || coalesce(' · ' || who, ''),
      new.customer_name || coalesce(': ' || left(new.check_note, 120), ' teklifini düzeltin.'),
      '/?open-request=' || new.id, 'req-check-' || new.id);
  end if;
  if tg_op = 'UPDATE' and new.status = 'yuklendi' and old.status <> 'yuklendi' then
    how := case when new.quote_id is null and coalesce(new.note, '') like '%WhatsApp''tan gönderildi%'
             then 'müşteriye WhatsApp''tan gönderildi' else 'sisteme yüklendi' end;
    -- Onaylandı: hazırlayana
    if new.check_state = 'onaylandi' and old.check_state is distinct from 'onaylandi'
       and new.assigned_to is not null and new.assigned_to is distinct from auth.uid() then
      perform private.push_to_user(new.assigned_to, '✅ Teklif onaylandı' || coalesce(' · ' || who, ''),
        new.customer_name || ' teklifi onaylandı; müşteriye gönderebilirsiniz.',
        case when new.quote_id is not null then '/?open-quote=' || new.quote_id else '/?open-request=' || new.id end,
        'req-check-' || new.id);
    end if;
    if new.created_by is distinct from auth.uid()
       and not coalesce((select is_admin from public.profiles where id = new.created_by), false) then
      perform private.push_to_user(new.created_by, 'Talebin teklifi hazır',
        new.customer_name || ' talebi için teklif ' || how || coalesce(' (' || who || ')', '') || '.',
        '/?open-request=' || new.id, 'req-done-' || new.id);
    end if;
    for a in select id from public.profiles where is_admin and status = 'active' and id is distinct from auth.uid() loop
      perform private.push_to_user(a.id, '📥 Teklif yüklendi' || coalesce(' · ' || who, ''),
        new.customer_name || ' talebi için teklif ' || how || '.',
        case when new.quote_id is not null then '/?open-quote=' || new.quote_id else '/?open-request=' || new.id end,
        'req-done-' || new.id);
    end loop;
  end if;
  return new;
exception when others then
  return new;
end $$;

-- Saatlik bekleyen talep bildirimi: onay bekleyen (hazırlayanın elinde olmayan) talepler sayılmaz
create or replace function public.send_request_pending_reminders()
returns integer language plpgsql security definer set search_path to '' as $$
declare
  r record;
  n int := 0;
  hrs int;
begin
  for r in
    select assigned_to uid, count(*) cnt,
           (array_agg(id order by created_at))[1] oldest_id,
           (array_agg(customer_name order by created_at))[1] oldest_name,
           min(created_at) oldest_at
    from public.quote_requests
    where deleted_at is null and assigned_to is not null
      and status in ('yeni', 'hazirlaniyor')
      and check_state is distinct from 'bekliyor'
      and created_at < now() - interval '1 hour'
    group by assigned_to
  loop
    hrs := floor(extract(epoch from now() - r.oldest_at) / 3600)::int;
    perform private.push_to_user(r.uid,
      case when r.cnt = 1 then 'Bekleyen talep var' else r.cnt || ' talep teklif bekliyor' end,
      'En eskisi: ' || coalesce(r.oldest_name, 'talep') || ' · '
        || case when hrs >= 24 then (hrs / 24) || ' gündür' else hrs || ' saattir' end
        || ' bekliyor. Dokunun, teklifi girin.',
      '/?open-request=' || r.oldest_id, 'req-pending-' || r.uid);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.send_request_pending_reminders() from public, anon, authenticated;
