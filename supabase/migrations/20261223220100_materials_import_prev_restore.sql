-- Malzeme listesini Excel'den yükleme: değişen kalemlerin eski halini tutan tablo veritabanında yoktu,
-- `materials_import_chunk` "relation materials_import_prev does not exist" hatası veriyordu.
-- Uygulama okumaz (politika yok); yalnız sunucu fonksiyonu yazar.
create table if not exists public.materials_import_prev (
  batch_id bigint not null references public.materials_import_batches(id),
  code text not null,
  old jsonb,
  primary key (batch_id, code)
);
alter table public.materials_import_prev enable row level security;
revoke all on public.materials_import_prev from anon, authenticated;
