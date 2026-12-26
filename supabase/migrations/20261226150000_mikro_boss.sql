-- Mikro eksik teklif kontrolü: "Patron verdi" işaretleri. Firma (hep patronun) ya da tek teklif; eksik sayılmaz.
-- Geri alınınca satır kalır, active = false olur.
create table if not exists public.mikro_boss (
  kind text not null check (kind in ('firm', 'quote')),
  -- firm: customers.id, quote: teklif no
  key text not null,
  name text not null default '',
  -- Mikro ünvanı (müşteri numarası yazılmamış eski kayıtlı listeler için)
  title text not null default '',
  active boolean not null default true,
  by uuid not null,
  at timestamptz not null default now(),
  primary key (kind, key)
);
alter table public.mikro_boss enable row level security;
revoke all on public.mikro_boss from anon, authenticated;
grant select on public.mikro_boss to authenticated;
create policy mikro_boss_read on public.mikro_boss for select to authenticated using ((select public.can_mikro_check()));

create or replace function public.set_mikro_boss(p_kind text, p_key text, p_name text, p_title text, p_on boolean) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not public.can_mikro_check() then raise exception 'Yetki yok'; end if;
  if coalesce(p_key, '') = '' or length(p_key) > 100 then raise exception 'Kayıt geçersiz'; end if;
  insert into public.mikro_boss (kind, key, name, title, active, by, at)
  values (p_kind, p_key, left(coalesce(p_name, ''), 300), left(coalesce(p_title, ''), 300), p_on, auth.uid(), now())
  on conflict (kind, key) do update set name = excluded.name, title = excluded.title, active = excluded.active, by = excluded.by, at = excluded.at;
end $$;
revoke all on function public.set_mikro_boss(text, text, text, text, boolean) from public, anon;
grant execute on function public.set_mikro_boss(text, text, text, text, boolean) to authenticated;

-- İşaretliler eksik sayılmaz; firma işareti sorumlusu Emre/Sıla olan teklifi kapsamaz (istemcide compareMikroQuotes ile aynı kural)
create or replace function private.mikro_check_state(p_id bigint)
returns table (missing int, missing_text text, not_approved int, not_processed int, unsure int, total int)
language sql stable security definer set search_path to '' as $$
  with c as (select * from public.mikro_checks where id = p_id),
  r as (select e->>'no' as no, e->>'title' as title, (e->>'closed')::boolean as closed, e->>'k' as k,
               e->>'c' as cust, coalesce(e->>'by', '') ~ '^(EMRE|SILA)' as own
          from c cross join lateral jsonb_array_elements(c.rows) e),
  q as (select regexp_replace(trim(quote_number), '\s*[-/ ]\s*R\d+$', '', 'i') as no,
               bool_or(status = 'onaylandi') as won,
               bool_or(status = 'onaylandi' and (processed_at is not null or approved_at is null)) as done
          from public.quotes group by 1),
  x as (select r.*, q.no is not null as found, coalesce(q.won, false) as won, coalesce(q.done, false) as done,
                    exists (select 1 from public.mikro_boss b where b.active and (
                      (b.kind = 'quote' and b.key = r.no) or
                      (b.kind = 'firm' and not r.own and r.k = 's' and (b.key = r.cust or (b.title <> '' and b.title = r.title))))) as boss
          from r left join q on q.no = r.no)
  select (count(*) filter (where k = 's' and not found and not boss))::int,
         (select string_agg(t.no || ' ' || array_to_string((string_to_array(t.title, ' '))[1:2], ' '), ', ' order by t.no desc)
            from (select x2.no, x2.title from x x2 where x2.k = 's' and not x2.found and not x2.boss order by x2.no desc limit 3) t),
         (count(*) filter (where k = 's' and found and closed and not won))::int,
         (count(*) filter (where k = 's' and found and closed and won and not done))::int,
         (count(*) filter (where k = 'u' and not found and not boss))::int,
         count(*)::int
  from x
$$;
