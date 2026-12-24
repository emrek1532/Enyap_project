-- Talebin teklifinin yüklendiği an (ilk kez "yuklendi" olduğu zaman). Teklifin tarihi PDF'ten / elle
-- geriye alınabildiği ve kontrol ertesi güne kalabildiği için "bugün yüklenenler" buna göre sayılır.
alter table public.quote_requests add column if not exists loaded_at timestamptz;

create or replace function private.quote_requests_loaded_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Yalnız sunucu yazar; revizeden sonra yeniden yüklenince ilk yükleme zamanı korunur
  if tg_op = 'UPDATE' then new.loaded_at := old.loaded_at; else new.loaded_at := null; end if;
  if new.loaded_at is null and new.status = 'yuklendi' and (tg_op = 'INSERT' or old.status is distinct from 'yuklendi') then
    new.loaded_at := now();
  end if;
  return new;
end $$;

-- Geçmiş kayıtlar: hareket kaydındaki ilk "yuklendi" (bildirim/hareket/updated_at tetiklenmesin)
alter table public.quote_requests disable trigger user;
update public.quote_requests r set loaded_at = a.at
from (select record_id, min(at) as at from public.audit_log
      where entity = 'quote_requests' and changes->'status'->>1 = 'yuklendi' group by record_id) a
where a.record_id = r.id::text and r.loaded_at is null;
alter table public.quote_requests enable trigger user;

-- Adı "touch"tan sonra gelir: durumu değiştirebilen denetim tetikleyicilerinden sonra çalışır
create or replace trigger quote_requests_touch_loaded before insert or update on public.quote_requests
  for each row execute function private.quote_requests_loaded_at();
