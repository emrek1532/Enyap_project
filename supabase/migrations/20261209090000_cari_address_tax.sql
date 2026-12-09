-- Müşteri ve tedarikçilere adres + vergi bilgisi (Mikro cari listesinden yüklenir)
alter table public.customers add column if not exists street text;       -- cadde
alter table public.customers add column if not exists lane text;         -- sokak
alter table public.customers add column if not exists postal_code text;
alter table public.customers add column if not exists district text;     -- ilçe
alter table public.customers add column if not exists province text;     -- il
alter table public.customers add column if not exists tax_office text;
alter table public.customers add column if not exists tax_no text;

alter table public.po_suppliers add column if not exists mikro_code text;
alter table public.po_suppliers add column if not exists street text;
alter table public.po_suppliers add column if not exists lane text;
alter table public.po_suppliers add column if not exists postal_code text;
alter table public.po_suppliers add column if not exists district text;
alter table public.po_suppliers add column if not exists province text;
alter table public.po_suppliers add column if not exists tax_office text;
alter table public.po_suppliers add column if not exists tax_no text;
