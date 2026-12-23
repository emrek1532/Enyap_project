-- Aynı konudan gelenler bildirim kutusunda tek satırda birleşiyor; satırın adresi de son mesajı göstersin
-- (job_message_edit bildirimi adresteki mesaj kimliğinden bulur, yoksa eski mesajın düzenlemesi son mesajın yazısını ezerdi)
do $m$
declare s text; o text := 'set title = h, body = b, at = now(), read_at = null where id = keep;';
begin
  s := pg_get_functiondef('private.job_messages_notify()'::regprocedure);
  if position(o in s) = 0 then raise exception 'notify beklenen halde degil'; end if;
  execute replace(s, o, 'set title = h, body = b, url = ''/?open-chat='' || new.thread || ''&m='' || new.id, at = now(), read_at = null where id = keep;');
end $m$;
