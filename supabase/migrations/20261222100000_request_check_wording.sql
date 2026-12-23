-- Talepteki iç kontrol yazıları: "onay" yerine "kontrol" (müşteri onayıyla karışmasın). Yalnız metinler değişti.
create or replace function private.quote_requests_notify() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  who text;
  how text;
  qno text;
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
  -- Teklif kontrole gönderildi: yöneticiler + talebi giren
  if tg_op = 'UPDATE' and new.check_state = 'bekliyor' and old.check_state is distinct from 'bekliyor' then
    -- Revizeden sonra gelen: "Revize yüklendi" + teklif no (R1, R2…)
    select nullif(q.quote_number, '-') || case when coalesce(q.rev, 0) > 0 then '-R' || q.rev else '' end
      into qno from public.quotes q where q.id = new.quote_id;
    for a in
      select id from public.profiles where id is distinct from auth.uid() and status = 'active'
        and (is_admin or id = new.created_by)
    loop
      if old.check_state = 'revize' then
        perform private.push_to_user(a.id, '✏️ Revize yüklendi' || coalesce(' · ' || who, ''),
          new.customer_name || ' teklifi düzeltildi' || coalesce(' (' || qno || ')', '') || ', kontrolünüzü bekliyor. Dokunun, inceleyin.',
          '/?open-request=' || new.id, 'req-check-' || new.id);
      else
        perform private.push_to_user(a.id, '🔎 Teklif kontrol bekliyor' || coalesce(' · ' || who, ''),
          new.customer_name || ' talebinin teklifi' || coalesce(' (' || qno || ')', '') || ' kontrolünüzü bekliyor. Dokunun, inceleyin.',
          '/?open-request=' || new.id, 'req-check-' || new.id);
      end if;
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
    -- Kontrol edildi: hazırlayana
    if new.check_state = 'onaylandi' and old.check_state is distinct from 'onaylandi'
       and new.assigned_to is not null and new.assigned_to is distinct from auth.uid() then
      perform private.push_to_user(new.assigned_to, '✅ Teklif kontrol edildi' || coalesce(' · ' || who, ''),
        new.customer_name || ' teklifi kontrol edildi; müşteriye gönderebilirsiniz.',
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

create or replace function private.quote_requests_check_guard() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  approver boolean := auth.uid() is null or public.is_admin()
    or (old.created_by = auth.uid() and old.assigned_to is distinct from auth.uid());
begin
  if new.check_state is distinct from old.check_state and new.check_state in ('onaylandi', 'revize') then
    if not approver then raise exception 'Teklifi yalnız yönetici ya da talebi giren kontrol edebilir'; end if;
    new.checked_by := auth.uid();
    new.checked_at := now();
  end if;
  if old.check_state in ('bekliyor', 'revize') and new.status = 'yuklendi' and old.status <> 'yuklendi'
     and new.check_state is not distinct from old.check_state and not approver then
    raise exception 'Teklif kontrol bekliyor';
  end if;
  return new;
end $$;
