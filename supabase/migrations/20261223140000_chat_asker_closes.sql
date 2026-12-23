-- Cevap soruyu kendiliğinden kapatmaz: "şimdi gördüm, bakıyorum" gibi cevaplarda konu bitmiş sayılıyordu.
-- Son cevap karşı taraftansa "Cevap geldi" (karar soranda), son söz soransa "hâlâ bekliyor". Yeni sütun yok; reply_to'dan hesaplanır.
-- "Teklif ne zaman hazır olur?" (ne_zaman) teklif yüklenince kapanır.
create index if not exists job_messages_reply_idx on public.job_messages (reply_to) where reply_to is not null;

create or replace function private.job_messages_fill() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  me uuid := auth.uid();
  r public.quote_requests; p public.purchase_orders; q public.quotes; ask public.job_messages;
  th text; last_other uuid; cand uuid[];
begin
  if tg_op = 'UPDATE' then new.updated_at := now(); return new; end if;
  new.created_by := me;
  new.created_at := now(); new.updated_at := now();
  new.read_at := null; new.done_at := null; new.reminded_at := null;
  new.body := trim(new.body);
  -- Bağlı kayıtlar tamamlanır: hangi pencereden yazılırsa yazılsın aynı konuşma
  if new.purchase_id is not null then
    select * into p from public.purchase_orders where id = new.purchase_id;
    new.quote_id := coalesce(p.quote_id, new.quote_id);
  end if;
  if new.request_id is not null then
    select * into r from public.quote_requests where id = new.request_id;
    new.quote_id := coalesce(new.quote_id, r.quote_id);
  elsif new.quote_id is not null then
    select * into r from public.quote_requests where quote_id = new.quote_id and deleted_at is null order by created_at desc limit 1;
    new.request_id := r.id;
  end if;
  if new.quote_id is not null then select * into q from public.quotes where id = new.quote_id; end if;
  new.title := case when new.quote_id like 'cari:%' then (select c.name from public.customers c where c.id = substr(new.quote_id, 6)) when new.quote_id like 'genel:%' then 'Genel' end;
  new.title := coalesce(new.title, nullif(r.customer_name, ''), nullif(q.customer_name, ''), nullif(p.customer_name, ''), p.supplier_name, '');
  th := coalesce(new.quote_id, new.request_id::text, new.purchase_id::text);

  -- Cevap: yalnız aynı konuşmadaki soruya (soran da kendi sorusuna "hâlâ bekliyorum" yazabilir)
  if new.reply_to is not null then
    select * into ask from public.job_messages where id = new.reply_to and thread = th and is_question and qkind is distinct from 'revize';
    if ask.id is null then new.reply_to := null; end if;
  end if;
  if new.reply_to is not null then new.is_question := false; end if;
  if not new.is_question and new.qkind is distinct from 'revize' then new.qkind := null; end if;
  if ask.qkind is distinct from 'termin' then new.due := null; end if;

  if not new.is_question then
    select created_by into last_other from public.job_messages where thread = th and created_by is distinct from me order by created_at desc limit 1;
  end if;
  cand := case when new.src = 'siparis'
    then array[ask.created_by, ask.to_user, last_other, p.assigned_to, p.ordered_by, p.created_by, r.assigned_to, r.created_by, q.owner_id]
    else array[ask.created_by, ask.to_user, last_other, r.assigned_to, r.created_by, q.owner_id, p.assigned_to] end;
  -- İlk uygun kişi (aktif, kendisi değil); kimse yoksa yönetici, sonra teklifleri gören biri
  select x.id into new.to_user from (
    select pr.id, u.o from unnest(cand) with ordinality u(id, o) join public.profiles pr on pr.id = u.id
     where pr.status = 'active' and pr.id is distinct from me
    union all
    select pr.id, case when pr.is_admin then 100 else 101 end from public.profiles pr
     where pr.status = 'active' and pr.id is distinct from me and (pr.is_admin or coalesce(pr.perms->>'quotes', 'none') in ('view', 'edit'))
  ) x order by x.o limit 1;
  new.author_name := private.first_name(me);
  new.to_name := private.first_name(new.to_user);
  return new;
