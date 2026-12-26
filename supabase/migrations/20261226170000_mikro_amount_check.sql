-- Mikro kontrolü: var olan tekliflerde iskontosuz toplam (Mikro "Brüt Fiyat" = miktar × liste fiyatı, dövizler çevrilmeden)
-- karşılaştırılır; %5'ten büyük fark cumartesi sonucunda uyarılır (istemcide compareMikroQuotes / AMOUNT_GAP ile aynı kural).
create or replace function private.mikro_amount_off(p_id bigint) returns table (n int, txt text)
language sql stable security definer set search_path to '' as $$
  with r as (select e->>'no' as no, (e->>'gross')::numeric as gross
               from public.mikro_checks c cross join lateral jsonb_array_elements(c.rows) e
              where c.id = p_id and e->>'k' = 's' and (e->>'gross')::numeric > 0),
  q as (select distinct on (1) regexp_replace(trim(quote_number), '\s*[-/ ]\s*R\d+$', '', 'i') as no, items
          from public.quotes order by 1, (status = 'onaylandi') desc, rev desc nulls last),
  x as (select r.no, r.gross, (select sum((i->>'quantity')::numeric * (i->>'unitPrice')::numeric) from jsonb_array_elements(q.items) i) as sys
          from r join q on q.no = r.no where jsonb_typeof(q.items) = 'array'),
  y as (select no from x where sys > 0 and abs(gross - sys) > 0.05 * gross)
  select (select count(*) from y)::int, (select string_agg(z.no, ', ' order by z.no desc) from (select no from y order by no desc limit 5) z)
$$;
revoke all on function private.mikro_amount_off(bigint) from public, anon, authenticated;

create or replace function public.send_mikro_check_reminder() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  sila constant uuid := '546396dd-4777-4d88-ba89-81b52a88adea';
  c_id bigint; s record;
begin
  if not exists (select 1 from public.profiles where id = sila and status = 'active') then return 0; end if;
  select id into c_id from public.mikro_checks where day = (now() at time zone 'Europe/Istanbul')::date order by at desc limit 1;
  if c_id is not null then
    select * into s from private.mikro_check_state(c_id);
    if s.missing + s.not_approved + s.not_processed = 0 and (select n from private.mikro_amount_off(c_id)) = 0 then return 0; end if;
  end if;
  perform private.push_to_user(sila, '📋 Mikro teklif kontrolü zamanı',
    'Mikro''dan bu haftanın teklif listesini Excel olarak al, buraya dokun ve yükle. Sistemde olmayan teklifler ve siparişe alınmamış Kapalı olanlar çıkar.',
    '/?mikro-check=1', 'mikro-check');
  return 1;
end $$;
revoke execute on function public.send_mikro_check_reminder() from anon, authenticated, public;

create or replace function public.send_mikro_check_report() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  today constant date := (now() at time zone 'Europe/Istanbul')::date;
  c record; s record; a record; f record;
  prev text; st text; ttl text; msg text; who text; n int := 0;
begin
  select state into prev from private.mikro_reports where day = today;
  if prev = 'tamam' then return 0; end if;
  select m.id, m.from_date, m.to_date, coalesce(nullif(p.full_name, ''), p.email) as name into c
    from public.mikro_checks m join public.profiles p on p.id = m.by where m.day = today order by m.at desc limit 1;
  if not found then
    st := 'yok';
    ttl := '⏳ Mikro teklif kontrolü henüz yapılmadı';
    msg := 'Sıla bu haftanın listesini daha yüklemedi. Yükleyince sonucu bildirim olarak gelir.';
  else
    who := split_part(c.name, ' ', 1);
    select * into s from private.mikro_check_state(c.id);
    select * into f from private.mikro_amount_off(c.id);
    if s.missing + s.not_approved + s.not_processed + f.n = 0 then
      st := 'tamam';
      ttl := '✅ Mikro teklif kontrolü: ' || who || ' tamamladı';
      msg := 'Eksik teklif yok, Mikro''da kapalı olanların hepsi siparişe alınmış.';
    else
      st := 'eksik';
      ttl := '⚠️ Mikro teklif kontrolü: ' || case when s.missing > 0 then s.missing || ' eksik teklif' when s.not_approved + s.not_processed > 0 then (s.not_approved + s.not_processed) || ' teklif siparişe alınmamış'
        else f.n || ' teklifte tutar farklı' end;
      msg := concat_ws(' · ',
        case when s.missing > 0 then 'Sistemde yok: ' || s.missing_text || case when s.missing > 3 then ' +' || (s.missing - 3) else '' end end,
        case when f.n > 0 then f.n || ' teklifte tutar Mikro''dan farklı: ' || f.txt end,
        case when s.not_approved > 0 then s.not_approved || ' teklif Mikro''da kapalı, sistemde onaylı değil' end,
        case when s.not_processed > 0 then s.not_processed || ' onaylı teklif siparişe alınmamış' end);
    end if;
    if s.unsure > 0 then msg := msg || ' · ' || s.unsure || ' teklifte müşteri kesin değil'; end if;
    msg := msg || coalesce(' · ' || private.mikro_boss_text(c.id), '');
    msg := msg || ' (' || s.total || ' teklif' || coalesce(', ' || to_char(c.from_date, 'DD.MM') || '–' || to_char(c.to_date, 'DD.MM'), '') || ')';
  end if;
  if st = prev then return 0; end if;
  insert into private.mikro_reports (day, state) values (today, st)
    on conflict (day) do update set state = excluded.state, at = now();
  for a in select id from public.profiles where status = 'active' and is_admin loop
    perform private.push_to_user(a.id, ttl, msg, '/?mikro-check=1', 'mikro-check');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.send_mikro_check_report() from anon, authenticated, public;
