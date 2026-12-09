-- Yönetim: ayrıntılı hareket kaydı (kim, hangi kaydı, hangi alanı eskiden → yeniye) ve gönderilen bildirimlerin kaydı.
-- Yalnız yönetici okur. Sistem işleri (oturumsuz: cron, Sheets) hareket olarak yazılmaz.

-- 1) Hareketler ------------------------------------------------------------
create table if not exists public.audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_name text,
  entity text not null,
  record_id text,
  op text not null,            -- ekle / degistir / sil
  title text,
  changes jsonb                -- { alan: [eski, yeni] }
);
create index if not exists audit_log_at on public.audit_log (at desc);
create index if not exists audit_log_actor_at on public.audit_log (actor, at desc);
create index if not exists audit_log_record on public.audit_log (entity, record_id);
alter table public.audit_log enable row level security;
create policy audit_log_admin_read on public.audit_log for select using (public.is_admin());

-- Değeri kısa göster: uzun yazı kısaltılır, liste "N kalem" olur
create or replace function private.audit_val(v jsonb) returns jsonb
language sql immutable set search_path to '' as $$
  select case
    when v is null or v = 'null'::jsonb then null
    when jsonb_typeof(v) = 'array' then to_jsonb(jsonb_array_length(v) || ' adet')
    when jsonb_typeof(v) = 'object' then to_jsonb('…'::text)
    when jsonb_typeof(v) = 'string' and length(v #>> '{}') > 240 then to_jsonb(left(v #>> '{}', 240) || '…')
    else v end
$$;

create or replace function private.audit_row() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  o jsonb; n jsonb; j jsonb;
  ch jsonb := '{}'::jsonb;
  k text;
  skip text[] := array['updated_at','synced_at','updated_by','created_at','reminded_at','reminded_on','rev','raw_whatsapp_text',
                       'mikro_balance','mikro_balance_date','last_visit','signature_path','seq','imported','total_usd'];
  kind text;
  who text;
begin
  if auth.uid() is null then return null; end if;
  if tg_op = 'INSERT' then o := '{}'::jsonb; n := to_jsonb(new); kind := 'ekle';
  elsif tg_op = 'UPDATE' then o := to_jsonb(old); n := to_jsonb(new); kind := 'degistir';
  else o := to_jsonb(old); n := '{}'::jsonb; kind := 'sil'; end if;
  j := case when kind = 'sil' then o else n end;

  if kind <> 'sil' then
    for k in select jsonb_object_keys(n) loop
      continue when k = any(skip) or k = 'id';
      if (o -> k) is distinct from (n -> k) and not (kind = 'ekle' and (n -> k) in ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb, 'false'::jsonb)) then
        ch := ch || jsonb_build_object(k, jsonb_build_array(private.audit_val(o -> k), private.audit_val(n -> k)));
      end if;
    end loop;
    if kind = 'degistir' and ch = '{}'::jsonb then return null; end if;
    -- Kayıt silindi işareti (talep, sipariş)
    if kind = 'degistir' and ch ? 'deleted_at' and (n ->> 'deleted_at') is not null then kind := 'sil'; end if;
  end if;

  select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = auth.uid();
  insert into public.audit_log (actor, actor_name, entity, record_id, op, title, changes)
  values (auth.uid(), who, tg_table_name, coalesce(j ->> 'id', j ->> 'no'), kind,
    left(case tg_table_name
      when 'quotes' then concat_ws(' · ', nullif(j ->> 'quote_number', ''), j ->> 'customer_name')
      when 'customers' then j ->> 'name'
      when 'collections' then concat_ws(' · ', j ->> 'customer_name', (j ->> 'amount') || ' ' || coalesce(j ->> 'currency', ''), j ->> 'method')
      when 'expenses' then concat_ws(' · ', j ->> 'category', (j ->> 'amount') || ' ' || coalesce(j ->> 'currency', ''))
      when 'notes' then j ->> 'content'
      when 'quote_requests' then j ->> 'customer_name'
      when 'purchase_orders' then concat_ws(' · ', j ->> 'supplier_name', nullif(j ->> 'customer_name', ''))
      when 'po_suppliers' then j ->> 'name'
      when 'return_forms' then concat_ws(' · ', j ->> 'no', j ->> 'customer_name')
      when 'collection_receipts' then concat_ws(' · ', j ->> 'no', j ->> 'customer_name')
      else j ->> 'id' end, 160),
    nullif(ch, '{}'::jsonb));
  return null;
