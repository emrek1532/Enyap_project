-- Silinen mesaj gerçekten silinir: metin, dosya, kalem, adlar boşaltılır; bildirim kutusundaki yazı gider;
-- arka planda (weekly-backup fonksiyonu, {"scrub":true}) dosyası depodan, satırı eski yedeklerden çıkarılır.
-- Geriye yalnız içi boş kayıt kalır (kimlik + zaman): açık cihazlar silindiğini bundan öğrenir.
create or replace function private.job_messages_wipe(p_ids uuid[]) returns integer
language plpgsql security definer set search_path to '' as $$
declare ths text[]; paths jsonb; n int;
begin
  select array_agg(thread) || array_agg(request_id::text) || array_agg(purchase_id::text), coalesce(jsonb_agg(file->>'path') filter (where file->>'path' like 'chat/%'), '[]')
    into ths, paths from public.job_messages where id = any(p_ids);
  if ths is null then return 0; end if;
  -- Bildirim kutusu: mesajın kendi bildirimi ya da metnini taşıyan hatırlatma (talep sonradan teklife bağlandıysa bildirimde eski anahtar durur)
  update public.notification_log l set title = 'Mesaj silindi', body = '', read_at = coalesce(l.read_at, now())
    from public.job_messages m
   where m.id = any(p_ids) and l.tag in ('chat-' || m.thread, 'chat-' || m.request_id, 'chat-' || m.purchase_id)
     and (l.url like '%&m=' || m.id or (m.deleted_at is null and (l.url not like '%&m=%' or l.title like '⏳%') and position(left(m.body, 80) in l.body) > 0));
  update public.job_messages set body = '-', file = null, item = null, due = null, title = '', author_name = null, to_name = null, reply_to = null,
    deleted_at = coalesce(deleted_at, now()), deleted_by = coalesce(deleted_by, auth.uid()), read_at = coalesce(read_at, now()),
    done_at = case when is_question then coalesce(done_at, now()) end
   where id = any(p_ids);
  get diagnostics n = row_count;
  -- Konuşmada hiç mesaj kalmadıysa bütün bildirimleri
  update public.notification_log l set title = 'Mesaj silindi', body = '', read_at = coalesce(l.read_at, now())
   where l.tag in (select 'chat-' || t from unnest(ths) t where t is not null and not exists (select 1 from public.job_messages m where t in (m.thread, m.request_id::text, m.purchase_id::text) and m.deleted_at is null));
  -- Dosya ve yedek temizliği arkadan sürer, silmeyi bekletmez (gitmezse haftalık yedek tamamlar)
  begin
    perform net.http_post(
      url := 'https://aaduhhdwemnyqhnttcat.supabase.co/functions/v1/weekly-backup',
      headers := jsonb_build_object('content-type', 'application/json', 'x-backup-key', c.key),
      body := jsonb_build_object('scrub', true, 'files', paths), timeout_milliseconds := 60000)
    from private.backup_config c where c.id = 1;
  exception when others then null;
  end;
  return n;
end $$;
revoke all on function private.job_messages_wipe(uuid[]) from public, anon, authenticated;

-- Tek mesaj ya da iş konuşması
create or replace function public.job_messages_remove(p_id uuid default null, p_thread text default null) returns integer
language plpgsql security definer set search_path to '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Mesajı yalnız yönetici silebilir'; end if;
  if (p_id is null) = (p_thread is null) then raise exception 'Silinecek mesaj ya da konuşma belirtilmeli'; end if;
  return private.job_messages_wipe(array(select id from public.job_messages where deleted_at is null and (id = p_id or thread = p_thread)));
end $$;

-- Sohbet kartının tamamı tek istekte: verilen son mesajla aynı karttakiler (açık kart ya da birlikte kapatılanlar), o mesaja kadar
create or replace function public.job_talk_remove(p_last uuid) returns integer
language plpgsql security definer set search_path to '' as $$
declare m public.job_messages;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Mesajı yalnız yönetici silebilir'; end if;
  select * into m from public.job_messages where id = p_last and quote_id like 'genel:%';
  if m.id is null then raise exception 'Sohbet bulunamadı'; end if;
  return private.job_messages_wipe(array(select id from public.job_messages
    where quote_id like 'genel:%' and deleted_at is null and done_at is not distinct from m.done_at and created_at <= m.created_at));
end $$;
revoke all on function public.job_talk_remove(uuid) from public, anon;
grant execute on function public.job_talk_remove(uuid) to authenticated;

-- Temizlik için (yalnız weekly-backup fonksiyonu): silinen mesaj kimlikleri ve hiçbir mesaja bağlı olmayan sohbet dosyaları
create or replace function public.chat_scrub_info() returns json
language sql stable security definer set search_path to '' as $$
  select json_build_object(
    'ids', (select coalesce(json_agg(id), '[]') from public.job_messages where deleted_at is not null),
    'files', (select coalesce(json_agg(o.name), '[]') from storage.objects o where o.bucket_id = 'requests' and o.name like 'chat/%' and o.created_at < now() - interval '1 hour'
       and not exists (select 1 from public.job_messages m where m.file->>'path' = o.name)))
$$;
revoke all on function public.chat_scrub_info() from public, anon, authenticated;
grant execute on function public.chat_scrub_info() to service_role;
