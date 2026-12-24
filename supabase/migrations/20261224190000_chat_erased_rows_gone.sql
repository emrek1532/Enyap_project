-- Silinen sohbet mesajından geriye hiçbir şey kalmasın: içi boş kayıt ve boş bildirim satırları her gece tümüyle kaldırılır.
-- Boş kayıt bir gün durur: açık/uykudaki telefonlar mesajın silindiğini ondan öğrenir (daha uzun uzak kalan cihaz listeyi baştan alır, lib/liveList.ts).
-- O bir gün içinde depo ve eski yedek temizliği de bir kez daha denenir.
create or replace function private.chat_purge_erased() returns json
language plpgsql security definer set search_path to '' as $$
declare m int; n int;
begin
  delete from public.job_messages where deleted_at < now() - interval '1 day';
  get diagnostics m = row_count;
  delete from public.notification_log where tag like 'chat-%' and (title = 'Mesaj silindi' or body = 'Mesaj silindi') and coalesce(body, '') in ('', 'Mesaj silindi');
  get diagnostics n = row_count;
  if exists (select 1 from public.job_messages where deleted_at is not null) then
    perform net.http_post(
      url := 'https://aaduhhdwemnyqhnttcat.supabase.co/functions/v1/weekly-backup',
      headers := jsonb_build_object('content-type', 'application/json', 'x-backup-key', c.key),
      body := jsonb_build_object('scrub', true), timeout_milliseconds := 60000)
    from private.backup_config c where c.id = 1;
  end if;
  return json_build_object('mesaj', m, 'bildirim', n);
end $$;
revoke all on function private.chat_purge_erased() from public, anon, authenticated;

-- Hata uyarısında okunur adı görünsün
do $do$
declare d text := pg_get_functiondef('public.send_cron_failure_alert()'::regprocedure);
begin
  if d not like '%chat-purge%' then
    execute replace(d, 'else j.jobname end', 'when ''chat-purge'' then ''Silinen sohbet temizliği'' else j.jobname end');
  end if;
end $do$;

-- UTC 00:40 = İstanbul 03:40, her gece
select cron.schedule('chat-purge', '40 0 * * *', 'select private.chat_purge_erased()');
