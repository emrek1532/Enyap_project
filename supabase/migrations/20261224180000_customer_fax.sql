-- Müşteri faks numarası: resmi teklifte Mikro'daki gibi "Faks" satırında yazılır
alter table public.customers add column if not exists fax text;
