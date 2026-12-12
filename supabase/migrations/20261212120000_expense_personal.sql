-- Şahsi harcama: kullanıcının kendi kullanımı, parasını şirkete öder.
-- Hiçbir toplama/rapora/dışa aktarıma girmez; Google Sheets "Harcamalar"dan çıkarılır.
-- Eski kayıtlar kendiliğinden şahsi olmaz (varsayılan false).
alter table public.expenses add column if not exists personal boolean not null default false;
alter table public.expenses add column if not exists personal_paid_at date;

-- Sheets: şahsi kayıt sayfadan silinir (action delete), şahsilikten çıkınca yeniden yazılır
create or replace function public.expenses_sheet_sync()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  cfg private.sheet_sync;
  e public.expenses;
  act text;
begin
  select * into cfg from private.sheet_sync where id = 1;
  if cfg is null or not cfg.enabled or coalesce(cfg.url, '') = '' then
    return null;
  end if;
  e := case when tg_op in ('INSERT', 'UPDATE') then new else old end;
  act := case when tg_op = 'DELETE' then 'delete' when e.personal then 'delete' else 'upsert' end;
  -- Şahsi kayıt eklenince sayfada zaten yok; yalnız ödendi işareti değişince boşuna istek atma
  if tg_op = 'INSERT' and e.personal then return null; end if;
  if tg_op = 'UPDATE' and old.personal and new.personal then return null; end if;

  perform net.http_post(
    url := cfg.url,
    body := jsonb_build_object(
      'secret', cfg.secret,
      'kind', 'expense',
      'action', act,
      'id', e.id,
      'date', e.date,
      'category', e.category,
      'method', e.method,
      'amount', e.amount,
      'currency', e.currency,
      'description', coalesce(e.description, ''),
      'old', case when tg_op = 'INSERT' then null else jsonb_build_object(
        'date', old.date, 'category', old.category, 'amount', old.amount) end
    ),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 10000
  );
  return null;
end;
$$;
revoke execute on function public.expenses_sheet_sync() from public, anon, authenticated;

-- Sheets karşılaştırma dökümünde şahsiler yok
create or replace function public.expense_sheet_export(p_token text) returns json
language plpgsql security definer set search_path = '' as $$
begin
  if p_token is null or p_token <> (select secret from private.sheet_sync where id = 1) then
    raise exception 'forbidden';
  end if;
  return (select json_agg(json_build_array(e.id, e.date, e.category, e.method, e.amount, coalesce(e.description,''),
      case when k.in_sheet then k.date end, case when k.in_sheet then k.sheet_category end, case when k.in_sheet then k.amount end)
    order by e.date, e.created_at)
    from public.expenses e left join private.expense_sheet_keys k on k.id = e.id
    where not e.personal);
end $$;
revoke execute on function public.expense_sheet_export(text) from public;
grant execute on function public.expense_sheet_export(text) to anon, authenticated;
