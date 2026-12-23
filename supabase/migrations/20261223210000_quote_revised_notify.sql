-- Yönetici olmayan bir teklifi revize edince (direkt teklif ya da talebin teklifi) yöneticilere "✏️ Revize yüklendi" bildirimi.
-- Eskiden yalnız "Revize iste"den sonra gelen düzeltmede bildirim vardı; kendiliğinden yapılan revizeler sessiz kalıyordu.
-- revised_at/revised_by: son revizenin zamanı ve yapan (kırmızı "Revize geldi" işareti buradan hesaplanır; yalnız sunucu yazar).
alter table public.quotes add column if not exists revised_at timestamptz, add column if not exists revised_by uuid;

-- quotes_rev_bump'tan sonra çalışır (tetikleyiciler ad sırasıyla): rev arttıysa damgalar
create or replace function private.quote_revised_stamp() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' then
    -- Revize ayrı kayıt olarak girildiyse ("70407-R1")
    if auth.uid() is not null and not coalesce(new.imported, false) and new.quote_number ~* '[-/ ]\s*R\d+$' then
      new.revised_at := now(); new.revised_by := auth.uid();
    else
      new.revised_at := null; new.revised_by := null;
    end if;
  elsif auth.uid() is not null and coalesce(new.rev, 0) > coalesce(old.rev, 0) then
    new.revised_at := now(); new.revised_by := auth.uid();
  else
    new.revised_at := old.revised_at; new.revised_by := old.revised_by;
  end if;
  return new;
end $$;
create or replace trigger quotes_revised_stamp before insert or update on public.quotes
  for each row execute function private.quote_revised_stamp();

create or replace function private.quote_revised_notify() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  who text;
  qno text;
  req record;
  a record;
begin
  if auth.uid() is null or public.is_admin() then return null; end if;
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
create or replace trigger quotes_revised_notify after update on public.quotes
  for each row when (coalesce(new.rev, 0) > coalesce(old.rev, 0)) execute function private.quote_revised_notify();
