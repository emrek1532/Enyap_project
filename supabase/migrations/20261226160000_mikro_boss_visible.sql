-- "Patron verdi" işaretini kimin koyduğu saklanır; cumartesi sonucunda işaretli teklif sayısı ve kişi yazılır
alter table public.mikro_boss add column if not exists by_name text not null default '';

create or replace function public.set_mikro_boss(p_kind text, p_key text, p_name text, p_title text, p_on boolean) returns void
language plpgsql security definer set search_path to '' as $$
declare who text;
begin
  if not public.can_mikro_check() then raise exception 'Yetki yok'; end if;
  if coalesce(p_key, '') = '' or length(p_key) > 100 then raise exception 'Kayıt geçersiz'; end if;
  select split_part(coalesce(nullif(full_name, ''), email), ' ', 1) into who from public.profiles where id = auth.uid();
  insert into public.mikro_boss (kind, key, name, title, active, by, by_name, at)
  values (p_kind, p_key, left(coalesce(p_name, ''), 300), left(coalesce(p_title, ''), 300), p_on, auth.uid(), coalesce(who, ''), now())
  on conflict (kind, key) do update set name = excluded.name, title = excluded.title, active = excluded.active,
    by = excluded.by, by_name = excluded.by_name, at = excluded.at;
end $$;
revoke all on function public.set_mikro_boss(text, text, text, text, boolean) from public, anon;
grant execute on function public.set_mikro_boss(text, text, text, text, boolean) to authenticated;

-- "5 teklif patrona işaretli (Sıla)"; işaret yoksa null. Eşleşme kuralı private.mikro_check_state ile aynı.
create or replace function private.mikro_boss_text(p_id bigint) returns text
language sql stable security definer set search_path to '' as $$
  with r as (select e->>'no' as no, e->>'title' as title, e->>'k' as k, e->>'c' as cust, coalesce(e->>'by', '') ~ '^(EMRE|SILA)' as own
               from public.mikro_checks c cross join lateral jsonb_array_elements(c.rows) e where c.id = p_id),
  q as (select distinct regexp_replace(trim(quote_number), '\s*[-/ ]\s*R\d+$', '', 'i') as no from public.quotes),
  x as (select r.no, m.by_name from r
          cross join lateral (select b.by_name from public.mikro_boss b where b.active and (
              (b.kind = 'quote' and b.key = r.no) or
              (b.kind = 'firm' and not r.own and r.k = 's' and (b.key = r.cust or (b.title <> '' and b.title = r.title))))
            order by b.kind desc limit 1) m
         where r.k in ('s', 'u') and not exists (select 1 from q where q.no = r.no))
  select case when count(*) > 0 then count(*) || ' teklif patrona işaretli (' || string_agg(distinct by_name, ', ') || ')' end from x
$$;
revoke all on function private.mikro_boss_text(bigint) from public, anon, authenticated;

do $do$
declare
  d text := pg_get_functiondef('public.send_mikro_check_report()'::regprocedure);
  a constant text := '    msg := msg || '' ('' || s.total || '' teklif''';
begin
  if position('mikro_boss_text' in d) > 0 then return; end if;
  if position(a in d) = 0 then raise exception 'send_mikro_check_report beklenen hâlde değil'; end if;
  execute replace(d, a, '    msg := msg || coalesce('' · '' || private.mikro_boss_text(c.id), '''');' || chr(10) || a);
end $do$;
