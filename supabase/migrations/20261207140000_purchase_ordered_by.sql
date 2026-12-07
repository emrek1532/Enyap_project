-- Satın Alma: siparişi tedarikçiye veren kişi (takip edenden ayrı).
alter table public.purchase_orders add column if not exists ordered_by uuid references public.profiles(id);
