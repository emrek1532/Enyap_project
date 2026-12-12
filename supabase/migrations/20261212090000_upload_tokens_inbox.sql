-- iPhone/iPad Kestirmeler ile teklif PDF'i yükleme ("Enyap'a Gönder").
-- Kişiye özel gizli anahtar: yalnız SHA-256 özeti saklanır, anahtar bir kez gösterilir, iptal edilebilir.
-- Worker (/api/inbox/quote-pdf) PDF'i okur, inbox_quote_pdf ile teklifi anahtar sahibi adına açar,
-- PDF'i 10 dakikalık tek kullanımlık izinle requests kovasına yükler, inbox_attach_pdf ile teklife bağlı talebe ekler.

create table if not exists public.upload_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id),
  label text not null default 'iPhone',
  token_hash text not null unique,
  hint text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  use_count integer not null default 0,
  revoked_at timestamptz
);
alter table public.upload_tokens enable row level security;
create index if not exists upload_tokens_user_idx on public.upload_tokens(user_id);

-- Kişi kendi anahtarlarını, yönetici hepsini görür; ekleme/iptal yalnız RPC ile
create policy upload_tokens_read on public.upload_tokens for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- PDF yükleme izinleri (tek kullanımlık, kısa süreli)
create table if not exists private.inbox_slots (
  path text primary key,
  request_id uuid not null,
  user_id uuid not null,
  expires_at timestamptz not null,
  used_at timestamptz
);

create or replace function public.create_upload_token(p_label text default 'iPhone')
returns table (id uuid, token text)
language plpgsql security definer set search_path to '' as $$
declare
  t text := 'eny_' || encode(extensions.gen_random_bytes(24), 'hex');
  new_id uuid;
begin
  if auth.uid() is null or not public.can('quotes', 'edit') then
    raise exception 'Teklif ekleme yetkiniz yok.';
  end if;
  if (select count(*) from public.upload_tokens u where u.user_id = auth.uid() and u.revoked_at is null) >= 5 then
    raise exception 'En fazla 5 açık anahtar olabilir; önce birini iptal edin.';
  end if;
  insert into public.upload_tokens (user_id, label, token_hash, hint)
  values (auth.uid(), coalesce(nullif(left(trim(p_label), 40), ''), 'iPhone'),
          encode(extensions.digest(t, 'sha256'), 'hex'), right(t, 4))
  returning upload_tokens.id into new_id;
  return query select new_id, t;
end $$;

create or replace function public.revoke_upload_token(p_id uuid)
returns void
language plpgsql security definer set search_path to '' as $$
begin
  update public.upload_tokens set revoked_at = now()
   where upload_tokens.id = p_id and revoked_at is null
     and (user_id = auth.uid() or public.is_admin());
  if not found then raise exception 'Anahtar bulunamadı.'; end if;
end $$;

/** Anahtarı doğrular ve bu işlem boyunca anahtar sahibiyle oturum açmış gibi çalışır (tetikleyiciler, yetkiler) */
create or replace function private.inbox_login(p_token text)
returns uuid
language plpgsql security definer set search_path to '' as $$
declare uid uuid;
begin
  if coalesce(p_token, '') !~ '^eny_[0-9a-f]{48}$' then return null; end if;
  select t.user_id into uid from public.upload_tokens t
   join public.profiles p on p.id = t.user_id and p.status = 'active'
   where t.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and t.revoked_at is null;
  if uid is null then return null; end if;
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated')::text, true);
  if not public.can('quotes', 'edit') then return null; end if;
  update public.upload_tokens set last_used_at = now(), use_count = use_count + 1
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  return uid;
end $$;

/** Firma adını karşılaştırmak için sadeleştirir: büyük harf, Türkçe harfler düz, yalnız harf/rakam */
create or replace function private.firm_key(s text)
returns text language sql immutable set search_path to '' as $$
  select regexp_replace(translate(upper(coalesce(s, '')), 'İIıÇŞĞÜÖçşğüöÂâ', 'IIICSGUOCSGUOAA'), '[^A-Z0-9]+', '', 'g')
$$;

