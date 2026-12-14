-- Sistem taraması (14 Ara): Supabase uyarılarının giderilmesi.
-- 1) RLS: auth.uid() her satırda değil, sorgu başına bir kez hesaplansın.
alter policy quotes_delete on public.quotes
  using (can('quotes', 'edit') and can_remove() and (sees_all() or owner_id = (select auth.uid())));
alter policy personal_payments_insert on public.personal_payments
  with check (can('expenses', 'edit') and created_by = (select auth.uid()));

-- 2) Satın almada yabancı anahtar indeksleri.
create index if not exists purchase_orders_assigned_to_idx on public.purchase_orders (assigned_to);
create index if not exists purchase_orders_created_by_idx on public.purchase_orders (created_by);
create index if not exists purchase_orders_ordered_by_idx on public.purchase_orders (ordered_by);
create index if not exists po_suppliers_created_by_idx on public.po_suppliers (created_by);

-- 3) Yalnız yerleşik fonksiyonları kullanan yardımcıda sabit search_path.
alter function private.drive_raw_items(text, text) set search_path = pg_catalog;
