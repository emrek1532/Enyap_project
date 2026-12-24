-- Onaylanmış teklifte de tek adımda "Revize iste" (yalnız yönetici).
-- Teklif aynı işlemde Beklemede'ye döner (onay ve siparişe alındı bilgisi quotes_approved_stamp ile kalkar) ve düzeltmeye gider.
-- Onaylı teklif talebe bağlıysa talep de aynı işlemde revizeye döner: biri olup diğeri olmaması mümkün değildir.
create or replace function public.quote_revise(p_id text, p_note text) returns void
language plpgsql security definer set search_path to '' as $$
declare
  q public.quotes;
  req_id uuid;
  to_id uuid;
  who text;
begin
  if not public.is_admin() then raise exception 'Revizeyi yalnız yönetici isteyebilir'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Düzeltilecek şeyi yazın'; end if;
  select * into q from public.quotes where id = p_id for update;
  if not found then raise exception 'Teklif bulunamadı'; end if;
  if q.status not in ('gonderildi', 'onaylandi') then raise exception 'İptal edilmiş teklifte revize istenmez'; end if;
  select r.id into req_id from public.quote_requests r
    where r.quote_id = p_id and r.deleted_at is null and r.status <> 'iptal' order by r.created_at desc limit 1;
  if req_id is not null then
    if q.status <> 'onaylandi' then raise exception 'Bu teklif bir talebe bağlı; revizeyi talepten isteyin'; end if;
    update public.quotes set status = 'gonderildi', lost_reason = null where id = p_id;
    -- Hazırlayana bildirim ve sohbet kaydı talebin tetikleyicilerinden gider
    update public.quote_requests set status = 'hazirlaniyor', check_state = 'revize', check_note = trim(p_note) where id = req_id;
    return;
  end if;
  select p.id into to_id from public.profiles p
    where p.id = coalesce(q.review_by, q.owner_id) and p.status = 'active' and p.id <> auth.uid();
  if to_id is null then raise exception 'Teklifi kaydeden kişi bulunamadı'; end if;
  select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = auth.uid();
  update public.quotes set status = 'gonderildi', lost_reason = case when q.status = 'onaylandi' then null else lost_reason end,
      review_pending = false, review_by = to_id, revise_note = trim(p_note), revise_by = who, revise_at = clock_timestamp()
    where id = p_id;
  perform private.push_to_user(to_id, '✏️ Revize istendi' || coalesce(' · ' || who, ''),
    q.customer_name || coalesce(' (' || nullif(q.quote_number, '-') || ')', '') || ': ' || trim(p_note),
    '/?open-quote=' || p_id, 'quote-revise-' || p_id || '-' || extract(epoch from now())::bigint);
end $$;
revoke execute on function public.quote_revise(text, text) from public, anon;
grant execute on function public.quote_revise(text, text) to authenticated;
