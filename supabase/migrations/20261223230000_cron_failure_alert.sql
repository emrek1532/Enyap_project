-- Zamanlanmış iş (cron) hata verince yöneticiye bildirim.
-- Aynı iş için günde en çok bir kez; gece olan hata sabah ilk çalışmada bildirilir.
create table if not exists private.cron_alerts (
  jobname text primary key,
  last_runid bigint not null default 0,
  alerted_at timestamptz
);

create or replace function public.send_cron_failure_alert() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  j record;
  uid uuid;
  label text;
  n int := 0;
begin
  for j in
    select jb.jobname, max(d.runid) as runid, count(*) as c,
           (array_agg(d.return_message order by d.runid desc))[1] as msg
      from cron.job_run_details d
      join cron.job jb on jb.jobid = d.jobid
      left join private.cron_alerts a on a.jobname = jb.jobname
     where d.status = 'failed' and d.start_time > now() - interval '3 days'
       and d.runid > coalesce(a.last_runid, 0)
       and (a.alerted_at is null or a.alerted_at < now() - interval '20 hours')
     group by jb.jobname
  loop
    label := case j.jobname
      when 'assigned-reminders' then 'Atanan iş hatırlatması'
      when 'order-waiting-digest' then 'Sipariş bekleyen özeti'
      when 'request-reminders' then 'Talep bekliyor hatırlatması'
      when 'request-pending' then 'Bekleyen talep bildirimi'
      when 'question-reminders' then 'Cevapsız soru hatırlatması'
      when 'note-reminders' then 'Not hatırlatması'
      when 'quote-reminders' then 'Teklif hatırlatması'
      when 'followup-reminders' then 'Arama hatırlatması'
      when 'weekly-summary' then 'Haftalık özet'
      when 'idle-alerts' then 'Bakılmıyor uyarısı'
      when 'daily-work-report' then 'Günlük ekip raporu'
      when 'purchase-reminders' then 'Satın alma hatırlatması'
      when 'purchase-nodue' then 'Termini girilmemiş sipariş hatırlatması'
      when 'weekly-backup' then 'Haftalık yedek'
      when 'weekly-backup-check' then 'Yedek denetimi'
      else j.jobname end;
    for uid in select id from public.profiles where status = 'active' and is_admin loop
      perform private.push_to_user(uid, '⚠️ Otomatik iş çalışmadı: ' || label,
        j.c || ' kez hata verdi. Hata: ' || left(split_part(coalesce(j.msg, 'bilinmiyor'), E'\n', 1), 140),
        '/', 'cron-fail-' || j.jobname);
      n := n + 1;
    end loop;
    insert into private.cron_alerts (jobname, last_runid, alerted_at) values (j.jobname, j.runid, now())
      on conflict (jobname) do update set last_runid = excluded.last_runid, alerted_at = excluded.alerted_at;
  end loop;
  return n;
end $$;
revoke execute on function public.send_cron_failure_alert() from anon, authenticated, public;

-- v1.59.4'te düzeltilen eski hatalar yeniden bildirilmesin.
insert into private.cron_alerts (jobname, last_runid)
  select jb.jobname, max(d.runid) from cron.job_run_details d join cron.job jb on jb.jobid = d.jobid
   where d.status = 'failed' group by jb.jobname
  on conflict (jobname) do nothing;

-- UTC 05-17:25 = İstanbul 08-20:25, her gün saatte bir.
select cron.schedule('cron-failure-alert', '25 5-17 * * *', 'select public.send_cron_failure_alert()');
