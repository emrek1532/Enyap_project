-- Kestirme yüklemesi: teklife not yazılmaz, PDF eki ve bağlı talep açılmaz (kullanıcı "Ekler ve notlar kısmına gerek yok" dedi).
-- Kontrol nedenleri yalnız kestirmenin bildiriminde görünür; review_pending yine işaretlenir.

/**
 * PDF'ten okunan teklifi kaydeder. p: Worker'ın okuduğu alanlar
 * (quoteNumber, customerName, phone, city, date, paymentTerm, preparedBy, items, amountTry/Usd/Eur,
 * totalAmount, currency, reasons[], fileName).
 * Aynı teklif no varsa kayıt açmaz. Not yazılmaz, PDF saklanmaz (kullanıcı istemedi). Dönüş: status = created | duplicate | unauthorized.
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
  day date := nullif(p->>'date', '')::date;
  created timestamptz;
  role text;
  review boolean;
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
      -- Benzer ad: ayırt edici ilk kelime aynı ve ayırt edici kısım çok benzer olmalı
      select c.name, nullif(c.city, '') into cname, ccity from public.customers c
       cross join lateral (select private.firm_core(coalesce(nullif(c.mikro_title, ''), c.name)) k1, private.firm_core(c.name) k2, private.firm_core(pdf_name) k) x
       where x.k <> '' and (split_part(x.k1, ' ', 1) = split_part(x.k, ' ', 1) or split_part(x.k2, ' ', 1) = split_part(x.k, ' ', 1))
         and greatest(extensions.similarity(x.k1, x.k), extensions.similarity(x.k2, x.k)) >= 0.7
       order by greatest(extensions.similarity(x.k1, x.k), extensions.similarity(x.k2, x.k)) desc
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

  insert into public.quotes (id, quote_number, customer_name, customer_phone, city, request_channel, status, items,
    total_amount, currency, amount_try, amount_usd, amount_eur, valid_until, created_by, assigned_to, notes,
    prepared_by, payment_term, created_at, updated_at, owner_id, review_pending)
  values (qid, coalesce(qno, '-'), cname, coalesce(nullif(p->>'phone', ''), ''), coalesce(ccity, nullif(p->>'city', ''), ''),
    'telefon', 'gonderildi', coalesce(p->'items', '[]'::jsonb),
    coalesce((p->>'totalAmount')::numeric, 0), coalesce(nullif(p->>'currency', ''), 'TRY'),
    coalesce((p->>'amountTry')::numeric, 0), coalesce((p->>'amountUsd')::numeric, 0), coalesce((p->>'amountEur')::numeric, 0),
    (created at time zone 'Europe/Istanbul')::date + 5, role, 'istanbul', null,
    nullif(p->>'preparedBy', ''), nullif(p->>'paymentTerm', ''), created, created, uid, review);

  return jsonb_build_object('status', 'created', 'quote_id', qid, 'quote_number', coalesce(qno, '-'), 'customer', cname,
    'total', coalesce((p->>'totalAmount')::numeric, 0), 'currency', coalesce(nullif(p->>'currency', ''), 'TRY'),
    'review', review, 'reasons', to_jsonb(reasons));
end $$;
