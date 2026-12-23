-- Arama günü ekranlardan kalktı (v1.63.10): sabah arama hatırlatması bildirimi de kapalı.
-- Görev ve teklif verileri duruyor; yeniden açmak için active := true.
select cron.alter_job(job_id := jobid, active := false) from cron.job where jobname = 'followup-reminders';
