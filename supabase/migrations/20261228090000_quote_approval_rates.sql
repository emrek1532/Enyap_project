-- Onaylanan teklifin döviz kuru onay gününde sabitlenir (v1.71.0).
-- Teklif onaylanınca o günkü TCMB döviz satış kuru quotes.fx_usd / fx_eur'a yazılır; sonradan değişmez.
-- Onay geri alınırsa boşalır, yeniden onaylanınca o günün kuru yazılır (approved_at ile aynı davranış).

create table if not exists private.fx_rates (
  day date primary key,          -- TCMB'nin yayın günü
  usd numeric not null check (usd > 1),
  eur numeric not null check (eur > 1),
  created_at timestamptz not null default now()
);
create table if not exists private.fx_requests (
  id bigint primary key,
  at timestamptz not null default now(),
  done boolean not null default false
);
alter table private.fx_rates enable row level security;
alter table private.fx_requests enable row level security;

alter table public.quotes add column if not exists fx_usd numeric;
alter table public.quotes add column if not exists fx_eur numeric;

-- O gün geçerli kur: o gün ya da öncesinde yayınlanan son kur (hafta sonu ve bayramda önceki iş günü)
create or replace function private.fx_on(p_day date) returns private.fx_rates
language sql stable security definer set search_path to '' as $$
  select r from private.fx_rates r where r.day <= p_day order by r.day desc limit 1
$$;

create or replace function private.quote_fx_stamp() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  r private.fx_rates;
  d timestamptz;
begin
  if tg_op = 'UPDATE' and new.status = old.status and old.fx_usd is not null then
    new.fx_usd := old.fx_usd; new.fx_eur := old.fx_eur;
    return new;
  end if;
  if new.status = 'onaylandi' then
    if tg_op = 'INSERT' or old.status is distinct from 'onaylandi' then d := coalesce(new.approved_at, now());
    else d := coalesce(new.approved_at, new.created_at); end if;
    r := private.fx_on((d at time zone 'Europe/Istanbul')::date);
    new.fx_usd := r.usd; new.fx_eur := r.eur;
  elsif new.status = 'gonderildi' then
    new.fx_usd := null; new.fx_eur := null;
  elsif tg_op = 'UPDATE' then
    new.fx_usd := old.fx_usd; new.fx_eur := old.fx_eur;  -- iptal: onay günündeki kur kalır
  end if;
  return new;
end $$;

-- Ad sırası önemli: quotes_approved_stamp'ten sonra çalışır (approved_at dolmuş olur)
create or replace trigger quotes_fx_stamp before insert or update on public.quotes
  for each row execute function private.quote_fx_stamp();

-- Günlük kur: önce önceki isteğin cevabı okunur, sonra yenisi istenir (pg_net cevabı arkadan gelir)
create or replace function private.fx_request() returns void
language sql security definer set search_path to '' as $$
  insert into private.fx_requests (id) select net.http_get('https://www.tcmb.gov.tr/kurlar/today.xml')
$$;

create or replace function private.fx_collect() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  q record; d date; u numeric; e numeric; n int := 0;
begin
  for q in
    select f.id, h.status_code, h.content from private.fx_requests f join net._http_response h on h.id = f.id where not f.done
  loop
    if q.status_code = 200 then
      d := to_date(substring(q.content from 'Tarih="([0-9.]+)"'), 'DD.MM.YYYY');
      u := substring(substring(q.content from 'Kod="USD"(.*)') from '<ForexSelling>([0-9.]+)<')::numeric;
      e := substring(substring(q.content from 'Kod="EUR"(.*)') from '<ForexSelling>([0-9.]+)<')::numeric;
      if d is not null and u > 1 and e > 1 then
        insert into private.fx_rates (day, usd, eur) values (d, u, e) on conflict (day) do nothing;
        n := n + 1;
      end if;
    end if;
    update private.fx_requests set done = true where id = q.id;
  end loop;
  -- En uzun bayram tatilinden uzun süredir kur gelmiyorsa hata ver: cron-failure-alert yöneticiye bildirir
  if (select max(day) from private.fx_rates) < current_date - 12 then
    raise exception 'TCMB kuru 12 gündür alınamadı';
  end if;
  return n;
end $$;

revoke all on function private.fx_on(date), private.quote_fx_stamp(), private.fx_request(), private.fx_collect() from public;

select cron.schedule('fx-rates-request', '5 5-17 * * 1-5', 'select private.fx_request()');
select cron.schedule('fx-rates', '8 5-17 * * 1-5', 'select private.fx_collect()');

-- Hata uyarısındaki iş adları
do $$
declare f text := pg_get_functiondef('public.send_cron_failure_alert()'::regprocedure);
begin
  if position('fx-rates' in f) = 0 then
    execute replace(f, 'when ''mikro-check-report''', 'when ''fx-rates'' then ''Günlük kur'' when ''fx-rates-request'' then ''Günlük kur isteği'' when ''mikro-check-report''');
  end if;
end $$;

