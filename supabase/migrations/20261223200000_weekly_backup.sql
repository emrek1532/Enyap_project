-- Haftalık otomatik yedek: her pazar 03:17 (İstanbul) bütün public tablolar sıkıştırılmış JSON olarak
-- gizli `backups` kovasına yazılır (Edge Function weekly-backup). Son 8 yedek durur.
-- 09:12'de denetim: o gün tam yedek yoksa yöneticilere bildirim gider. Geri yükleme: docs/yedek.md

-- Kovaya politika yazılmaz: uygulama kullanıcıları göremez, yalnız sunucu ve Supabase paneli erişir.
insert into storage.buckets (id, name, public) values ('backups', 'backups', false) on conflict (id) do nothing;

create table if not exists private.backup_config (
  id int primary key default 1 check (id = 1),
  key text not null default encode(extensions.gen_random_bytes(32), 'hex')
);
insert into private.backup_config (id) values (1) on conflict (id) do nothing;

create table if not exists private.backup_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  folder text not null,
  ok boolean not null,
  info jsonb not null default '{}'
);
alter table private.backup_config enable row level security;
alter table private.backup_log enable row level security;

create or replace function public.backup_key_ok(p_key text)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from private.backup_config where key = p_key);
$$;

-- Yedeklenecek tablolar: yeni tablo eklenince kendiliğinden girer.
-- Dışarıda kalanlar: gizli anahtarlar ve yeniden üretilebilen / günlük niteliğindeki veriler.
create or replace function public.backup_tables()
returns json language sql stable security definer set search_path to '' as $$
  select json_agg(c.relname order by c.relname)
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'
    and c.relname not in ('push_config', 'push_subscriptions', 'upload_tokens',
                          'ai_usage', 'notification_log', 'pricelist_jobs',
                          'supplier_raw_pages', 'supplier_brand_cache');
$$;

create or replace function public.backup_dump(p_table text)
returns json language plpgsql stable security definer set search_path to '' set statement_timeout to '60s' as $$
declare
  r json;
begin
  if not exists (select 1 from json_array_elements_text(public.backup_tables()) t where t = p_table) then
    raise exception 'Yedeklenmeyen tablo: %', p_table;
  end if;
  execute format('select json_build_object(''table'', %L, ''count'', count(*), ''rows'', coalesce(json_agg(x), ''[]''::json)) from public.%I x',
                 p_table, p_table) into r;
  return r;
end $$;

create or replace function public.backup_finish(p_folder text, p_ok boolean, p_info jsonb)
returns void language sql security definer set search_path to '' as $$
  insert into private.backup_log (folder, ok, info) values (p_folder, p_ok, p_info);
$$;

create or replace function public.run_weekly_backup()
returns bigint language sql security definer set search_path to '' as $$
  select net.http_post(
    url := 'https://aaduhhdwemnyqhnttcat.supabase.co/functions/v1/weekly-backup',
    headers := jsonb_build_object('content-type', 'application/json', 'x-backup-key', c.key),
    body := '{}'::jsonb,
    timeout_milliseconds := 140000)
  from private.backup_config c where c.id = 1;
$$;

create or replace function public.check_weekly_backup()
returns integer language plpgsql security definer set search_path to '' as $$
declare
  a record;
  n int := 0;
begin
  if exists (select 1 from private.backup_log where ok and at > now() - interval '12 hours') then return 0; end if;
  for a in select id from public.profiles where status = 'active' and is_admin loop
    begin
      perform private.push_to_user(a.id, '⚠️ Haftalık yedek alınamadı',
        'Bu haftanın veri yedeği tamamlanmadı. Verileriniz yerinde; yalnız yedek eksik.', '/', 'weekly-backup');
      n := n + 1;
    exception when others then null;
    end;
  end loop;
  return n;
end $$;

revoke all on function public.backup_key_ok(text), public.backup_tables(), public.backup_dump(text),
  public.backup_finish(text, boolean, jsonb), public.run_weekly_backup(), public.check_weekly_backup()
  from public, anon, authenticated;
grant execute on function public.backup_key_ok(text), public.backup_tables(), public.backup_dump(text),
  public.backup_finish(text, boolean, jsonb) to service_role;

-- pg_cron UTC çalışır: 00:17 = İstanbul 03:17, 06:12 = İstanbul 09:12 (pazar)
select cron.schedule('weekly-backup', '17 0 * * 0', 'select public.run_weekly_backup()');
select cron.schedule('weekly-backup-check', '12 6 * * 0', 'select public.check_weekly_backup()');
