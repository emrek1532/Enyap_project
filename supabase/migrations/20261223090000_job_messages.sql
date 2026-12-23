-- İş üzerinden soru-cevap: talep, bağlı teklif ve bağlı siparişler aynı konuşmayı paylaşır.
--   thread        : konuşmanın anahtarı (teklif varsa teklif, yoksa talep, o da yoksa sipariş)
--   to_user       : sunucu belirler (soru hazırlayana / talebi girene; cevap soruyu sorana)
--   is_question   : cevap gelene ya da kapatılana kadar (done_at) "Cevap bekliyor"
-- Yazma yalnız ekleme; okundu ve kapatma fonksiyonla. Hatırlatma: mesaide 2 saat cevapsız kalana bir kez.
create table if not exists public.job_messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid,
  quote_id text,
  purchase_id uuid,
  thread text generated always as (coalesce(quote_id, request_id::text, purchase_id::text)) stored,
  title text not null default '',
  src text not null default 'talep' check (src in ('talep', 'teklif', 'siparis')),
  body text not null check (length(body) between 1 and 4000),
  file jsonb,
  item text,
  is_question boolean not null default false,
  qkind text,
  reply_to uuid,
  due date,
  to_user uuid,
  to_name text,
  created_by uuid default auth.uid(),
  author_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  read_at timestamptz,
  done_at timestamptz,
  reminded_at timestamptz,
  check (coalesce(quote_id, request_id::text, purchase_id::text) is not null)
);
create index if not exists job_messages_thread_idx on public.job_messages (thread, created_at);
create index if not exists job_messages_updated_idx on public.job_messages (updated_at);
create index if not exists job_messages_open_idx on public.job_messages (to_user) where is_question and done_at is null;
create index if not exists job_messages_request_idx on public.job_messages (request_id);
create index if not exists job_messages_purchase_idx on public.job_messages (purchase_id);

alter table public.job_messages enable row level security;
revoke all on public.job_messages from anon, authenticated;
grant select, insert on public.job_messages to authenticated;

-- Bağlı kaydı görebilen konuşmayı da görür (alt sorgular o tabloların kendi kurallarına uyar); taraflar her zaman görür
create policy job_messages_select on public.job_messages for select to authenticated using (
  (select public.is_active()) and (
    created_by = (select auth.uid()) or to_user = (select auth.uid())
    or exists (select 1 from public.quote_requests r where r.id = request_id)
    or exists (select 1 from public.quotes q where q.id = quote_id)
    or exists (select 1 from public.purchase_orders p where p.id = purchase_id)));
create policy job_messages_insert on public.job_messages for insert to authenticated with check (
  created_by = (select auth.uid()) and (select public.is_active()) and (
    exists (select 1 from public.quote_requests r where r.id = request_id)
    or exists (select 1 from public.quotes q where q.id = quote_id)
    or exists (select 1 from public.purchase_orders p where p.id = purchase_id)));

create or replace function private.first_name(uid uuid) returns text
language sql stable security definer set search_path to '' as $$
  select split_part(coalesce(nullif(trim(full_name), ''), email), ' ', 1) from public.profiles where id = uid
$$;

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
  new.title := coalesce(nullif(r.customer_name, ''), nullif(q.customer_name, ''), nullif(p.customer_name, ''), p.supplier_name, '');
  th := coalesce(new.quote_id, new.request_id::text, new.purchase_id::text);

  -- Cevap: yalnız aynı konuşmadaki, başkasının açık sorusuna
  if new.reply_to is not null then
    select * into ask from public.job_messages where id = new.reply_to and thread = th and is_question and created_by is distinct from me;
    if ask.id is null then new.reply_to := null; end if;
  end if;
  if new.reply_to is not null then new.is_question := false; end if;
  if not new.is_question then new.qkind := null; end if;
  if ask.qkind is distinct from 'termin' then new.due := null; end if;

  if not new.is_question then
    select created_by into last_other from public.job_messages where thread = th and created_by is distinct from me order by created_at desc limit 1;
  end if;
  cand := case when new.src = 'siparis'
    then array[ask.created_by, last_other, p.assigned_to, p.ordered_by, p.created_by, r.assigned_to, r.created_by, q.owner_id]
    else array[ask.created_by, last_other, r.assigned_to, r.created_by, q.owner_id, p.assigned_to] end;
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
create or replace trigger job_messages_fill before insert or update on public.job_messages
  for each row execute function private.job_messages_fill();

create or replace function private.job_messages_notify() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  t text := 'chat-' || new.thread;
  h text; b text; keep bigint;