/**
 * PDF'ten okunan teklifi kaydeder. p: Worker'ın okuduğu alanlar
 * (quoteNumber, customerName, phone, city, date, paymentTerm, preparedBy, items, amountTry/Usd/Eur,
 * totalAmount, currency, reasons[], fileName).
 * Aynı teklif no varsa kayıt açmaz. Dönüş: status = created | duplicate | unauthorized.
 */
create or replace function public.inbox_quote_pdf(p_token text, p jsonb)
returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  uid uuid := private.inbox_login(p_token);
  qno text := nullif(trim(p->>'quoteNumber'), '');
  pdf_name text := nullif(trim(p->>'customerName'), '');
  dup record;
  n int;
  cname text;
  ccity text;
  reasons text[] := coalesce(array(select jsonb_array_elements_text(coalesce(p->'reasons', '[]'::jsonb))), '{}');
  qid text := 'qt-' || (extract(epoch from clock_timestamp()) * 1000)::bigint;
  rid uuid := gen_random_uuid();
  day date := nullif(p->>'date', '')::date;
  created timestamptz;
  role text;
  note text;
  review boolean;
  fname text := coalesce(nullif(regexp_replace(coalesce(p->>'fileName', ''), '[^A-Za-z0-9._-]+', '_', 'g'), ''), 'teklif.pdf');
  path text;
begin
  if uid is null then
    return jsonb_build_object('status', 'unauthorized');
  end if;

  -- Aynı teklif no: ikinci kayıt açılmaz
  if qno is not null then
    select q.id, q.quote_number, q.customer_name, q.total_amount, q.currency into dup
      from public.quotes q where upper(trim(q.quote_number)) = upper(qno) limit 1;
    if found then
      return jsonb_build_object('status', 'duplicate', 'quote_id', dup.id, 'quote_number', dup.quote_number,
        'customer', dup.customer_name, 'total', dup.total_amount, 'currency', dup.currency);
    end if;
  else
    reasons := array_append(reasons, 'teklif no okunamadı');
  end if;

  -- Firma: Mikro ünvanı ya da ad birebir (sadeleştirilmiş); olmazsa en benzer tek aday
  if pdf_name is not null then
    select count(*) into n from public.customers c
     where private.firm_key(c.mikro_title) = private.firm_key(pdf_name) or private.firm_key(c.name) = private.firm_key(pdf_name);
    if n = 1 then
      select c.name, nullif(c.city, '') into cname, ccity from public.customers c
       where private.firm_key(c.mikro_title) = private.firm_key(pdf_name) or private.firm_key(c.name) = private.firm_key(pdf_name);
    elsif n = 0 then
      select c.name, nullif(c.city, '') into cname, ccity from public.customers c
       where greatest(extensions.similarity(upper(coalesce(c.mikro_title, '')), upper(pdf_name)), extensions.similarity(upper(c.name), upper(pdf_name))) >= 0.6
       order by greatest(extensions.similarity(upper(coalesce(c.mikro_title, '')), upper(pdf_name)), extensions.similarity(upper(c.name), upper(pdf_name))) desc
       limit 1;
      if cname is not null then reasons := array_append(reasons, 'firma benzer adla eşlendi (' || cname || ')'); end if;
    end if;
    if cname is null then
      cname := coalesce(nullif(trim(p->>'customerTitle'), ''), initcap(lower(pdf_name)));
      reasons := array_append(reasons, 'firma carilerde bulunamadı');
    end if;
  else
    cname := 'Bilinmeyen firma';
    reasons := array_append(reasons, 'firma okunamadı');
  end if;

  if day is null then reasons := array_append(reasons, 'tarih okunamadı'); end if;
  if nullif(p->>'paymentTerm', '') is null then reasons := array_append(reasons, 'vade okunamadı'); end if;

  created := case when day is null or day = (now() at time zone 'Europe/Istanbul')::date then now()
                  else (day::text || ' 09:00:00+03')::timestamptz end;
  select coalesce(u.raw_user_meta_data->>'role', 'isparta') into role from auth.users u where u.id = uid;
  if role not in ('isparta', 'istanbul') then role := 'isparta'; end if;

  review := cardinality(reasons) > 0;
  note := 'Kestirme ile PDF''ten yüklendi' || case when review then ' · Kontrol: ' || array_to_string(reasons, '; ') else '' end;

  insert into public.quotes (id, quote_number, customer_name, customer_phone, city, request_channel, status, items,
    total_amount, currency, amount_try, amount_usd, amount_eur, valid_until, created_by, assigned_to, notes,
    prepared_by, payment_term, created_at, updated_at, owner_id, review_pending)
  values (qid, coalesce(qno, '-'), cname, coalesce(nullif(p->>'phone', ''), ''), coalesce(ccity, nullif(p->>'city', ''), ''),
    'telefon', 'gonderildi', coalesce(p->'items', '[]'::jsonb),
    coalesce((p->>'totalAmount')::numeric, 0), coalesce(nullif(p->>'currency', ''), 'TRY'),
    coalesce((p->>'amountTry')::numeric, 0), coalesce((p->>'amountUsd')::numeric, 0), coalesce((p->>'amountEur')::numeric, 0),
    (created at time zone 'Europe/Istanbul')::date + 5, role, 'istanbul', note,
    nullif(p->>'preparedBy', ''), nullif(p->>'paymentTerm', ''), created, created, uid, review);

  -- PDF teklife bağlı talebe eklenir (teklif penceresinde "Ekler")
  insert into public.quote_requests (id, customer_name, note, files, status, quote_id, created_by)
  values (rid, cname, 'Kestirme: teklif PDF''i', '[]'::jsonb, 'yuklendi', qid, uid);
  path := rid::text || '/' || (extract(epoch from clock_timestamp()) * 1000)::bigint || '-' || right(fname, 60);
  insert into private.inbox_slots (path, request_id, user_id, expires_at) values (path, rid, uid, now() + interval '10 minutes');

  return jsonb_build_object('status', 'created', 'quote_id', qid, 'quote_number', coalesce(qno, '-'), 'customer', cname,
    'total', coalesce((p->>'totalAmount')::numeric, 0), 'currency', coalesce(nullif(p->>'currency', ''), 'TRY'),
    'review', review, 'reasons', to_jsonb(reasons), 'upload_path', path);
