-- Sohbet: her mesaja cevap (kaydırarak), iletildi (çift tik), düzenleme.
--   delivered_at : alıcının telefonuna ulaştı. Uygulama açıksa job_messages_delivered; kapalıyken bildirim telefona düşünce
--                  service worker → /api/chat/delivered → job_message_delivered (kimlik tahmin edilemez uuid, yalnız "ulaştı" yazar)
--   edited_at    : yazan kişi açık sohbet mesajını düzenledi
alter table public.job_messages add column if not exists delivered_at timestamptz, add column if not exists edited_at timestamptz;

-- fill: sohbette soru olmayan mesaja da cevap verilebilir. notify: "hâlâ bekliyor" yalnız sorularda; bildirim adresine mesaj kimliği eklenir
do $m$
declare s text; o text;
begin
  s := pg_get_functiondef('private.job_messages_fill()'::regprocedure);
  o := 'where id = new.reply_to and thread = th and is_question and qkind is distinct from ''revize'';';
  if position(o in s) = 0 then raise exception 'fill beklenen halde degil'; end if;
  execute replace(s, o, 'where id = new.reply_to and deleted_at is null and ((thread = th and is_question and qkind is distinct from ''revize'')
      or (th like ''genel:%'' and quote_id like ''genel:%'' and (created_by = me or to_user = me or public.is_admin())));');
  s := pg_get_functiondef('private.job_messages_notify()'::regprocedure);
  o := 'nudge := ask.created_by = new.created_by;';
  if position(o in s) = 0 or position('''/?open-chat='' || new.thread, t);' in s) = 0 then raise exception 'notify beklenen halde degil'; end if;
  s := replace(s, o, 'nudge := ask.is_question and ask.created_by = new.created_by;');
  execute replace(s, '''/?open-chat='' || new.thread, t);', '''/?open-chat='' || new.thread || ''&m='' || new.id, t);');
end $m$;

create or replace function private.job_messages_not_removed() returns trigger
language plpgsql set search_path to '' as $$
begin new.deleted_at := null; new.deleted_by := null; new.delivered_at := null; new.edited_at := null; return new; end $$;

create or replace function public.job_message_delivered(p_id uuid) returns void
language sql security definer set search_path to '' as $$
  update public.job_messages set delivered_at = now() where id = p_id and delivered_at is null and read_at is null and deleted_at is null
$$;
create or replace function public.job_messages_delivered() returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_active() then return; end if;
  update public.job_messages set delivered_at = now() where to_user = auth.uid() and delivered_at is null and read_at is null and deleted_at is null;
end $$;

create or replace function public.job_message_edit(p_id uuid, p_body text) returns public.job_messages
language plpgsql security definer set search_path to '' as $$
declare m public.job_messages; b text := trim(p_body);
begin
  if not public.is_active() then raise exception 'Yetki yok'; end if;
  if b is null or length(b) not between 1 and 4000 then raise exception 'Mesaj boş olamaz'; end if;
  select * into m from public.job_messages where id = p_id and created_by = auth.uid() and quote_id like 'genel:%' and deleted_at is null and done_at is null for update;
  if m.id is null then raise exception 'Yalnız kendi açık sohbet mesajınızı düzenleyebilirsiniz'; end if;
  if m.body = b then return m; end if;
  update public.notification_log set body = left(b, 180) where user_id = m.to_user and tag = 'chat-' || m.thread and body = left(m.body, 180);
  update public.job_messages set body = b, edited_at = now() where id = p_id returning * into m;
  return m;
end $$;
revoke all on function public.job_message_delivered(uuid), public.job_messages_delivered(), public.job_message_edit(uuid, text) from public, anon;
grant execute on function public.job_message_delivered(uuid) to anon, authenticated;
grant execute on function public.job_messages_delivered(), public.job_message_edit(uuid, text) to authenticated;
