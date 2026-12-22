-- Teklif iptal edilince bağlı talep de iptal olur (neden teklifinkinden gelir; bildirim quote_requests_cancel_notify ile gider).
-- Teklif iptalden geri alınırsa, yalnız bu yolla iptal edilmiş talep geri açılır.
create or replace function private.quote_cancel_sync_request() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if new.status = 'iptal' then
    update public.quote_requests
      set status = 'iptal',
          cancel_reason = 'Teklif iptal edildi' || coalesce(': ' || nullif(btrim(new.lost_reason), ''), '')
      where quote_id = new.id and deleted_at is null and status <> 'iptal';
  elsif old.status = 'iptal' then
    update public.quote_requests
      set status = case when check_state in ('bekliyor', 'revize') then 'hazirlaniyor' else 'yuklendi' end
      where quote_id = new.id and deleted_at is null and status = 'iptal' and cancel_reason like 'Teklif iptal edildi%';
  end if;
  return new;
exception when others then
  raise warning 'quote_cancel_sync_request: %', sqlerrm;
  return new; -- talep güncellenemese de teklif kaydı bozulmasın
end $$;
create or replace trigger quotes_cancel_sync_request after update on public.quotes
  for each row when (old.status is distinct from new.status)
  execute function private.quote_cancel_sync_request();

-- İptalden geri dönen talep yeni yüklenmiş sayılmaz: "Teklif yüklendi" bildirimi tekrar gitmesin
do $$
declare
  d text := pg_get_functiondef('private.quote_requests_notify'::regproc);
  a text := 'new.status = ''yuklendi'' and old.status <> ''yuklendi''';
begin
  if position(a in d) = 0 then raise exception 'quote_requests_notify beklenen hâlde değil'; end if;
  execute replace(d, a, 'new.status = ''yuklendi'' and old.status not in (''yuklendi'', ''iptal'')');
end $$;

-- Mevcut: teklifi iptal olmuş açık/yüklenmiş talepler (bildirimsiz)
alter table public.quote_requests disable trigger quote_requests_cancel_notify;
update public.quote_requests r
  set status = 'iptal', cancel_reason = 'Teklif iptal edildi' || coalesce(': ' || nullif(btrim(q.lost_reason), ''), '')
  from public.quotes q
  where q.id = r.quote_id and q.status = 'iptal' and r.deleted_at is null and r.status <> 'iptal';
alter table public.quote_requests enable trigger quote_requests_cancel_notify;
