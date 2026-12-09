-- Çek hesap no (makbuzdaki HESAP NO sütunu)
alter table public.collections add column if not exists account_no text;
