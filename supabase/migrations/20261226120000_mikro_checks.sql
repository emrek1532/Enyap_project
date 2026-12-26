-- Haftalık Mikro teklif kontrolü: yüklenen listenin özeti saklanır; cumartesi 13:00'te Sıla'ya hatırlatma,
-- 14:00'ten sonra yöneticiye sonuç (yapılmadı / N eksik / tamam). Sonuç bildirim anındaki tekliflerden hesaplanır.
create table if not exists public.mikro_checks (
  id bigint generated always as identity primary key,
  day date not null,
  by uuid not null,
  at timestamptz not null default now(),
  file_name text,
  from_date date,
  to_date date,
  -- Listenin satırları: {no, title, code, date, by, closed, partial, k}; k = 's' sistemdeki müşteri, 'u' müşterisi kesin değil
  rows jsonb not null,
  unique (day, by)
);
alter table public.mikro_checks enable row level security;
revoke all on public.mikro_checks from anon, authenticated;
grant select on public.mikro_checks to authenticated;

-- Tüm teklifleri ve müşterileri görebilen kişi (düğmenin göründüğü kişiler)
create or replace function public.can_mikro_check() returns boolean
language sql stable security definer set search_path to '' as $$
  select public.is_active() and public.can('quotes', 'view') and public.can('customers', 'view')
    and coalesce((select is_admin or coalesce(perms->>'others', 'edit') <> 'none' from public.profiles where id = auth.uid()), false)
$$;
revoke all on function public.can_mikro_check() from public, anon;
grant execute on function public.can_mikro_check() to authenticated;

create policy mikro_checks_read on public.mikro_checks for select to authenticated using ((select public.can_mikro_check()));

create or replace function public.save_mikro_check(p_file text, p_from date, p_to date, p_rows jsonb) returns bigint
language plpgsql security definer set search_path to '' as $$
declare r bigint;
begin
  if not public.can_mikro_check() then raise exception 'Yetki yok'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 5000 or length(p_rows::text) > 2000000 then
    raise exception 'Liste geçersiz';
  end if;
  insert into public.mikro_checks (day, by, at, file_name, from_date, to_date, rows)
  values ((now() at time zone 'Europe/Istanbul')::date, auth.uid(), now(), left(p_file, 200), p_from, p_to, p_rows)
  on conflict (day, by) do update set at = excluded.at, file_name = excluded.file_name,
    from_date = excluded.from_date, to_date = excluded.to_date, rows = excluded.rows
  returning id into r;
  return r;
end $$;
revoke all on function public.save_mikro_check(text, date, date, jsonb) from public, anon;
grant execute on function public.save_mikro_check(text, date, date, jsonb) to authenticated;

-- Kontrolün şu anki sonucu: sistemde olmayanlar, Kapalı olup onaylanmamış / "Siparişe aldım" denmemiş olanlar
create or replace function private.mikro_check_state(p_id bigint)
returns table (missing int, missing_text text, not_approved int, not_processed int, unsure int, total int)
language sql stable security definer set search_path to '' as $$
  with c as (select * from public.mikro_checks where id = p_id),
  r as (select e->>'no' as no, e->>'title' as title, (e->>'closed')::boolean as closed, e->>'k' as k
          from c cross join lateral jsonb_array_elements(c.rows) e),
  q as (select regexp_replace(trim(quote_number), '\s*[-/ ]\s*R\d+$', '', 'i') as no,
               bool_or(status = 'onaylandi') as won,
               bool_or(status = 'onaylandi' and (processed_at is not null or approved_at is null)) as done
          from public.quotes group by 1),
  x as (select r.*, q.no is not null as found, coalesce(q.won, false) as won, coalesce(q.done, false) as done
          from r left join q on q.no = r.no)
  select (count(*) filter (where k = 's' and not found))::int,
         (select string_agg(t.no || ' ' || array_to_string((string_to_array(t.title, ' '))[1:2], ' '), ', ' order by t.no desc)
            from (select x2.no, x2.title from x x2 where x2.k = 's' and not x2.found order by x2.no desc limit 3) t),
         (count(*) filter (where k = 's' and found and closed and not won))::int,
         (count(*) filter (where k = 's' and found and closed and won and not done))::int,
         (count(*) filter (where k = 'u' and not found))::int,
         count(*)::int
  from x
$$;
revoke all on function private.mikro_check_state(bigint) from public, anon, authenticated;

-- 13:00 hatırlatması: Sıla Nur Alçı. Bugün yapılmış ve eksiği yoksa gönderilmez.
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
    if s.missing + s.not_approved + s.not_processed = 0 then return 0; end if;
  end if;
  perform private.push_to_user(sila, '📋 Mikro teklif kontrolü zamanı',
    'Mikro''dan bu haftanın teklif listesini Excel olarak al, buraya dokun ve yükle. Sistemde olmayan teklifler ve siparişe alınmamış Kapalı olanlar çıkar.',
    '/?mikro-check=1', 'mikro-check');
  return 1;
end $$;
revoke execute on function public.send_mikro_check_reminder() from anon, authenticated, public;

-- 14:00 sonucu; sonra yarım saatte bir bakılır, yalnız durum değiştiyse (yapıldı / tamamlandı) yeniden bildirilir
create table if not exists private.mikro_reports (day date primary key, state text not null, at timestamptz not null default now());

create or replace function public.send_mikro_check_report() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  today constant date := (now() at time zone 'Europe/Istanbul')::date;
  c record; s record; a record;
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
    if s.missing + s.not_approved + s.not_processed = 0 then
      st := 'tamam';
      ttl := '✅ Mikro teklif kontrolü: ' || who || ' tamamladı';
      msg := 'Eksik teklif yok, Mikro''da kapalı olanların hepsi siparişe alınmış.';
    else
      st := 'eksik';
      ttl := '⚠️ Mikro teklif kontrolü: ' || case when s.missing > 0 then s.missing || ' eksik teklif' else (s.not_approved + s.not_processed) || ' teklif siparişe alınmamış' end;
      msg := concat_ws(' · ',
        case when s.missing > 0 then 'Sistemde yok: ' || s.missing_text || case when s.missing > 3 then ' +' || (s.missing - 3) else '' end end,
        case when s.not_approved > 0 then s.not_approved || ' teklif Mikro''da kapalı, sistemde onaylı değil' end,
        case when s.not_processed > 0 then s.not_processed || ' onaylı teklif siparişe alınmamış' end);
    end if;
    if s.unsure > 0 then msg := msg || ' · ' || s.unsure || ' teklifte müşteri kesin değil'; end if;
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

do $do$
declare d text := pg_get_functiondef('public.send_cron_failure_alert()'::regprocedure);
begin
  if d not like '%mikro-check%' then
    execute replace(d, 'else j.jobname end', 'when ''mikro-check-reminder'' then ''Mikro kontrol hatırlatması'' when ''mikro-check-report'' then ''Mikro kontrol sonucu'' else j.jobname end');
  end if;
end $do$;

-- UTC: cumartesi 10:00 = İstanbul 13:00; 11:00-15:30 = İstanbul 14:00-18:30
select cron.schedule('mikro-check-reminder', '0 10 * * 6', 'select public.send_mikro_check_reminder()');
select cron.schedule('mikro-check-report', '0,30 11-15 * * 6', 'select public.send_mikro_check_report()');
