-- Uygulama içi bildirim kutusu: herkes kendi bildirim kaydını okur, okundu işaretler.
-- notification_log'a her push (cihazı olmasa da) private.log_push ile yazılıyor.
alter table public.notification_log add column if not exists read_at timestamptz;
create index if not exists notification_log_user_unread on public.notification_log (user_id) where read_at is null;

create policy notification_log_own_read on public.notification_log
  for select using (user_id = auth.uid());

-- Okundu işaretle: ids boşsa kişinin tüm okunmamışları
create or replace function public.mark_notifications_read(p_ids bigint[] default null) returns int
language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  update public.notification_log set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any(p_ids));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.mark_notifications_read(bigint[]) from public, anon;
grant execute on function public.mark_notifications_read(bigint[]) to authenticated;
