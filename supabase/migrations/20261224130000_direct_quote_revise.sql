-- Doğrudan yüklenen teklifte "Revize iste" (talep tarafındaki gibi). Durumlar:
--   review_pending                         → Kontrol bekliyor (revise_note doluysa düzeltilmiş hâli)
--   revise_note dolu, review_pending değil → Revize istendi (hazırlayanda)
-- Hazırlayan düzeltip kaydedince ya da "Tekrar kontrole gönder" deyince yeniden kontrole düşer.
alter table public.quotes
  add column if not exists review_by uuid,          -- kontrole düşüren kişi (revize ona döner)
  add column if not exists revise_note text,
  add column if not exists revise_by text,
  add column if not exists revise_at timestamptz;

create or replace function private.quote_review_mark() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' then
    new.review_by := null; new.revise_note := null; new.revise_by := null; new.revise_at := null;
    if auth.uid() is not null and not public.is_admin() and not coalesce(new.imported, false)
       and not exists (select 1 from public.quote_requests r where r.quote_id = new.id) then
      new.review_pending := true;
      new.review_by := auth.uid();
    end if;
  elsif coalesce(current_setting('enyap.review_clear', true), '') = '1' then
    null; -- sunucu işlevi yazıyor
  elsif public.is_admin() then
    -- "Kontrol ettim": istenen düzeltme de kapanır (yeni revize isteğinde revise_at değişir)
    if old.review_pending and not new.review_pending and new.revise_at is not distinct from old.revise_at then
      new.revise_note := null; new.revise_by := null; new.revise_at := null;
    end if;
  else
    new.review_pending := old.review_pending;
    new.review_by := old.review_by; new.revise_note := old.revise_note; new.revise_by := old.revise_by; new.revise_at := old.revise_at;
    if auth.uid() is not null and not private.quote_in_request_check(new.id) and (
         -- fazla iskonto sebebiyle kaydedildi
         (new.discount_note is not null
           and (new.discount_note_at is distinct from old.discount_note_at or coalesce(new.rev, 0) > coalesce(old.rev, 0)))
         -- istenen revize düzeltildi (durum, arama günü gibi değişiklikler sayılmaz)
         or (old.revise_note is not null and not old.review_pending
           and (coalesce(new.rev, 0) > coalesce(old.rev, 0)
             or (new.items, new.total_amount, new.payment_term, new.customer_name, new.quote_number, new.city, new.notes, new.valid_until, new.prepared_by)
                is distinct from
                (old.items, old.total_amount, old.payment_term, old.customer_name, old.quote_number, old.city, old.notes, old.valid_until, old.prepared_by)))
       ) then
      new.review_pending := true;
      new.review_by := auth.uid();
    end if;
  end if;
  return new;
end $$;

create or replace function private.quote_review_notify() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  who text;
  fixed boolean := false;
  a record;
begin
  if not new.review_pending then return new; end if;
  if tg_op = 'UPDATE' then
    if auth.uid() is null or public.is_admin() or private.quote_in_request_check(new.id) then return new; end if;
    -- İstenen revize düzeltildi
    fixed := old.revise_note is not null and not old.review_pending;
    -- Diğer düzeltmelerde yalnız yeni fazla iskonto için
    if not fixed and (new.discount_note is null
       or not (new.discount_note_at is distinct from old.discount_note_at or coalesce(new.rev, 0) > coalesce(old.rev, 0))) then
      return new;
    end if;
  end if;
  select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = auth.uid();
  for a in select id from public.profiles where is_admin and status = 'active' and id is distinct from auth.uid() loop
    perform private.push_to_user(a.id,
      case when fixed then '✏️ Revize yüklendi · kontrol bekliyor'
           else 'Kontrol bekleyen teklif' || case when new.discount_note is not null then ' · fazla iskonto' else '' end end,
      new.quote_number || ' nolu ' || new.customer_name || ' teklifi ' || coalesce(who, 'ekip')
        || case when tg_op = 'UPDATE' then ' tarafından düzeltildi.' else ' tarafından sisteme yüklendi.' end
        || case when fixed then ' İstenen: ' || new.revise_note else '' end
        || coalesce(' Fazla iskonto sebebi: ' || new.discount_note, ''),
      -- Düzeltmenin etiketi ayrı: aynı etiketli bildirim 2 dakika içinde kutuda yeni satır açmaz
      '/?open-quote=' || new.id, 'review-' || new.id || case when tg_op = 'UPDATE' then '-' || extract(epoch from now())::bigint else '' end);
  end loop;
  return new;
exception when others then
  return new;
