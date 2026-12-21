-- Talep iptalinde neden zorunlu: cancel_reason ("neden · not"), iptal eden ve zamanı.
-- Yeniden açılınca alanlar boşalır. Silme (deleted_at ile iptal) nedensiz olabilir.
alter table public.quote_requests
  add column if not exists cancel_reason text,
  add column if not exists cancelled_by uuid references public.profiles(id),
  add column if not exists cancelled_at timestamptz;

create or replace function private.quote_requests_cancel_guard() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if new.status = 'iptal' and old.status is distinct from 'iptal' then
    if new.deleted_at is null and auth.uid() is not null and coalesce(btrim(new.cancel_reason), '') = '' then
      raise exception 'Talep iptalinde neden yazılmalı';
    end if;
    new.cancelled_by := auth.uid();
    new.cancelled_at := now();
  elsif new.status is distinct from 'iptal' and old.status = 'iptal' then
    new.cancel_reason := null;
    new.cancelled_by := null;
    new.cancelled_at := null;
  end if;
  return new;
end $$;
create or replace trigger quote_requests_cancel_guard before update on public.quote_requests
  for each row execute function private.quote_requests_cancel_guard();