end $$;

/** Depolama kuralı: yalnız açık (kullanılmamış, süresi dolmamış) izin yoluna yükleme */
create or replace function public.inbox_slot_ok(p_path text)
returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from private.inbox_slots s where s.path = p_path and s.used_at is null and s.expires_at > now())
$$;

create policy requests_files_inbox_insert on storage.objects for insert to anon
  with check (bucket_id = 'requests' and public.inbox_slot_ok(name));

/** Yüklenen PDF'i talebin dosyalarına ekler ve izni kapatır */
create or replace function public.inbox_attach_pdf(p_token text, p_path text, p_name text, p_size bigint)
returns boolean
language plpgsql security definer set search_path to '' as $$
declare
  uid uuid := private.inbox_login(p_token);
  s record;
begin
  if uid is null then return false; end if;
  select * into s from private.inbox_slots where path = p_path and user_id = uid and used_at is null;
  if not found then return false; end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'requests' and o.name = p_path) then return false; end if;
  update private.inbox_slots set used_at = now() where path = p_path;
  update public.quote_requests
     set files = files || jsonb_build_array(jsonb_build_object('path', p_path, 'name', coalesce(nullif(p_name, ''), 'teklif.pdf'),
                                                               'type', 'application/pdf', 'size', p_size))
   where id = s.request_id;
  return true;
end $$;

revoke all on function public.create_upload_token(text) from public, anon;
revoke all on function public.revoke_upload_token(uuid) from public, anon;
grant execute on function public.create_upload_token(text) to authenticated;
grant execute on function public.revoke_upload_token(uuid) to authenticated;
revoke all on function private.inbox_login(text) from public, anon, authenticated;
grant execute on function public.inbox_quote_pdf(text, jsonb) to anon, authenticated;
grant execute on function public.inbox_attach_pdf(text, text, text, bigint) to anon, authenticated;
grant execute on function public.inbox_slot_ok(text) to anon, authenticated;