end $$;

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
      || coalesce(' · ' || nullif(new.title, ''), '');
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

create or replace function private.job_messages_revise() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  n int;
begin
  -- Teklif yüklendi: "Teklif ne zaman hazır olur?" soruları kapanır
  if (new.quote_id is not null and old.quote_id is null) or (new.status = 'yuklendi' and old.status <> 'yuklendi') then
    update public.job_messages set done_at = now() where request_id = new.id and qkind = 'ne_zaman' and is_question and done_at is null;
  end if;
  if new.check_state = 'revize' and old.check_state is distinct from 'revize' then
    if auth.uid() is not null then
      insert into public.job_messages (request_id, quote_id, src, body, is_question, qkind)
      values (new.id, new.quote_id, 'talep', coalesce(nullif(trim(left(new.check_note, 3900)), ''), 'Teklif düzeltilsin'), true, 'revize');
    end if;
  elsif new.check_state is distinct from 'revize' or new.status in ('yuklendi', 'iptal') then
    update public.job_messages set done_at = now() where request_id = new.id and qkind = 'revize' and is_question and done_at is null;
    get diagnostics n = row_count;
    if n > 0 and new.check_state = 'bekliyor' and auth.uid() is not null then
      insert into public.job_messages (request_id, quote_id, src, body, qkind)
      values (new.id, new.quote_id, 'talep', 'Revize yüklendi, kontrol edebilirsiniz.', 'revize');
    end if;
  end if;
  return null;
exception when others then
  return null; -- talep kaydı bundan bozulmasın
end $$;

create or replace function public.send_question_reminders() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  t timestamp := now() at time zone 'Europe/Istanbul';
  day_start timestamptz := (date_trunc('day', now() at time zone 'Europe/Istanbul') + interval '9 hours') at time zone 'Europe/Istanbul';
  g record; n int := 0;
begin
  if extract(hour from t) < 9 or extract(hour from t) >= 18 or extract(dow from t) = 0 then return 0; end if;
  for g in
    select m.to_user, m.thread, max(m.title) title, count(*) c, (array_agg(m.body order by m.created_at))[1] body, (array_agg(m.author_name order by m.created_at))[1] who, array_agg(m.id) ids
    from public.job_messages m
    -- Son söz: cevap geldiyse karar soranda (hatırlatma yok); soran "hâlâ bekliyorum" dediyse süre oradan sayılır
    left join lateral (select x.created_by last_by, x.created_at last_at from public.job_messages x where x.reply_to = m.id order by x.created_at desc limit 1) l on true
    where m.is_question and m.done_at is null and m.reminded_at is null and m.qkind is distinct from 'revize' and m.to_user is not null
      and (l.last_by is null or l.last_by = m.created_by)
      and greatest(m.created_at, l.last_at, day_start) <= now() - interval '2 hours'
    group by m.to_user, m.thread limit 30
  loop
    begin
      perform private.push_to_user(g.to_user, '⏰ ' || g.who || ' cevap bekliyor · ' || g.title,
        left(g.body, 150) || case when g.c > 1 then ' (+' || (g.c - 1) || ' soru)' else '' end, '/?open-chat=' || g.thread, 'chat-' || g.thread);
      n := n + 1;
    exception when others then null;
    end;
    update public.job_messages set reminded_at = now() where id = any(g.ids);
  end loop;
  return n;
end $$;

-- Simge sayısı: yalnız cevabı hâlâ benden beklenen sorular
create or replace function private.badge_for(uid uuid) returns integer
language sql stable security definer set search_path to '' as $$
  select (select count(*) from public.quote_requests r where r.assigned_to = uid and r.status in ('yeni', 'hazirlaniyor'))::int
       + (select count(*) from public.notes n where n.assigned_to = uid and not n.done)::int
       + (select count(*) from public.job_messages m where m.to_user = uid and m.is_question and m.done_at is null and m.qkind is distinct from 'revize'
            and coalesce((select x.created_by from public.job_messages x where x.reply_to = m.id order by x.created_at desc limit 1), m.created_by) = m.created_by)::int
       + case when coalesce((select is_admin from public.profiles where id = uid), false)
              then (select count(*) from public.quotes q where q.review_pending)::int else 0 end
$$;
