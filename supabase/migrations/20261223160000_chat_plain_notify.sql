-- Düz sohbet (genel:…) bildiriminde "· Genel" yazılmaz
create or replace function private.job_messages_notify() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  t text := 'chat-' || new.thread;
  h text; b text; keep bigint; ask public.job_messages; nudge boolean := false;
begin
  -- Cevap soruyu kapatmaz; soran "Tamam, bitti" deyince kapanır. Soranın kendi sorusuna yazması = hâlâ bekliyor (hatırlatma yeniden sayılır)
  if new.reply_to is not null then
    select * into ask from public.job_messages where id = new.reply_to;
    nudge := ask.created_by = new.created_by;
    if nudge then update public.job_messages set reminded_at = null where id = ask.id; end if;
  end if;
  -- Revize kaydının bildirimi talep tarafından gider (Revize istendi / Revize yüklendi)
  if new.to_user is null or new.qkind = 'revize' then return null; end if;
  begin
    h := case when nudge then '⏳ ' || new.author_name || ' hâlâ cevap bekliyor' when new.is_question then '❓ ' || new.author_name || ' sordu' when new.reply_to is not null then '💬 ' || new.author_name || ' cevapladı' else '💬 ' || new.author_name || ' yazdı' end
      || case when new.quote_id like 'genel:%' then '' else coalesce(' · ' || nullif(new.title, ''), '') end;
    b := left(case when nudge then coalesce(ask.item || ': ', '') || ask.body else coalesce(new.item || ': ', '') || new.body end || coalesce(' (' || to_char(new.due, 'DD.MM.YYYY') || ')', ''), 180);
    perform private.push_to_user(new.to_user, h, b, '/?open-chat=' || new.thread, t);
    -- Aynı işten gelenler bildirim kutusunda tek satır: en son mesaj kalır, öncekiler okundu sayılır
    select max(id) into keep from public.notification_log where user_id = new.to_user and tag = t;
    update public.notification_log set read_at = now() where user_id = new.to_user and tag = t and read_at is null and id <> keep;
    update public.notification_log set title = h, body = b, at = now(), read_at = null where id = keep;
  exception when others then null; -- bildirim gitmese de mesaj kaydolur
  end;
  return null;
end $$;
