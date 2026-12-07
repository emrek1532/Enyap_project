-- Satın alma akışı: tedarikçi onayı → yolda → teslim alma (kim, irsaliye, sorun) → fatura (no, Mikro'ya işlendi),
-- takip notları, belge ekleri, tedarikçi kartları ve teklif sahibine (satış) bildirim.
-- Veri kullanımı: yeni alanlar aynı satırda (ek sorgu yok); tedarikçi listesi Satın Alma açılınca bir kez; belgeler yalnız açılınca.

alter table public.purchase_orders
  add column if not exists confirmed_at timestamptz,          -- tedarikçi siparişi/termini teyit etti
  add column if not exists shipped_at timestamptz,            -- tedarikçi sevk etti (yolda)
  add column if not exists receipt jsonb,                     -- {by, at, waybillNo, issue, issueNote}
  add column if not exists invoice_no text,
  add column if not exists invoice_date date,
  add column if not exists mikro_done boolean not null default false,
  add column if not exists follow_log jsonb not null default '[]'::jsonb, -- [{at, by, text}]
  add column if not exists files jsonb not null default '[]'::jsonb;      -- [{path, name, type, size, kind}]

-- Mevcut siparişlerde termin girilmişse tedarikçi onaylamış sayılır
update public.purchase_orders set confirmed_at = created_at where confirmed_at is null and due_date is not null;

-- Tedarikçi kartları (telefon, yetkili); adlar siparişlerde metin olarak kalır, eşleşme büyük/küçük harf ve boşluk duyarsız
create table if not exists public.po_suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  contact text,
  email text,
  note text,
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists po_suppliers_name_key on public.po_suppliers (lower(btrim(name)));
alter table public.po_suppliers enable row level security;
create policy po_suppliers_select on public.po_suppliers for select to authenticated using ((select public.can('purchases', 'view')));
create policy po_suppliers_insert on public.po_suppliers for insert to authenticated with check ((select public.can('purchases', 'edit')));
create policy po_suppliers_update on public.po_suppliers for update to authenticated
  using ((select public.can('purchases', 'edit'))) with check ((select public.can('purchases', 'edit')));
insert into public.po_suppliers (name)
  select distinct on (lower(btrim(supplier_name))) btrim(supplier_name) from public.purchase_orders where deleted_at is null
  on conflict do nothing;

-- Belgeler: gizli 'purchases' kovası
insert into storage.buckets (id, name, public) values ('purchases', 'purchases', false) on conflict (id) do nothing;
create policy purchases_files_read on storage.objects for select to authenticated
  using (bucket_id = 'purchases' and (select public.can('purchases', 'view')));
create policy purchases_files_write on storage.objects for insert to authenticated
  with check (bucket_id = 'purchases' and (select public.can('purchases', 'edit')));

-- Teklif sahibine (satış) bilgi: termin değişti / malzeme geldi / teslim edildi. Dokununca teklif açılır.
create or replace function private.purchase_orders_notify_sales() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  owner uuid;
  qno text;
  title text;
  body text;
begin
  if new.quote_id is null or new.deleted_at is not null then return new; end if;
  if new.due_date is distinct from old.due_date and old.due_date is not null and new.status in ('acik', 'kismi') then
    title := 'Satın alma: termin değişti';
    body := new.supplier_name || ' · ' || to_char(old.due_date, 'DD.MM') || ' → ' || coalesce(to_char(new.due_date, 'DD.MM.YYYY'), 'belirsiz');
  elsif new.status = 'geldi' and old.status <> 'geldi' then
    title := case when new.ship_direct then 'Müşteriye teslim edildi' else 'Malzeme geldi' end;
    body := new.supplier_name;
  else
    return new;
  end if;
  select q.owner_id, q.quote_number into owner, qno from public.quotes q where q.id = new.quote_id;
  if owner is null or owner = auth.uid() then return new; end if;
  perform private.push_to_user(owner, title,
    body || coalesce(' → ' || new.customer_name, '') || coalesce(' · teklif ' || qno, ''),
    '/?open-quote=' || new.quote_id, 'po-sales-' || new.id);
  return new;
exception when others then
  return new;
end $$;
create or replace trigger purchase_orders_notify_sales after update on public.purchase_orders
  for each row execute function private.purchase_orders_notify_sales();
