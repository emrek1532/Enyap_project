-- Talebin teklifi yüklenince (durum yuklendi) bildirim: talebi giren (eskisi gibi) + tüm etkin yöneticiler.
-- Yöneticiye "📥 Teklif yüklendi · Sıla"; teklif bağlıysa dokununca teklif, değilse talep açılır.
-- İşlemi yapan kendine bildirim almaz; talebi giren yönetici tek bildirim alır.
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
  if tg_op = 'UPDATE' and new.status = 'yuklendi' and old.status <> 'yuklendi' then
    how := case when new.quote_id is null and coalesce(new.note, '') like '%WhatsApp''tan gönderildi%'
             then 'müşteriye WhatsApp''tan gönderildi' else 'sisteme yüklendi' end;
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