begin
  if new.reply_to is not null then
    update public.job_messages set done_at = now() where id = new.reply_to and done_at is null;
  end if;
  if new.to_user is null then return null; end if;
  begin
    h := case when new.is_question then '❓ ' || new.author_name || ' sordu' when new.reply_to is not null then '💬 ' || new.author_name || ' cevapladı' else '💬 ' || new.author_name || ' yazdı' end
      || coalesce(' · ' || nullif(new.title, ''), '');
    b := left(coalesce(new.item || ': ', '') || new.body || coalesce(' (' || to_char(new.due, 'DD.MM.YYYY') || ')', ''), 180);
    perform private.push_to_user(new.to_user, h, b, '/?open-chat=' || new.thread, t);
    -- Aynı işten gelenler bildirim kutusunda tek satır: en son mesaj kalır, öncekiler okundu sayılır
    select max(id) into keep from public.notification_log where user_id = new.to_user and tag = t;
    update public.notification_log set read_at = now() where user_id = new.to_user and tag = t and read_at is null and id <> keep;
    update public.notification_log set title = h, body = b, at = now(), read_at = null where id = keep;
  exception when others then null; -- bildirim gitmese de mesaj kaydolur
  end;
  return null;
end $$;
create or replace trigger job_messages_notify after insert on public.job_messages
  for each row execute function private.job_messages_notify();

-- Talep teklife, sipariş teklife sonradan bağlanınca konuşmalar birleşir; talep silinince açık sorular kapanır
create or replace function private.job_messages_link() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if tg_table_name = 'quote_requests' then
    if new.quote_id is not null then
      update public.job_messages set quote_id = new.quote_id where request_id = new.id and quote_id is distinct from new.quote_id;
      update public.job_messages set request_id = new.id where quote_id = new.quote_id and request_id is null;
    end if;
    if new.deleted_at is not null then
      update public.job_messages set done_at = now() where request_id = new.id and is_question and done_at is null;
    end if;
  else
    if new.quote_id is not null then
      update public.job_messages m set quote_id = new.quote_id,
        request_id = coalesce(m.request_id, (select r.id from public.quote_requests r where r.quote_id = new.quote_id and r.deleted_at is null order by r.created_at desc limit 1))
       where m.purchase_id = new.id and m.quote_id is null;
    end if;
    if new.deleted_at is not null then
      update public.job_messages set done_at = now() where purchase_id = new.id and quote_id is null and is_question and done_at is null;
    end if;
  end if;
  return null;
exception when others then
  return null; -- talep / sipariş kaydı bundan bozulmasın
end $$;
create or replace trigger job_messages_link after insert or update of quote_id, deleted_at on public.quote_requests
  for each row execute function private.job_messages_link();
create or replace trigger job_messages_link after insert or update of quote_id, deleted_at on public.purchase_orders
  for each row execute function private.job_messages_link();

-- Konuşma açılınca: bana gelen mesajlar ve bildirimi okundu
create or replace function public.job_thread_read(p_thread text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_active() then return; end if;
  update public.job_messages set read_at = now() where thread = p_thread and to_user = auth.uid() and read_at is null;
  update public.notification_log set read_at = now() where user_id = auth.uid() and tag = 'chat-' || p_thread and read_at is null;
end $$;

-- "Gerek kalmadı": soruyu soran, sorulan ya da yönetici kapatır
create or replace function public.job_question_close(p_id uuid) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_active() then return; end if;
  update public.job_messages set done_at = now()
   where id = p_id and is_question and done_at is null and (created_by = auth.uid() or to_user = auth.uid() or public.is_admin());
end $$;
revoke all on function public.job_thread_read(text), public.job_question_close(uuid) from public, anon;
grant execute on function public.job_thread_read(text), public.job_question_close(uuid) to authenticated;

-- 2 saat cevapsız soru: konuşma başına bir kez (İstanbul 09-18, pazar hariç; akşam sorulan sabah 09'dan sayılır)
create or replace function public.send_question_reminders() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  t timestamp := now() at time zone 'Europe/Istanbul';
  day_start timestamptz := (date_trunc('day', now() at time zone 'Europe/Istanbul') + interval '9 hours') at time zone 'Europe/Istanbul';
  g record; n int := 0;
begin
  if extract(hour from t) < 9 or extract(hour from t) >= 18 or extract(dow from t) = 0 then return 0; end if;
  for g in
    select to_user, thread, max(title) title, count(*) c, (array_agg(body order by created_at))[1] body, (array_agg(author_name order by created_at))[1] who, array_agg(id) ids
    from public.job_messages
    where is_question and done_at is null and reminded_at is null and to_user is not null
      and greatest(created_at, day_start) <= now() - interval '2 hours'
    group by to_user, thread limit 30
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
revoke all on function public.send_question_reminders() from public, anon, authenticated;
select cron.schedule('question-reminders', '*/15 6-14 * * 1-6', 'select public.send_question_reminders()');

-- Simgedeki sayıya cevap bekleyen sorular da eklenir
create or replace function private.badge_for(uid uuid) returns integer
language sql stable security definer set search_path to '' as $$
  select (select count(*) from public.quote_requests r where r.assigned_to = uid and r.status in ('yeni', 'hazirlaniyor'))::int
       + (select count(*) from public.notes n where n.assigned_to = uid and not n.done)::int
       + (select count(*) from public.job_messages m where m.to_user = uid and m.is_question and m.done_at is null)::int
       + case when coalesce((select is_admin from public.profiles where id = uid), false)
              then (select count(*) from public.quotes q where q.review_pending)::int else 0 end
$$;

alter publication supabase_realtime add table public.job_messages;
