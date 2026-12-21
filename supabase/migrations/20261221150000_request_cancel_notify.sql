-- Talep iptal edilince talebi girene ve atanan kişiye bildirim (iptal eden hariç; silmede gitmez).
create or replace function private.quote_requests_cancel_notify() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  who text;
  u uuid;
begin
  if new.status = 'iptal' and old.status is distinct from 'iptal' and new.deleted_at is null then
    select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = auth.uid();
    for u in
      select distinct x from unnest(array[new.created_by, new.assigned_to]) x
        where x is not null and x is distinct from auth.uid()
    loop
      perform private.push_to_user(u, '🚫 Talep iptal edildi' || coalesce(' · ' || who, ''),
        new.customer_name || coalesce(' · Neden: ' || left(new.cancel_reason, 120), ''),
        '/?open-request=' || new.id, 'req-cancel-' || new.id);
    end loop;
  end if;
  return null;
end $$;
create or replace trigger quote_requests_cancel_notify after update on public.quote_requests
  for each row execute function private.quote_requests_cancel_notify();
