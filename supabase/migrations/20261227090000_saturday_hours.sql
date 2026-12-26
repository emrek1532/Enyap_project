-- Cumartesi mesaisi 14:00'te biter (v1.69.1). Kural tek yerde: private.after_work().
-- Pazar da mesai dışı: cumartesi 14:00'ten sonra ertelenen tek seferlik hatırlatmalar pazara değil pazartesiye kalsın.
create or replace function private.after_work(p_at timestamptz default now()) returns boolean
language sql stable set search_path to '' as $$
  select case extract(isodow from p_at at time zone 'Europe/Istanbul')
    when 7 then true
    when 6 then extract(hour from p_at at time zone 'Europe/Istanbul') >= 14
    else false end
$$;

-- Koşul tutmazsa satır dönmez, fonksiyon hiç çalışmaz. Saatler (UTC) eskisiyle aynı.
select cron.schedule('assigned-reminders', '0 6,8,11,14 * * 1-6', 'select public.send_assigned_reminders() where not private.after_work()');
select cron.schedule('idle-alerts', '5 7-15 * * 1-6', 'select public.send_idle_alerts() where not private.after_work()');
select cron.schedule('purchase-late-reason', '11 8,10,12,14 * * 1-6', 'select public.send_purchase_late_reason_reminders() where not private.after_work()');
select cron.schedule('purchase-nodue', '41 7,12 * * 1-6', 'select public.send_purchase_nodue_reminders() where not private.after_work()');
select cron.schedule('question-reminders', '*/15 6-14 * * 1-6', 'select public.send_question_reminders() where not private.after_work()');
select cron.schedule('request-pending', '50 5-14 * * 1-6', 'select public.send_request_pending_reminders() where not private.after_work()');
select cron.schedule('request-reminders', '*/30 * * * *', 'select public.send_request_reminders() where not private.after_work()');
select cron.schedule('quote-reminders', '5 6,12 * * *', 'select public.send_quote_reminders() where not private.after_work()');

-- Gün sonu raporu: hafta içi 18:13, cumartesi 14:13 (iki saatte de uyanır, yalnız o güne uyanı gönderir)
select cron.schedule('daily-work-report', '13 11,15 * * 1-6',
  $c$select public.send_daily_work_report() where extract(hour from now() at time zone 'Europe/Istanbul') = case when extract(isodow from now() at time zone 'Europe/Istanbul') = 6 then 14 else 18 end$c$);

-- Bakılmıyor uyarısı: cron birkaç salise erken başlarsa "1 saat geçti" tutmuyordu; cumartesi son çalışma 13:05
-- olduğu için yöneticiye giden uyarı tümden kaçardı.
do $do$
declare d text := pg_get_functiondef('public.send_idle_alerts()'::regprocedure);
begin
  if d like '%al.user_at >= interval ''1 hour''%' then
    execute replace(d, 'al.user_at >= interval ''1 hour''', 'al.user_at >= interval ''55 minutes''');
  end if;
end $do$;
