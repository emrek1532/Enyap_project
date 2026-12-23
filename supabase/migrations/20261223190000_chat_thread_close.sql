-- İş konuşmasında soru olmayan mesajlar da "Kapat" denene dek Mesajlar > Açık'ta durur; kapatma done_at ile saklanır (bütün cihazlarda geçerli)
create or replace function public.job_thread_close(p_thread text, p_until timestamptz) returns timestamptz
language plpgsql security definer set search_path to '' as $$
declare t timestamptz := now();
begin
  if not coalesce(public.is_active(), false) then raise exception 'Yetkiniz yok'; end if;
  if not coalesce(public.is_admin(), false) and not exists (
    select 1 from public.job_messages where thread = p_thread and (created_by = auth.uid() or to_user = auth.uid())) then
    raise exception 'Bu konuşmayı kapatamazsınız';
  end if;
  update public.job_messages set done_at = t
   where thread = p_thread and thread not like 'genel:%' and not is_question and done_at is null and deleted_at is null and created_at <= p_until;
  return t;
end $$;
revoke all on function public.job_thread_close(text, timestamptz) from public, anon;
grant execute on function public.job_thread_close(text, timestamptz) to authenticated;