-- Geçmiş onayların günlerindeki TCMB döviz satış kurları (tcmb.gov.tr/kurlar arşivi)
insert into private.fx_rates (day, usd, eur) values
('2025-08-25',40.9942,47.9636),
('2025-08-29',41.0178,47.8702),
('2025-09-01',41.1118,48.1967),
('2025-09-05',41.1711,48.0998),
('2025-09-09',41.2663,48.5154),
('2025-09-15',41.3293,48.5313),
('2025-09-18',41.3153,48.8584),
('2025-09-22',41.3727,48.6695),
('2025-09-23',41.4119,48.8523),
('2025-09-24',41.4471,48.7812),
('2025-09-25',41.4695,48.6946),
('2025-09-30',41.5816,48.839),
('2025-10-03',41.5974,48.8083),
('2025-10-08',41.708,48.4751),
('2025-10-09',41.7171,48.4575),
('2025-10-10',41.7138,48.274),
('2025-10-13',41.7947,48.4436),
('2025-10-14',41.8248,48.3345),
('2025-10-16',41.8488,48.7762),
('2025-10-17',41.8608,48.9739),
('2025-10-22',41.9721,48.6683),
('2025-10-24',41.918,48.6819),
('2025-10-27',41.9453,48.7964),
('2025-10-30',41.9755,48.7458),
('2025-11-03',42.0507,48.4532),
('2025-11-04',42.0798,48.4335),
('2025-11-07',42.1248,48.6155),
('2025-11-12',42.2396,48.9014),
('2025-11-13',42.2484,49.0525),
('2025-11-17',42.3287,49.1199),
('2025-11-24',42.4438,48.9353),
('2025-11-25',42.4432,48.9295),
('2025-11-27',42.4388,49.1763),
('2025-12-03',42.4465,49.4499),
('2025-12-04',42.4534,49.5474),
('2025-12-05',42.4369,49.4588),
('2025-12-09',42.5736,49.5766),
('2025-12-10',42.5945,49.5828),
('2025-12-11',42.6109,49.8569),
('2025-12-12',42.611,49.9909),
('2025-12-15',42.6978,50.1205),
('2025-12-16',42.7085,50.2088),
('2025-12-17',42.7285,50.0582),
('2025-12-19',42.7301,50.0515),
('2025-12-22',42.811,50.2158),
('2025-12-23',42.8244,50.4764),
('2025-12-26',42.8426,50.4454),
('2025-12-29',42.9315,50.5428),
('2025-12-30',42.9395,50.5441),
('2026-01-07',43.0517,50.3192),
('2026-01-08',43.0521,50.2749),
('2026-01-13',43.1541,50.3461),
('2026-01-14',43.1701,50.291),
('2026-01-21',43.2944,50.7096),
('2026-01-22',43.3026,50.6345),
('2026-01-23',43.2814,50.8019),
('2026-01-26',43.3758,51.4181),
('2026-01-27',43.3939,51.544),
('2026-01-29',43.4224,51.9426),
('2026-01-30',43.4195,51.7922),
('2026-02-03',43.4924,51.3276),
('2026-02-04',43.5027,51.426),
('2026-02-06',43.5325,51.336),
('2026-02-11',43.6417,52.0064),
('2026-02-13',43.6217,51.7314),
('2026-02-16',43.7161,51.8674),
('2026-02-17',43.7311,51.7769),
('2026-02-20',43.767,51.4751),
('2026-02-25',43.8677,51.7167),
('2026-02-26',43.8816,51.8051),
('2026-02-27',43.8789,51.7939),
('2026-03-05',43.9926,51.0733),
('2026-03-06',43.9846,50.9822),
('2026-03-10',44.0619,51.3097),
('2026-03-11',44.0756,51.1696),
('2026-03-13',44.1003,50.543),
('2026-03-27',44.3684,51.1069),
('2026-03-31',44.4761,51.0212),
('2026-04-02',44.4955,51.2807),
('2026-04-06',44.5887,51.4974),
('2026-04-08',44.5328,52.0614),
('2026-04-09',44.5904,52.0474),
('2026-04-10',44.5959,52.1683),
('2026-04-13',44.7159,52.2669),
('2026-04-14',44.7278,52.7229),
('2026-04-16',44.7593,52.76),
('2026-04-20',44.876,52.7962),
('2026-04-21',44.8908,52.8159),
('2026-04-28',45.0515,52.6761),
('2026-04-29',45.0661,52.7382),
('2026-04-30',45.0502,52.667),
('2026-05-04',45.1853,52.9286),
('2026-05-06',45.225,53.1917),
('2026-05-08',45.2714,53.232),
('2026-05-12',45.3946,53.3201),
('2026-05-13',45.4123,53.1794),
('2026-05-14',45.4299,53.1928),
('2026-05-18',45.5296,52.9771),
('2026-05-20',45.5909,52.8631),
('2026-05-22',45.6353,52.9552),
('2026-06-01',45.9073,53.5004),
('2026-06-03',45.9522,53.3728),
('2026-06-10',46.132,53.2844),
('2026-06-12',46.1688,53.4381),
('2026-06-16',46.2958,53.7042),
('2026-06-18',46.3293,53.21),
('2026-06-19',46.3557,53.1051),
('2026-06-22',46.4593,53.211),
('2026-06-24',46.4935,52.7632),
('2026-06-25',46.5139,52.8126),
('2026-06-26',46.5319,53.0242),
('2026-06-29',46.639,53.1906),
('2026-06-30',46.6586,53.1823),
('2026-07-01',46.6706,53.1847),
('2026-07-02',46.692,53.2651),
('2026-07-08',46.8536,53.4682),
('2026-07-10',46.8927,53.6159),
('2026-07-13',46.9966,53.6979),
('2026-07-14',47.0098,53.5755),
('2026-07-17',47.0705,53.8435),
('2026-07-21',47.1983,53.9056),
('2026-07-23',47.2317,53.9012),
('2026-07-29',47.3927,53.9842),
('2026-07-31',47.4305,54.5822),
('2026-08-03',47.5352,54.7867),
('2026-08-04',47.555,54.7397),
('2026-08-05',47.5736,54.9087),
('2026-08-10',47.7118,55.1414),
('2026-08-11',47.7364,55.0683),
('2026-08-12',47.7537,55.0978),
('2026-08-17',47.897,55.545),
('2026-08-18',47.9155,55.4658),
('2026-08-21',47.9662,56.1169),
('2026-08-25',48.0982,56.0901),
('2026-08-26',48.1157,56.1398),
('2026-08-28',48.1598,56.0853),
('2026-09-01',48.2759,55.9776),
('2026-09-02',48.2943,55.8934),
('2026-09-03',48.3107,56.0722),
('2026-09-04',48.3195,56.1581),
('2026-09-10',48.4941,56.4128),
('2026-09-11',48.5178,56.2766),
('2026-09-14',48.6218,56.1294),
('2026-09-15',48.646,56.1216),
('2026-09-17',48.6749,55.8552),
('2026-09-18',48.6992,55.8986),
('2026-09-21',48.8009,56.025),
('2026-09-22',48.8201,55.9519),
('2026-09-25',48.878,55.688),
('2026-09-29',49.0013,55.6103),
('2026-10-02',49.0582,55.1819),
('2026-10-05',49.1616,55.0757),
('2026-10-06',49.1802,55.2847),
('2026-10-07',49.1976,55.0898),
('2026-10-08',49.2152,55.0538),
('2026-10-09',49.216,55.2105),
('2026-10-12',49.3358,55.2068),
('2026-10-13',49.3681,55.2121),
('2026-10-14',49.3929,55.3027),
('2026-10-15',49.4204,55.411),
('2026-10-16',49.4463,55.618),
('2026-10-19',49.5523,55.5676),
('2026-10-20',49.578,55.6191),
('2026-10-21',49.6015,55.6781),
('2026-10-22',49.6281,55.7043),
('2026-10-23',49.654,55.5997),
('2026-10-26',49.7627,55.7542),
('2026-10-27',49.7892,55.5241),
('2026-11-02',49.9726,55.996),
('2026-11-03',49.9993,55.9471),
('2026-11-04',50.026,56.2588),
('2026-11-05',50.0489,56.2524),
('2026-11-06',50.0724,55.9609),
('2026-11-09',50.178,56.1137),
('2026-11-12',50.2595,55.7353),
('2026-11-13',50.283,55.6033),
('2026-11-18',50.4444,55.3446),
('2026-11-20',50.4936,55.397),
('2026-12-02',50.8592,55.2432),
('2026-12-03',50.8851,55.0916),
('2026-12-04',50.8999,54.9838),
('2026-12-07',51.0205,55.3512),
('2026-12-08',51.0468,55.4147),
('2026-12-09',51.0695,55.4861),
('2026-12-11',51.1107,55.2962),
('2026-12-14',51.2305,55.1522),
('2026-12-15',51.2554,55.029),
('2026-12-16',51.2805,54.9839),
('2026-12-17',51.3053,54.8634),
('2026-12-18',51.3241,55.0322),
('2026-12-21',51.4406,54.9999),
('2026-12-22',51.467,55.0624),
('2026-12-23',51.4918,55.0096),
('2026-12-24',51.5072,55.0325),
('2026-12-25',51.5492,55.1722),
('2026-12-28',51.6504,55.1721)
on conflict (day) do nothing;

-- Eski onaylı dövizli teklifler: onay günü (kayıtlı değilse teklif tarihi) kuru. Tetikleyiciler (bildirim, Sheets,
-- "son değiştiren") çalışmasın diye bu işlemde kapalı; synced_at elle yazılır ki cihazlar değişikliği alsın.
set local session_replication_role = replica;
update public.quotes q set fx_usd = r.usd, fx_eur = r.eur, synced_at = now()
from (select x.id, (private.fx_on((coalesce(x.approved_at, x.created_at) at time zone 'Europe/Istanbul')::date)).* from public.quotes x
      where x.status = 'onaylandi' and x.fx_usd is null
        and (x.currency <> 'TRY' or coalesce(x.amount_usd, 0) > 0 or coalesce(x.amount_eur, 0) > 0)) r
where q.id = r.id and r.usd is not null;
set local session_replication_role = origin;
