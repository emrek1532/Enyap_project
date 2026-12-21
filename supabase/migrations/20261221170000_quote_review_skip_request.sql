-- "Kontrol bekliyor" (yönetici olmayanın yüklediği teklif) yalnız direkt teklifte kalır.
-- Talepten gelen teklif talepteki "Onayla / Revize iste" ile kontrol edilir; çift kontrol olmasın:
--  * teklif eklenirken bağlı talep varsa işaretlenmez (bildirim de gitmez),
--  * talep bir teklife bağlanınca o teklifin işareti kalkar.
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
  end if;
  return new;
end $$;

create or replace function private.request_link_clears_review() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if new.quote_id is not null and new.quote_id is distinct from (case when tg_op = 'UPDATE' then old.quote_id end) then
    perform set_config('enyap.review_clear', '1', true);
    update public.quotes set review_pending = false where id = new.quote_id and review_pending;
    perform set_config('enyap.review_clear', '', true);
  end if;
  return new;
end $$;

create or replace trigger quote_requests_clear_review after insert or update of quote_id on public.quote_requests
  for each row execute function private.request_link_clears_review();

-- Mevcut: talebe bağlı tekliflerde kalan işaret kalkar
update public.quotes q set review_pending = false
where q.review_pending and exists (select 1 from public.quote_requests r where r.quote_id = q.id);
