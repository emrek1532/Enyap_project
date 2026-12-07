-- Satın Alma takibi: müşteri işi için tedarikçiye verilen siparişler, terminler ve teslim alma.
-- Yetki: yeni modül 'purchases' (Yönetim → kişi yetkileri). Kayıtta yoksa 'none' (yönetici her zaman görür).
-- Veri kullanımı: uygulama açılışında tek sorgu (açıklar + son 90 günün kapananları, en fazla 300), sonra canlı güncelleme.

create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  supplier_name text not null,
  customer_name text,                             -- hangi müşteri için (stok için boş olabilir)
  quote_id text,                                  -- bağlı teklif (varsa)
  order_no text,                                  -- tedarikçinin sipariş / proforma no
  items jsonb not null default '[]'::jsonb,       -- [{id, name, code, qty, unit, received}]
  amount numeric,
  currency text not null default 'TRY' check (currency in ('TRY', 'USD', 'EUR')),
  order_date date not null default (now() at time zone 'Europe/Istanbul')::date,
  due_date date,                                  -- tedarikçinin verdiği termin
  due_history jsonb not null default '[]'::jsonb, -- [{from, to, reason, at, by}] termin değişiklikleri
  status text not null default 'acik' check (status in ('acik', 'kismi', 'geldi', 'iptal')),
  note text,
  assigned_to uuid references public.profiles(id), -- takip eden kişi
  created_by uuid default auth.uid() references public.profiles(id),
  delivered_at timestamptz,
  reminded_on date,                               -- son hatırlatma günü (aynı gün ikinci kez gitmez)
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists purchase_orders_open_idx on public.purchase_orders(status, due_date) where deleted_at is null;
create index if not exists purchase_orders_created_idx on public.purchase_orders(created_at desc);

alter table public.purchase_orders enable row level security;
create policy purchase_orders_select on public.purchase_orders for select to authenticated
  using ((select public.can('purchases', 'view')));
create policy purchase_orders_insert on public.purchase_orders for insert to authenticated
  with check ((select public.can('purchases', 'edit')) and created_by = (select auth.uid()));
create policy purchase_orders_update on public.purchase_orders for update to authenticated
  using ((select public.can('purchases', 'edit')))
  with check ((select public.can('purchases', 'edit')));

create or replace function private.purchase_orders_touch() returns trigger
language plpgsql set search_path to '' as $$
begin
  new.updated_at := now();
  if new.status = 'geldi' and old.status <> 'geldi' then new.delivered_at := now(); end if;
  if new.status <> 'geldi' then new.delivered_at := null; end if;
  -- termin değişince aynı gün yeniden hatırlatılabilsin
  if new.due_date is distinct from old.due_date then new.reminded_on := null; end if;
  return new;
end $$;
create or replace trigger purchase_orders_touch before update on public.purchase_orders
  for each row execute function private.purchase_orders_touch();

-- Siparişin takibi birine verilince ona bildirim
create or replace function private.purchase_orders_notify() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  who text;
begin
  if new.assigned_to is not null and new.assigned_to is distinct from auth.uid()
     and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to) and new.status in ('acik', 'kismi') then
    select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = auth.uid();
    perform private.push_to_user(new.assigned_to, 'Satın alma takibi sende',
      new.supplier_name || coalesce(' → ' || new.customer_name, '')
        || coalesce(' · termin ' || to_char(new.due_date, 'DD.MM.YYYY'), '') || coalesce(' (' || who || ')', ''),
      '/?open-purchase=' || new.id, 'po-' || new.id);
  end if;
  return new;
exception when others then
  return new;
end $$;
create or replace trigger purchase_orders_notify after insert or update on public.purchase_orders
  for each row execute function private.purchase_orders_notify();

-- Termin hatırlatması: her sabah kişi başına tek özet (geciken + bugün + yarın termini olan açık siparişler).
-- Kişi = takip eden, yoksa siparişi giren. En acil olanı adıyla yazar, dokununca o sipariş açılır.
create or replace function public.send_purchase_reminders() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  p record;
  o record;
  n int := 0;
  t timestamp := now() at time zone 'Europe/Istanbul';
  today date := (now() at time zone 'Europe/Istanbul')::date;
  c_late int; c_today int; c_tom int;
  parts text[];
  body text;
begin
  if extract(dow from t) = 0 then return 0; end if;
  for p in
    select distinct coalesce(po.assigned_to, po.created_by) as uid
    from public.purchase_orders po
    where po.deleted_at is null and po.status in ('acik', 'kismi') and po.due_date is not null
      and po.due_date <= today + 1 and po.reminded_on is distinct from today
  loop
    continue when p.uid is null;
    select count(*) filter (where due_date < today), count(*) filter (where due_date = today), count(*) filter (where due_date = today + 1)
      into c_late, c_today, c_tom
    from public.purchase_orders
    where deleted_at is null and status in ('acik', 'kismi') and due_date <= today + 1
      and coalesce(assigned_to, created_by) = p.uid;
    continue when c_late + c_today + c_tom = 0;
    select id, supplier_name, customer_name, due_date into o from public.purchase_orders
    where deleted_at is null and status in ('acik', 'kismi') and due_date <= today + 1 and coalesce(assigned_to, created_by) = p.uid
    order by due_date limit 1;
    parts := '{}';
    if c_late > 0 then parts := parts || (c_late || ' geciken'); end if;
    if c_today > 0 then parts := parts || (c_today || ' bugün'); end if;
    if c_tom > 0 then parts := parts || (c_tom || ' yarın'); end if;
    body := array_to_string(parts, ' · ') || ' termin. ' || o.supplier_name || coalesce(' → ' || o.customer_name, '')
      || case when o.due_date < today then ' · ' || (today - o.due_date) || ' gün gecikti' when o.due_date = today then ' · termin bugün' else ' · termin yarın' end
      || '. Tedarikçiyi ara, gelince "Geldi" de.';
    begin
      perform private.push_to_user(p.uid, '🚚 Satın alma terminleri', body, '/?open-purchase=' || o.id, 'po-reminder');
      n := n + 1;
    exception when others then null;
    end;
    update public.purchase_orders set reminded_on = today
    where deleted_at is null and status in ('acik', 'kismi') and due_date <= today + 1 and coalesce(assigned_to, created_by) = p.uid;
  end loop;
  return n;
end $$;
revoke execute on function public.send_purchase_reminders() from anon, authenticated, public;

-- UTC 06:41 = İstanbul 09:41, pazartesi-cumartesi.
select cron.schedule('purchase-reminders', '41 6 * * 1-6', 'select public.send_purchase_reminders()');

-- Takip edebilecek kişiler (aktif, satın almayı düzenleyebilen)
create or replace function public.purchase_assignees() returns table(id uuid, full_name text)
language sql stable security definer set search_path to '' as $$
  select p.id, coalesce(nullif(p.full_name, ''), p.email)
  from public.profiles p
  where public.is_active() and p.status = 'active'
    and (p.is_admin or coalesce(p.perms->>'purchases', 'none') = 'edit')
  order by 2
$$;
revoke execute on function public.purchase_assignees() from anon, public;
grant execute on function public.purchase_assignees() to authenticated;

alter publication supabase_realtime add table public.purchase_orders;
