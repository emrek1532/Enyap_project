-- Kestirme PDF eki kaldırıldığı için (20261212100000_inbox_no_attach.sql) kullanılmayan parçalar temizlenir:
-- anon yükleme kuralı, ek bağlama/izin fonksiyonları ve yükleme izni tablosu.
-- Not: proje kuralı gereği bu SQL Supabase SQL Editor'den elle çalıştırılır.
drop policy if exists requests_files_inbox_insert on storage.objects;
drop function if exists public.inbox_attach_pdf(text, text, text, bigint);
drop function if exists public.inbox_slot_ok(text);
drop table if exists private.inbox_slots;
