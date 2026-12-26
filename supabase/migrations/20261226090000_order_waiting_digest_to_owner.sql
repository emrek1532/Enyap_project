-- Sabah 08:31 "Siparişe alınmamış onaylı teklifler" bildirimi yalnız yöneticiye gidiyordu;
-- artık teklifi bekleten kişiye de gider: kendi sayısı + en eskisi, dokununca o teklif açılır.
create or replace function public.send_order_waiting_digest() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  a record; p record; o record;
  c int; days int;
  parts text[] := '{}';
  n int := 0;
begin
  for p in select pr.* from public.profiles pr
    where pr.status = 'active' and not pr.is_admin and coalesce(pr.perms->>'quotes', 'none') = 'edit' loop
    select q.id, q.quote_number, q.customer_name, q.approved_at, count(*) over () as total into o
    from public.quotes q
    where q.status = 'onaylandi' and q.approved_at is not null and q.processed_at is null
      and (coalesce(p.perms->>'others', 'edit') <> 'none' or q.owner_id = p.id or p.id = any(coalesce(q.shared_with, '{}')))
    order by q.approved_at limit 1;
    continue when not found;
    c := o.total;
    days := (now() at time zone 'Europe/Istanbul')::date - (o.approved_at at time zone 'Europe/Istanbul')::date;
    parts := parts || (split_part(coalesce(nullif(p.full_name, ''), p.email), ' ', 1) || ': ' || c
      || ' (en eski ' || days || ' gün)');
    begin
      perform private.push_to_user(p.id, '📋 Siparişe alınmamış onaylı teklifler',
        c || ' teklif siparişe alınmayı bekliyor. En eski: ' || coalesce(o.quote_number, '-') || ' '
          || coalesce(o.customer_name, '') || ' · ' || days || ' gün. Dokun, aç, "Siparişe aldım" de.',
        '/?open-quote=' || o.id, 'order-waiting-digest');
      n := n + 1;
    exception when others then null;
    end;
  end loop;
  if cardinality(parts) = 0 then return 0; end if;
  for a in select pr.id from public.profiles pr where pr.status = 'active' and pr.is_admin loop
    begin
      perform private.push_to_user(a.id, '📋 Siparişe alınmamış onaylı teklifler',
        array_to_string(parts, ' · '), '/', 'order-waiting-digest');
      n := n + 1;
    exception when others then null;
    end;
  end loop;
  return n;
end $$;
revoke execute on function public.send_order_waiting_digest() from anon, authenticated, public;
