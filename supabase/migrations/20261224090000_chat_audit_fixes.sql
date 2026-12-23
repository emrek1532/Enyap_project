-- Denetimde bulunan üç kusur (v1.62.13)
-- 1) Talep/sipariş konuşması teklife bağlanınca konuşma anahtarı değişiyordu ama bildirimi eski anahtarda kalıyordu:
--    konuşma okunsa da bildirim okunmamış ve "Senden bekleyen"de duruyordu. Artık bildirim de yeni anahtara taşınır.
create or replace function private.chat_notifications_move(p_old text, p_new text)
returns void language sql security definer set search_path to '' as $$
  update public.notification_log
     set tag = 'chat-' || p_new, url = replace(url, 'open-chat=' || p_old, 'open-chat=' || p_new)
   where tag = 'chat-' || p_old and p_old is distinct from p_new;
$$;
revoke all on function private.chat_notifications_move(text, text) from public, anon, authenticated;

create or replace function private.job_messages_link()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if tg_table_name = 'quote_requests' then
    if new.quote_id is not null then
      update public.job_messages set quote_id = new.quote_id where request_id = new.id and quote_id is distinct from new.quote_id;
      update public.job_messages set request_id = new.id where quote_id = new.quote_id and request_id is null;
      if tg_op = 'UPDATE' and old.quote_id is distinct from new.quote_id then
        perform private.chat_notifications_move(coalesce(old.quote_id, new.id::text), new.quote_id);
      end if;
    end if;
    if new.deleted_at is not null then
      update public.job_messages set done_at = now() where request_id = new.id and is_question and done_at is null;
    end if;
  else
    if new.quote_id is not null then
      update public.job_messages m set quote_id = new.quote_id,
        request_id = coalesce(m.request_id, (select r.id from public.quote_requests r where r.quote_id = new.quote_id and r.deleted_at is null order by r.created_at desc limit 1))
       where m.purchase_id = new.id and m.quote_id is null;
      if tg_op = 'UPDATE' and old.quote_id is null then
        perform private.chat_notifications_move(new.id::text, new.quote_id);
      end if;
    end if;
    if new.deleted_at is not null then
      update public.job_messages set done_at = now() where purchase_id = new.id and quote_id is null and is_question and done_at is null;
    end if;
  end if;
  return null;
exception when others then
  return null;
end $function$;

-- 2) Talep iptal edilince "Teklif ne zaman hazır olur?" sorusu açık kalıyor, hatırlatması gidiyordu: iptalde de kapanır.
do $$
declare
  s text := pg_get_functiondef('private.job_messages_revise()'::regprocedure);
  o text := '(new.status = ''yuklendi'' and old.status <> ''yuklendi'')';
begin
  if position(o in s) = 0 then raise exception 'job_messages_revise beklenen halde degil'; end if;
  execute replace(s, o, '(new.status in (''yuklendi'', ''iptal'') and old.status is distinct from new.status)');
end $$;

-- 3) Telefonun bildirimine dokunup açılan kayıt, bildirim kutusunda okunmamış kalıyordu: aynı kaydın bildirimleri okundu yazılır.
create or replace function public.mark_notifications_opened(p_url text)
returns void language sql security definer set search_path to '' as $$
  update public.notification_log set read_at = now()
   where user_id = auth.uid() and read_at is null and url = p_url and p_url like '/?%';
$$;
revoke all on function public.mark_notifications_opened(text) from public, anon;
grant execute on function public.mark_notifications_opened(text) to authenticated;
