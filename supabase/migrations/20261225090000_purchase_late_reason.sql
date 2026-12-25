-- Geciken siparişte sebep zorunlu takip (v1.64.0).
-- late_reason: {due, text, at, by}; yalnız "due" şimdiki termine eşitse geçerli (termin değişip yine gecikirse yeniden sorulur).
alter table public.purchase_orders add column if not exists late_reason jsonb;

-- Sabah hatırlatması (cron purchase-reminders, 09:41): yarın terminli her sipariş için ayrı "tedarikçiyi ara",
-- bugün terminli + gecikenler için eskisi gibi tek özet. Pazar çalışmadığı için cumartesi, pazartesi terminlileri de kapsar.
create or replace function public.send_purchase_reminders() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  p record;
  o record;
  n int := 0;
  t timestamp := now() at time zone 'Europe/Istanbul';
  today date := (now() at time zone 'Europe/Istanbul')::date;
  ahead int := case when extract(dow from now() at time zone 'Europe/Istanbul') = 6 then 2 else 1 end;
  c_late int; c_today int;
  parts text[];
  body text;
begin
  if extract(dow from t) = 0 then return 0; end if;

  for o in
    select id, supplier_name, customer_name, due_date, coalesce(assigned_to, created_by) as uid
    from public.purchase_orders
    where deleted_at is null and status in ('acik', 'kismi') and due_date > today and due_date <= today + ahead
      and reminded_on is distinct from today and coalesce(assigned_to, created_by) is not null
    order by due_date, created_at
  loop
    begin
      perform private.push_to_user(o.uid,
        '📞 ' || case when o.due_date = today + 1 then 'Yarın termin' else 'Pazartesi termin' end || ' · tedarikçiyi ara',
        o.supplier_name || coalesce(' → ' || o.customer_name, '') || ' · termin ' || to_char(o.due_date, 'DD.MM.YYYY')
          || '. Tedarikçiyi ara, durum nedir, yetişiyor mu sor.',
        '/?open-purchase=' || o.id, 'po-ahead-' || o.id);
      n := n + 1;
    exception when others then null;
    end;
    update public.purchase_orders set reminded_on = today where id = o.id;
  end loop;

  for p in
    select distinct coalesce(po.assigned_to, po.created_by) as uid
    from public.purchase_orders po
    where po.deleted_at is null and po.status in ('acik', 'kismi') and po.due_date <= today and po.reminded_on is distinct from today
  loop
    continue when p.uid is null;
    select count(*) filter (where due_date < today), count(*) filter (where due_date = today)
      into c_late, c_today
    from public.purchase_orders
    where deleted_at is null and status in ('acik', 'kismi') and due_date <= today
      and coalesce(assigned_to, created_by) = p.uid;
    continue when c_late + c_today = 0;
    select id, supplier_name, customer_name, due_date,
           due_date < today and (late_reason ->> 'due') is distinct from due_date::text as ask
      into o from public.purchase_orders
    where deleted_at is null and status in ('acik', 'kismi') and due_date <= today and coalesce(assigned_to, created_by) = p.uid
    order by due_date limit 1;
    parts := '{}';
    if c_late > 0 then parts := parts || (c_late || ' geciken'); end if;
    if c_today > 0 then parts := parts || (c_today || ' bugün'); end if;
    body := array_to_string(parts, ' · ') || ' termin. ' || o.supplier_name || coalesce(' → ' || o.customer_name, '')
      || case when o.due_date < today then ' · ' || (today - o.due_date) || ' gün gecikti' else ' · termin bugün' end
      || case when o.ask then '. Aç, neden geciktiğini yaz.' else '. Tedarikçiyi ara, gelince "Geldi" de.' end;
    begin
      perform private.push_to_user(p.uid, '🚚 Satın alma terminleri', body, '/?open-purchase=' || o.id, 'po-reminder');
      n := n + 1;
    exception when others then null;
    end;
    update public.purchase_orders set reminded_on = today
    where deleted_at is null and status in ('acik', 'kismi') and due_date <= today and coalesce(assigned_to, created_by) = p.uid;
  end loop;
  return n;
end $$;
revoke execute on function public.send_purchase_reminders() from anon, authenticated, public;

-- Sebep girilmeyen geciken siparişler: takip edene (yoksa girene) sebep yazılana kadar tekrar eden tek özet bildirim.
create or replace function public.send_purchase_late_reason_reminders() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  r record;
  n int := 0;
  today date := (now() at time zone 'Europe/Istanbul')::date;
begin
  for r in
    select coalesce(assigned_to, created_by) as uid, count(*) as cnt,
           (array_agg(id order by due_date, created_at))[1] as id,
           (array_agg(supplier_name || coalesce(' → ' || customer_name, '') order by due_date, created_at))[1] as nm,
           min(due_date) as due
    from public.purchase_orders
    where deleted_at is null and status in ('acik', 'kismi') and due_date < today
      and (late_reason ->> 'due') is distinct from due_date::text
      and coalesce(assigned_to, created_by) is not null
    group by 1
  loop
    begin
      perform private.push_to_user(r.uid,
        '⚠️ Gecikme sebebi girilmedi' || case when r.cnt > 1 then ' (' || r.cnt || ' sipariş)' else '' end,
        r.nm || ' · ' || (today - r.due) || ' gün gecikti. Aç, neden geciktiğini yaz.',
        '/?open-purchase=' || r.id, 'po-late-reason');
      n := n + 1;
    exception when others then null;
    end;
  end loop;
  return n;
end $$;
revoke execute on function public.send_purchase_late_reason_reminders() from anon, authenticated, public;

-- Hata uyarısında okunur adı görünsün
do $do$
declare d text := pg_get_functiondef('public.send_cron_failure_alert()'::regprocedure);
begin
  if d not like '%purchase-late-reason%' then
    execute replace(d, 'else j.jobname end', 'when ''purchase-late-reason'' then ''Gecikme sebebi hatırlatması'' else j.jobname end');
  end if;
end $do$;

-- UTC 08,10,12,14:11 = İstanbul 11:11, 13:11, 15:11, 17:11 (pazar hariç)
select cron.schedule('purchase-late-reason', '11 8,10,12,14 * * 1-6', 'select public.send_purchase_late_reason_reminders()');
