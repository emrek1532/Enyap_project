-- Termini girilmemiş (Belli değil) açık siparişler: 1 günden eskiyse takip edene
-- (yoksa girene) tek özet bildirim; dokununca en eski sipariş açılır.
-- Cron purchase-nodue: İstanbul 10:41 ve 15:41, pazar hariç.
create or replace function public.send_purchase_nodue_reminders()
returns integer language plpgsql security definer set search_path to '' as $$
declare
  r record;
  n int := 0;
  d int;
begin
  for r in
    select coalesce(assigned_to, created_by) uid, count(*) cnt,
           (array_agg(id order by created_at))[1] oldest_id,
           (array_agg(supplier_name || coalesce(' → ' || customer_name, '') order by created_at))[1] oldest_name,
           min(created_at) oldest_at
    from public.purchase_orders
    where deleted_at is null and status in ('acik', 'kismi') and due_date is null
      and created_at < now() - interval '1 day'
      and coalesce(assigned_to, created_by) is not null
    group by 1
  loop
    d := greatest(1, floor(extract(epoch from now() - r.oldest_at) / 86400)::int);
    begin
      perform private.push_to_user(r.uid,
        '🚚 Termin girilmemiş sipariş' || case when r.cnt > 1 then 'ler (' || r.cnt || ')' else '' end,
        r.oldest_name || ' · ' || d || ' gündür termin yok. Tedarikçiden teyit alıp termini girin.',
        '/?open-purchase=' || r.oldest_id, 'po-nodue');
      n := n + 1;
    exception when others then null;
    end;
  end loop;
  return n;
end $$;

revoke all on function public.send_purchase_nodue_reminders() from public, anon, authenticated;

select cron.schedule('purchase-nodue', '41 7,12 * * 1-6', 'select public.send_purchase_nodue_reminders()');
