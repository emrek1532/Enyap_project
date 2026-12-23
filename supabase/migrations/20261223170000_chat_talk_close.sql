-- Sohbet kartı (işe bağlı olmayan yazışma, quote_id 'genel:…') yönetici kapatana dek açık kalır.
-- Kapatma: o ana kadarki açık sohbet mesajlarına aynı done_at yazılır; sonraki mesaj yeni kart açar. Kapatma zamanını döndürür.
create or replace function public.job_talk_close(p_until timestamptz) returns timestamptz
language plpgsql security definer set search_path to '' as $$
declare t timestamptz := now();
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Sohbeti yalnız yönetici kapatabilir'; end if;
  update public.job_messages set done_at = t, read_at = case when to_user = auth.uid() then coalesce(read_at, t) else read_at end
   where quote_id like 'genel:%' and done_at is null and deleted_at is null and created_at <= p_until;
  return t;
end $$;
revoke all on function public.job_talk_close(timestamptz) from public, anon;
grant execute on function public.job_talk_close(timestamptz) to authenticated;
