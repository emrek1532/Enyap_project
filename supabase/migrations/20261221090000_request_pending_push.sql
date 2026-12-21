-- Atanan kişide bekleyen talepler (yeni / hazırlanıyor, 1 saatten eski) için
-- mesaide saatlik tek özet bildirim; dokununca en eski talep açılır.
-- Cron request-pending: İstanbul 08:50-17:50 saat başı, pazar hariç.
create or replace function public.send_request_pending_reminders()
returns integer language plpgsql security definer set search_path to '' as $$
declare
  r record;
  n int := 0;
  hrs int;
begin
  for r in
    select assigned_to uid, count(*) cnt,
           (array_agg(id order by created_at))[1] oldest_id,
           (array_agg(customer_name order by created_at))[1] oldest_name,
           min(created_at) oldest_at
    from public.quote_requests
    where deleted_at is null and assigned_to is not null
      and status in ('yeni', 'hazirlaniyor')
      and created_at < now() - interval '1 hour'
    group by assigned_to
  loop
    hrs := floor(extract(epoch from now() - r.oldest_at) / 3600)::int;
    perform private.push_to_user(r.uid,
      case when r.cnt = 1 then 'Bekleyen talep var' else r.cnt || ' talep teklif bekliyor' end,
      'En eskisi: ' || coalesce(r.oldest_name, 'talep') || ' · '
        || case when hrs >= 24 then (hrs / 24) || ' gündür' else hrs || ' saattir' end
        || ' bekliyor. Dokunun, teklifi girin.',
      '/?open-request=' || r.oldest_id, 'req-pending-' || r.uid);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.send_request_pending_reminders() from public, anon, authenticated;

select cron.schedule('request-pending', '50 5-14 * * 1-6', 'select public.send_request_pending_reminders()');
