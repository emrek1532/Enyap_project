-- Ara · Sor: "en ucuz X hangi listede" — fiyat listelerinde X'i net fiyatın (liste fiyatı × (1 − liste iskontosu)) TL karşılığına göre
-- ucuzdan pahalıya sıralar. Kurlar uygulamadan gelir (TCMB). Süzgeç search_supplier_items_v3 ile aynı.
create or replace function public.search_supplier_items_cheapest(q text, usd numeric default 40, eur numeric default 45, lim integer default 30)
 returns table(id bigint, list_id text, list_name text, discount numeric, code text, name text, price numeric, currency text, unit text, our_code text, our_name text, grp text, net_try numeric, total bigint)
 language plpgsql stable security definer set search_path to ''
as $function$
declare
  sp record := public.search_split(q);
  pats text[];
begin
  if not public.can('suppliers','view') then raise exception 'Yetkiniz yok'; end if;
  select coalesce(array_agg('%' || replace(replace(replace(t, '\', '\\'), '%', '\%'), '_', '\_') || '%' order by length(t) desc), '{}')
    into pats
    from regexp_split_to_table(sp.rest, '\s+') t where t <> '';
  if array_length(pats, 1) is null and coalesce(array_length(sp.rx, 1), 0) = 0 then return; end if;
  return query
    with hit as (
      select i.*, l.name ln, l.discount ld, m.name mn,
             i.price * (1 - coalesce(l.discount, 0) / 100)
               * case i.currency when 'USD' then usd when 'EUR' then eur else 1 end nt
      from public.supplier_items i
      join public.supplier_lists l on l.id = i.list_id
      left join public.materials m on m.code = i.our_code
      where i.price > 0
        and (array_length(pats, 1) is null
             or (i.search || ' ' || lower(translate(coalesce(i.grp, ''), 'İIıŞşĞğÜüÖöÇç', 'iiissgguuoocc')) || ' ' || coalesce(m.search, '')) like all (pats))
        and i.search ~ all (sp.rx)
    )
    select h.id, h.list_id, h.ln, h.ld, h.code, h.name, h.price, h.currency, h.unit, h.our_code, h.mn, h.grp, round(h.nt, 2), count(*) over ()
    from hit h
    order by h.nt, h.ln, h.id
    limit greatest(1, least(lim, 100));
end;
$function$;
revoke execute on function public.search_supplier_items_cheapest(text, numeric, numeric, integer) from public, anon;
grant execute on function public.search_supplier_items_cheapest(text, numeric, numeric, integer) to authenticated;
