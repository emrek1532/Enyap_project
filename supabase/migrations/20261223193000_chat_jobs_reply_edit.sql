-- Talep/teklif/sipariş/müşteri konuşmalarında da Sohbet gibi: her mesaja cevap ve düzenleme.
--   Soru takibi bozulmaz: açık soruya yazılan cevaptır (yeni soru sayılmaz); başka mesaj alıntılanarak soru sorulabilir.
--   Düzenlenemeyenler: hazır sorular ve revize kayıtları (qkind), kapanmış soru, "Tamam, bitti" denmiş termin cevabı.
do $m$
declare s text; o text;
begin
  s := pg_get_functiondef('private.job_messages_fill()'::regprocedure);
  o := '(thread = th and is_question and qkind is distinct from ''revize'')';
  if position(o in s) = 0 then raise exception 'fill beklenen halde degil'; end if;
  s := replace(s, o, 'thread = th');
  o := 'if new.reply_to is not null then new.is_question := false; end if;';
  if position(o in s) = 0 then raise exception 'fill beklenen halde degil (2)'; end if;
  execute replace(s, o, 'if new.reply_to is not null and ask.is_question and ask.done_at is null and ask.qkind is distinct from ''revize'' then new.is_question := false; end if;');

  s := pg_get_functiondef('private.job_messages_notify()'::regprocedure);
  o := 'nudge := ask.is_question and ask.created_by = new.created_by;';
  if position(o in s) = 0 then raise exception 'notify beklenen halde degil'; end if;
  s := replace(s, o, 'nudge := ask.is_question and ask.done_at is null and ask.qkind is distinct from ''revize'' and ask.created_by = new.created_by;');
  o := 'update public.job_messages set reminded_at = null where id = ask.id; end if;';
  if position(o in s) = 0 then raise exception 'notify beklenen halde degil (2)'; end if;
  -- Soran kendi sorusuna başka bir şey yazdıysa bildirimde yazdığı görünür
  execute replace(s, o, o || ' nudge := nudge and new.body = ''Hâlâ bekliyorum'';');
end $m$;

create or replace function public.job_message_edit(p_id uuid, p_body text) returns public.job_messages
language plpgsql security definer set search_path to '' as $$
declare m public.job_messages; ask public.job_messages; b text := trim(p_body); x text[]; d date;
begin
  if not public.is_active() then raise exception 'Yetki yok'; end if;
  if b is null or length(b) not between 1 and 4000 then raise exception 'Mesaj boş olamaz'; end if;
  select * into m from public.job_messages where id = p_id and created_by = auth.uid() and qkind is null and deleted_at is null and done_at is null for update;
  if m.id is null then raise exception 'Bu mesaj düzenlenemez'; end if;
  if m.body = b then return m; end if;
  if m.reply_to is not null then select * into ask from public.job_messages where id = m.reply_to; end if;
  if ask.qkind = 'termin' then
    if ask.done_at is not null then raise exception 'Onaylanmış termin düzenlenemez'; end if;
    -- Yazılan süre yeniden tarihe çevrilir (uygulamadaki dueOf ile aynı), mesajın yazıldığı günden sayılır
    x := regexp_match(b, '(\d{1,3})\s*(gün|hafta|ay)', 'i');
    if x is not null then
      d := (m.created_at at time zone 'Europe/Istanbul')::date + x[1]::int * case lower(x[2]) when 'hafta' then 7 when 'ay' then 30 else 1 end;
    end if;
  end if;
  update public.notification_log set body = left(coalesce(m.item || ': ', '') || b || coalesce(' (' || to_char(d, 'DD.MM.YYYY') || ')', ''), 180)
   where user_id = m.to_user and tag = 'chat-' || m.thread and url like '%&m=' || m.id;
  update public.job_messages set body = b, due = d, edited_at = now() where id = p_id returning * into m;
  return m;
end $$;
