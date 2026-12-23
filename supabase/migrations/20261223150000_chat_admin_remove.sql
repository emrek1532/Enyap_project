-- Mesajı / konuşmayı yalnız yönetici siler. Satır yok edilmez, deleted_at ile işaretlenir (canlı liste değişikliği böyle görür);
-- uygulamada kimseye görünmez. Silinen soru kapanır (hatırlatma ve simge sayısından düşer), bildirim kutusundaki metni de gider.
alter table public.job_messages add column if not exists deleted_at timestamptz, add column if not exists deleted_by uuid;

create or replace function public.job_messages_remove(p_id uuid default null, p_thread text default null) returns integer
language plpgsql security definer set search_path to '' as $$
declare
  m public.job_messages; n int := 0;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Mesajı yalnız yönetici silebilir'; end if;
  if (p_id is null) = (p_thread is null) then raise exception 'Silinecek mesaj ya da konuşma belirtilmeli'; end if;
  for m in select * from public.job_messages where deleted_at is null and (id = p_id or thread = p_thread) loop
    update public.job_messages set deleted_at = now(), deleted_by = auth.uid(), reply_to = null,
      done_at = case when is_question then coalesce(done_at, now()) end, read_at = coalesce(read_at, now()) where id = m.id;
    update public.notification_log set body = 'Mesaj silindi', read_at = coalesce(read_at, now())
     where tag = 'chat-' || m.thread and (p_thread is not null or position(left(m.body, 80) in body) > 0);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.job_messages_remove(uuid, text) from public, anon;
grant execute on function public.job_messages_remove(uuid, text) to authenticated;
-- Yeni mesaj silinmiş olarak eklenemez
create or replace function private.job_messages_not_removed() returns trigger
language plpgsql set search_path to '' as $$
begin new.deleted_at := null; new.deleted_by := null; return new; end $$;
create or replace trigger job_messages_not_removed before insert on public.job_messages
  for each row execute function private.job_messages_not_removed();
