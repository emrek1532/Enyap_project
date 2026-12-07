-- Satın Alma: fabrikadan müşteriye direkt sevk + maliyet kalemleri.
-- ship_direct: tedarikçi malı doğrudan müşteriye gönderir (depoya gelmez); "geldi" = müşteriye teslim edildi.
-- costs: [{id, label, amount, currency}] ürün bedeli, nakliye, gümrük, montaj, diğer. Eski "amount" alanı ürün bedeli olarak okunur.
alter table public.purchase_orders add column if not exists ship_direct boolean not null default false;
alter table public.purchase_orders add column if not exists costs jsonb not null default '[]'::jsonb;
