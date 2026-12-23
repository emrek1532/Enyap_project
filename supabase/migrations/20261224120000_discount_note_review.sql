-- Fazla iskontoyla (sebep yazılarak) kaydedilen teklif yöneticinin kontrolüne düşer.
--  * Yeni direkt teklif zaten "Kontrol bekliyor" oluyordu; bildirime sebep eklenir.
--  * Var olan teklif yönetici olmayan biri tarafından fazla iskontoyla düzeltilirse yeniden "Kontrol bekliyor" olur + bildirim.
--  * Talebi kontrolde/revizede olan teklif talepteki kontrolden geçer; fazla iskontoluysa orada yalnız yönetici kabul eder.
-- Tetikleyici sırası (ada göre): quotes_discount_note_stamp → quotes_rev_bump → quotes_review_mark.
create or replace function private.quote_in_request_check(p_quote text) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.quote_requests r
    where r.quote_id = p_quote and r.deleted_at is null and r.check_state in ('bekliyor', 'revize'))
$$;
revoke execute on function private.quote_in_request_check(text) from public, anon;

create or replace function private.quote_review_mark() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null and not public.is_admin() and not coalesce(new.imported, false)
       and not exists (select 1 from public.quote_requests r where r.quote_id = new.id) then
      new.review_pending := true;
    end if;
  elsif not public.is_admin() and coalesce(current_setting('enyap.review_clear', true), '') <> '1' then
    new.review_pending := old.review_pending;
    if auth.uid() is not null and new.discount_note is not null
       and (new.discount_note_at is distinct from old.discount_note_at or coalesce(new.rev, 0) > coalesce(old.rev, 0))
       and not private.quote_in_request_check(new.id) then
      new.review_pending := true;
    end if;
  end if;
  return new;
end $$;

create or replace function private.quote_review_notify() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  who text;
  a record;
begin
  if not new.review_pending then return new; end if;
  -- Düzeltmede yalnız yeni fazla iskonto için
  if tg_op = 'UPDATE' and (auth.uid() is null or public.is_admin() or new.discount_note is null
     or not (new.discount_note_at is distinct from old.discount_note_at or coalesce(new.rev, 0) > coalesce(old.rev, 0))
     or private.quote_in_request_check(new.id)) then
    return new;
  end if;
  select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = auth.uid();
  for a in select id from public.profiles where is_admin and status = 'active' and id is distinct from auth.uid() loop
    perform private.push_to_user(a.id, 'Kontrol bekleyen teklif' || case when new.discount_note is not null then ' · fazla iskonto' else '' end,
      new.quote_number || ' nolu ' || new.customer_name || ' teklifi ' || coalesce(who, 'ekip')
        || case when tg_op = 'UPDATE' then ' tarafından düzeltildi.' else ' tarafından sisteme yüklendi.' end
        || coalesce(' Fazla iskonto sebebi: ' || new.discount_note, ''),
      -- Düzeltmenin etiketi ayrı: aynı etiketli bildirim 2 dakika içinde kutuda yeni satır açmaz
      '/?open-quote=' || new.id, 'review-' || new.id || case when tg_op = 'UPDATE' then '-' || extract(epoch from now())::bigint else '' end);
  end loop;
  return new;
exception when others then
  return new;
end $$;
create or replace trigger quotes_review_notify_discount after update on public.quotes
  for each row when (new.review_pending and new.discount_note is not null)
  execute function private.quote_review_notify();

create or replace function private.quote_revised_notify() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  who text;
  qno text;
  req record;
  a record;
begin
  if auth.uid() is null or public.is_admin() then return null; end if;
  -- Fazla iskontolu düzeltmenin bildirimini quote_review_notify gönderir (çift bildirim olmasın)
  if new.review_pending and new.discount_note is not null and not private.quote_in_request_check(new.id) then return null; end if;
  select r.id, r.status, r.check_state into req from public.quote_requests r
    where r.quote_id = new.id and r.deleted_at is null order by r.created_at desc limit 1;
  -- İstenen revize: bildirimi talep kontrole gidince quote_requests_notify gönderir (çift bildirim olmasın)
  if req.check_state = 'revize' then return null; end if;
  if req.id is not null and exists (select 1 from public.notification_log l
      where l.tag = 'req-check-' || req.id and l.title like '%Revize yüklendi%' and l.at > now() - interval '2 minutes') then
    return null;
  end if;
  -- Ekrandaki numara: 70407 + 2 revize → 70407-R2
  qno := regexp_replace(nullif(new.quote_number, '-'), '\s*[-/ ]\s*R\d+$', '', 'i')
    || '-R' || (coalesce(substring(new.quote_number from '[-/ ]\s*[Rr](\d+)$')::int, 0) + new.rev);
  select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = auth.uid();
  for a in select id from public.profiles where is_admin and status = 'active' and id is distinct from auth.uid() loop
    perform private.push_to_user(a.id, '✏️ Revize yüklendi' || coalesce(' · ' || who, ''),
      new.customer_name || ' teklifi revize edildi' || coalesce(' (' || qno || ')', '') || '. Dokunun, inceleyin.',
      case when req.id is not null and req.status <> 'yuklendi' then '/?open-request=' || req.id else '/?open-quote=' || new.id end,
      'revize-' || new.id);
  end loop;
  return null;
exception when others then
  return null;
end $$;

create or replace function private.quote_requests_check_guard() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  approver boolean := auth.uid() is null or public.is_admin()
    or (old.created_by = auth.uid() and old.assigned_to is distinct from auth.uid());
begin
  -- Fazla iskontolu teklifi yalnız yönetici kabul eder (revizeyi talebi giren de isteyebilir)
  if auth.uid() is not null and not public.is_admin() and old.check_state in ('bekliyor', 'revize')
     and ((new.check_state = 'onaylandi') or (new.status = 'yuklendi' and old.status <> 'yuklendi'))
     and exists (select 1 from public.quotes q where q.id = new.quote_id and q.discount_note is not null) then
    raise exception 'Fazla iskontolu teklifi yalnız yönetici kabul edebilir';
  end if;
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
