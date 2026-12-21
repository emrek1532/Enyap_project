-- Ürün fotoğrafları (Malzemeler ve firma fiyat listeleri): fotoğraf malzemeye değil modele bağlıdır,
-- aynı ürünün bütün ölçüleri tek fotoğrafı kullanır. Anahtar: "<liste adı>|c:<firma kodu>", "<liste adı>|n:<ölçüsüz ad>"
-- ya da "own|<bizim kod>" (src/lib/productPhotos.ts). url boşsa fotoğraf kaldırılmış demektir.
-- Burada yalnız elle eklenen/değiştirilen fotoğraflar durur; katalog fotoğrafları uygulamayla gelir (public/products/katalog.json).
create table if not exists public.product_photos (
  key text primary key check (length(key) between 3 and 300),
  url text,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.product_photos enable row level security;
revoke all on public.product_photos from anon;

create policy product_photos_read on public.product_photos for select to authenticated
  using ((select can('materials','view')) or (select can('suppliers','view')));
create policy product_photos_add on public.product_photos for insert to authenticated
  with check ((select can('materials','edit')) or (select can('suppliers','edit')));
create policy product_photos_edit on public.product_photos for update to authenticated
  using ((select can('materials','edit')) or (select can('suppliers','edit')))
  with check ((select can('materials','edit')) or (select can('suppliers','edit')));

create or replace function public.product_photos_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
create trigger product_photos_touch before insert or update on public.product_photos
  for each row execute function public.product_photos_touch();

-- Elle eklenen fotoğraflar (gizli bilgi değil: herkese açık adresle okunur, yazmak yetki ister)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('products', 'products', true, 1048576, array['image/webp','image/jpeg','image/png'])
on conflict (id) do nothing;
create policy products_files_write on storage.objects for insert to authenticated
  with check (bucket_id = 'products' and ((select can('materials','edit')) or (select can('suppliers','edit'))));