exception when others then
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['quotes','customers','collections','expenses','notes','quote_requests','purchase_orders','po_suppliers','return_forms','collection_receipts'] loop
    execute format('create or replace trigger audit_row after insert or update on public.%I for each row execute function private.audit_row()', t);
  end loop;
end $$;

-- Girişler: yönetici görür
create policy profile_visits_admin_read on public.profile_visits for select using (public.is_admin());

-- 2) Bildirimler -----------------------------------------------------------
create table if not exists public.notification_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  user_id uuid,
  title text,
  body text,
  url text,
  tag text,
  devices int not null default 0
);
create index if not exists notification_log_at on public.notification_log (at desc);
create index if not exists notification_log_user_at on public.notification_log (user_id, at desc);
alter table public.notification_log enable row level security;
create policy notification_log_admin_read on public.notification_log for select using (public.is_admin());

create or replace function private.log_push(uid uuid, p jsonb, devs int) returns void
language plpgsql security definer set search_path to '' as $$
begin
  -- Aynı kişiye aynı bildirim (çok cihaz) tek satır
  update public.notification_log set devices = devices + devs
   where user_id is not distinct from uid and tag is not distinct from (p ->> 'tag') and at > now() - interval '2 minutes';
  if not found then
    insert into public.notification_log (user_id, title, body, url, tag, devices)
    values (uid, p ->> 'title', p ->> 'body', p ->> 'url', p ->> 'tag', devs);
  end if;
exception when others then null;
end $$;

-- Eski hatırlatma işlevleri cihaz başına gönderir: aynı gönderimi kayıtla birlikte yapan yardımcı
create or replace function private.push_post(p_email text, p_body jsonb) returns void
language plpgsql security definer set search_path to '' as $$
begin
  perform net.http_post(
    url := 'https://enyap-project.sakiremre153207.workers.dev/api/push/send',
    body := p_body,
    headers := '{"content-type":"application/json"}'::jsonb,
    timeout_milliseconds := 10000);
  perform private.log_push((select id from public.profiles where lower(email) = lower(p_email) limit 1), p_body -> 'payload', 1);
end $$;

do $$
declare f text; d text;
begin
  foreach f in array array['send_followup_reminders','send_quote_reminders','send_weekly_summary'] loop
    d := pg_get_functiondef(('public.' || f || '()')::regprocedure);
    d := regexp_replace(d,
      'perform net\.http_post\(\s*url := ''[^'']+'',\s*body := (jsonb_build_object\(.*?\)\)),\s*headers := ''\{"content-type":"application/json"\}''::jsonb,\s*timeout_milliseconds := 10000\);',
      'perform private.push_post(s.user_email, \1);', 'g');
    if position('private.push_post' in d) = 0 then raise exception 'push_post yerleşmedi: %', f; end if;
    execute d;
  end loop;
end $$;

create or replace function private.push_to_user(uid uuid, p_title text, p_body text, p_url text, p_tag text) returns integer
language plpgsql security definer set search_path to '' as $$
declare
  cfg record;
  s record;
  n int := 0;
  b int := private.badge_for(uid);
begin
  select * into cfg from public.push_config where id = 1;
  if not found then return 0; end if;
  for s in
    select ps.* from public.push_subscriptions ps
    join public.profiles p on lower(p.email) = lower(ps.user_email)
    where p.id = uid and p.status = 'active'
  loop
    perform net.http_post(
      url := 'https://enyap-project.sakiremre153207.workers.dev/api/push/send',
      body := jsonb_build_object(
        'vapid', jsonb_build_object('public', cfg.vapid_public, 'private', cfg.vapid_private_jwk, 'subject', cfg.subject),
        'subscription', jsonb_build_object('endpoint', s.endpoint, 'keys', jsonb_build_object('p256dh', s.p256dh, 'auth', s.auth)),
        'payload', jsonb_build_object('title', p_title, 'body', p_body, 'url', p_url, 'tag', p_tag, 'badge', b)),
      headers := '{"content-type":"application/json"}'::jsonb,
      timeout_milliseconds := 10000);
    n := n + 1;
  end loop;
  -- Cihazı olmasa da kayda geçer (devices = 0: telefona ulaşmadı)
  perform private.log_push(uid, jsonb_build_object('title', p_title, 'body', p_body, 'url', p_url, 'tag', p_tag), n);
  return n;
end $$;
