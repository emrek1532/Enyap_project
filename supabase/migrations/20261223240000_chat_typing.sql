-- Sohbette "yazıyor…": Realtime Broadcast, tabloya kayıt yazılmaz. Özel kanal: yalnız aktif kullanıcı dinler ve yazar.
-- Yayında yalnız konuşma kimliği ve yazanın adı gider, mesaj metni gitmez.
create policy enyap_typing_read on realtime.messages for select to authenticated
  using ((select realtime.topic()) = 'enyap-typing' and extension = 'broadcast' and (select public.is_active()));
create policy enyap_typing_write on realtime.messages for insert to authenticated
  with check ((select realtime.topic()) = 'enyap-typing' and extension = 'broadcast' and (select public.is_active()));
