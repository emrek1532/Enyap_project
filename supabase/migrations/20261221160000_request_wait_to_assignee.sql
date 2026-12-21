-- "Talep bekliyor" (4 saattir hazırlanmayan yeni talep) hatırlatması talebi
-- girene değil, talebi hazırlayacak (atanan) kişiye gider. Atanmamış talepler atlanır.
create or replace function public.send_request_reminders()
returns integer language plpgsql security definer set search_path to '' as $$
declare
  r record;
  n int := 0;
  h int := extract(hour from (now() at time zone 'Europe/Istanbul'))::int;
begin
  if h < 8 or h >= 20 then return 0; end if;
  for r in
    select * from public.quote_requests
    where status = 'yeni' and reminded_at is null and assigned_to is not null
      and deleted_at is null and created_at < now() - interval '4 hours'
    limit 20
  loop
    perform private.push_to_user(r.assigned_to, 'Talep bekliyor',
      r.customer_name || ' talebi 4 saattir hazırlanmadı. Dokunun, teklifi girin.',
      '/?open-request=' || r.id, 'req-wait-' || r.id);
    update public.quote_requests set reminded_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.send_request_reminders() from public, anon, authenticated;