end $$;
create or replace trigger quotes_review_notify_discount after update on public.quotes
  for each row when (new.review_pending and (new.discount_note is not null or new.revise_note is not null))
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
  -- Fazla iskontolu ya da istenen düzeltmenin bildirimini quote_review_notify gönderir (çift bildirim olmasın)
  if new.review_pending and (new.discount_note is not null or (old.revise_note is not null and not old.review_pending))
     and not private.quote_in_request_check(new.id) then return null; end if;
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

-- Teklif talebe bağlanınca kontrol talepten yürür: doğrudan teklifteki işaretler kalkar
create or replace function private.request_link_clears_review() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if new.quote_id is not null and new.quote_id is distinct from (case when tg_op = 'UPDATE' then old.quote_id end) then
    perform set_config('enyap.review_clear', '1', true);
    update public.quotes set review_pending = false, revise_note = null, revise_by = null, revise_at = null
      where id = new.quote_id and (review_pending or revise_note is not null);
    perform set_config('enyap.review_clear', '', true);
  end if;
  return new;
end $$;

-- Yönetici: "Revize iste"
create or replace function public.quote_revise(p_id text, p_note text) returns void
language plpgsql security definer set search_path to '' as $$
declare
  q public.quotes;
  to_id uuid;
  who text;
begin
  if not public.is_admin() then raise exception 'Revizeyi yalnız yönetici isteyebilir'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Düzeltilecek şeyi yazın'; end if;
  select * into q from public.quotes where id = p_id for update;
  if not found then raise exception 'Teklif bulunamadı'; end if;
  if q.status <> 'gonderildi' then raise exception 'Yalnız bekleyen teklifte revize istenir'; end if;
  if exists (select 1 from public.quote_requests r where r.quote_id = p_id and r.deleted_at is null and r.status <> 'iptal') then
    raise exception 'Bu teklif bir talebe bağlı; revizeyi talepten isteyin';
  end if;
  select p.id into to_id from public.profiles p
    where p.id = coalesce(q.review_by, q.owner_id) and p.status = 'active' and p.id <> auth.uid();
  if to_id is null then raise exception 'Teklifi kaydeden kişi bulunamadı'; end if;
  select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = auth.uid();
  update public.quotes set review_pending = false, review_by = to_id, revise_note = trim(p_note), revise_by = who, revise_at = clock_timestamp()
    where id = p_id;
  perform private.push_to_user(to_id, '✏️ Revize istendi' || coalesce(' · ' || who, ''),
    q.customer_name || coalesce(' (' || nullif(q.quote_number, '-') || ')', '') || ': ' || trim(p_note),
    '/?open-quote=' || p_id, 'quote-revise-' || p_id || '-' || extract(epoch from now())::bigint);
end $$;

-- Hazırlayan: değiştirmeden "Tekrar kontrole gönder"
create or replace function public.quote_resubmit(p_id text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if auth.uid() is null or not public.can('quotes', 'edit') then raise exception 'Yetki yok'; end if;
  perform set_config('enyap.review_clear', '1', true);
  update public.quotes set review_pending = true, review_by = auth.uid()
    where id = p_id and revise_note is not null and not review_pending
      and (public.sees_all() or auth.uid() in (review_by, owner_id) or auth.uid() = any(coalesce(shared_with, '{}')));
  if not found then raise exception 'Teklif kontrole gönderilemedi'; end if;
  perform set_config('enyap.review_clear', '', true);
end $$;
revoke execute on function public.quote_revise(text, text), public.quote_resubmit(text) from public, anon;
grant execute on function public.quote_revise(text, text), public.quote_resubmit(text) to authenticated;

-- Simge sayısı: düzeltilecek teklifler hazırlayanda
create or replace function private.badge_for(uid uuid) returns integer
language sql stable security definer set search_path to '' as $$
  select (select count(*) from public.quote_requests r where r.assigned_to = uid and r.status in ('yeni', 'hazirlaniyor'))::int
       + (select count(*) from public.notes n where n.assigned_to = uid and not n.done)::int
       + (select count(*) from public.quotes q where q.review_by = uid and q.revise_note is not null and not q.review_pending and q.status = 'gonderildi')::int
       + (select count(*) from public.job_messages m where m.to_user = uid and m.is_question and m.done_at is null and m.qkind is distinct from 'revize'
            and coalesce((select x.created_by from public.job_messages x where x.reply_to = m.id order by x.created_at desc limit 1), m.created_by) = m.created_by)::int
       + case when coalesce((select is_admin from public.profiles where id = uid), false)
              then (select count(*) from public.quotes q where q.review_pending)::int else 0 end
$$;
