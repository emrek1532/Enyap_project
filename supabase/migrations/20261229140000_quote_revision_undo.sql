-- Yanlış yapılan revizeyi geri alma / silme (v1.72.0).
-- quote_revisions.rev = k satırı, teklifin R(k-1) hâlidir (k=1: ilk hâl). quotes.rev = etkin satır sayısı.
-- Hiçbir şey yok edilmez: kaldırılan sürüm removed_at ile gizlenir, istenirse SQL'den bulunur.
alter table public.quote_revisions
  add column if not exists extra jsonb,
  add column if not exists removed_at timestamptz,
  add column if not exists removed_by uuid;

alter policy quote_revisions_select on public.quote_revisions
  using (removed_at is null and exists (select 1 from public.quotes q where q.id = quote_revisions.quote_id));

-- Kalemlerle birlikte geri gelmesi gereken diğer alanlar
create or replace function private.quote_revision_extra(q public.quotes)
returns jsonb language sql immutable set search_path to '' as $$
  select jsonb_build_object('amount_usd', q.amount_usd, 'amount_eur', q.amount_eur, 'amount_try', q.amount_try, 'total_usd', q.total_usd,
    'payment_term', q.payment_term, 'discount_note', q.discount_note, 'created_at', q.created_at)
$$;

create or replace function private.quote_revision_snapshot()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if current_setting('enyap.rev_undo', true) = '1' then return null; end if;
  if (private.quote_items_key(old.items) is distinct from private.quote_items_key(new.items)
      or old.total_amount is distinct from new.total_amount)
     and (coalesce(jsonb_array_length(case when jsonb_typeof(old.items) = 'array' then old.items end), 0) > 0 or coalesce(old.total_amount, 0) <> 0) then
    insert into public.quote_revisions(quote_id, rev, items, total_amount, currency, valid_until, notes, quote_updated_at, extra)
    values (old.id, coalesce((select max(r.rev) from public.quote_revisions r where r.quote_id = old.id and r.removed_at is null), 0) + 1,
            coalesce(old.items, '[]'::jsonb), old.total_amount, old.currency, old.valid_until, old.notes, old.updated_at, private.quote_revision_extra(old));
  end if;
  return null;
end $function$;

create or replace function private.quote_rev_bump()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if current_setting('enyap.rev_undo', true) = '1' then return new; end if;
  if (private.quote_items_key(old.items) is distinct from private.quote_items_key(new.items)
      or old.total_amount is distinct from new.total_amount)
     and (coalesce(jsonb_array_length(case when jsonb_typeof(old.items) = 'array' then old.items end), 0) > 0 or coalesce(old.total_amount, 0) <> 0) then
    new.rev := coalesce(old.rev, 0) + 1;
  else
    new.rev := coalesce(old.rev, 0);
  end if;
  return new;
end $function$;

create or replace function private.quote_revised_stamp()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if tg_op = 'INSERT' then
    -- Revize ayrı kayıt olarak girildiyse ("70407-R1")
    if auth.uid() is not null and not coalesce(new.imported, false) and new.quote_number ~* '[-/ ]\s*R\d+$' then
      new.revised_at := now(); new.revised_by := auth.uid();
    else
      new.revised_at := null; new.revised_by := null;
    end if;
  elsif current_setting('enyap.rev_undo', true) = '1' then
    null; -- geri alma: işareti sunucu işlevi yazıyor
  elsif auth.uid() is not null and coalesce(new.rev, 0) > coalesce(old.rev, 0) then
    new.revised_at := now(); new.revised_by := auth.uid();
  else
    new.revised_at := old.revised_at; new.revised_by := old.revised_by;
  end if;
  return new;
end $function$;

-- p_rev = quote_revisions.rev. p_back: o hâle dön (sonraki revizeler kalkar); değilse yalnız o ara revize kalkar.
create or replace function private.quote_revision_apply(p_id text, p_rev int, p_now int, p_back boolean)
returns public.quotes language plpgsql security definer set search_path to '' as $function$
declare
  q public.quotes;
  r public.quote_revisions;
  s jsonb;
  a jsonb;
begin
  select * into q from public.quotes where id = p_id for update;
  if not found then raise exception 'Teklif bulunamadı'; end if;
  if coalesce(q.rev, 0) <> p_now then raise exception 'Teklif bu arada değişmiş; pencereyi kapatıp yeniden açın'; end if;
  select * into r from public.quote_revisions where quote_id = p_id and rev = p_rev and removed_at is null;
  if not found then raise exception 'Bu revize bulunamadı'; end if;
  perform set_config('enyap.rev_undo', '1', true);
  perform set_config('enyap.review_clear', '1', true); -- kontrol işareti olduğu gibi kalsın

  if p_back then
    s := r.extra;
    if s is null then
      -- Eski kayıtlarda döviz kırılımı saklanmıyordu: kalemlerden (KDV dahil) toplanır
      select coalesce(jsonb_object_agg(c, t), '{}'::jsonb) into a from (
        select coalesce(nullif(i ->> 'currency', ''), r.currency, 'TRY') c, round(sum(coalesce((i ->> 'totalPrice')::numeric, 0)), 2) t
        from jsonb_array_elements(r.items) i group by 1) z;
      -- Kuruş yuvarlaması: kayıtlı toplam esastır
      if abs(coalesce((a ->> coalesce(r.currency, 'TRY'))::numeric, 0) - r.total_amount) <= 1 or a = '{}'::jsonb then
        a := a || jsonb_build_object(coalesce(r.currency, 'TRY'), r.total_amount);
      end if;
      s := private.quote_revision_extra(q) || jsonb_build_object('amount_usd', coalesce((a ->> 'USD')::numeric, 0),
        'amount_eur', coalesce((a ->> 'EUR')::numeric, 0), 'amount_try', coalesce((a ->> 'TRY')::numeric, 0), 'total_usd', 0);
    end if;
    -- Bırakılan hâl de gizli olarak saklanır
    insert into public.quote_revisions(quote_id, rev, items, total_amount, currency, valid_until, notes, quote_updated_at, extra, removed_at, removed_by)
    values (q.id, coalesce(q.rev, 0) + 1, coalesce(q.items, '[]'::jsonb), q.total_amount, q.currency, q.valid_until, q.notes, q.updated_at,
            private.quote_revision_extra(q), now(), auth.uid());
    update public.quote_revisions set removed_at = now(), removed_by = auth.uid()
      where quote_id = p_id and rev >= p_rev and removed_at is null;
    update public.quotes set items = r.items, total_amount = r.total_amount, currency = coalesce(r.currency, currency), valid_until = r.valid_until,
        amount_usd = (s ->> 'amount_usd')::numeric, amount_eur = (s ->> 'amount_eur')::numeric, amount_try = (s ->> 'amount_try')::numeric,
        total_usd = (s ->> 'total_usd')::numeric, payment_term = s ->> 'payment_term', discount_note = s ->> 'discount_note',
        created_at = coalesce((s ->> 'created_at')::timestamptz, created_at),
        rev = p_rev - 1, revised_at = null, revised_by = null, updated_at = now()
      where id = p_id returning * into q;
  else
    if p_rev < 2 then raise exception 'Teklifin ilk hâli silinemez'; end if;
    update public.quote_revisions set removed_at = now(), removed_by = auth.uid() where id = r.id;
    update public.quote_revisions set rev = rev - 1 where quote_id = p_id and rev > p_rev and removed_at is null;
    update public.quotes set rev = q.rev - 1, updated_at = now() where id = p_id returning * into q;
  end if;
  perform set_config('enyap.rev_undo', '', true);
  perform set_config('enyap.review_clear', '', true);
  return q;
end $function$;
revoke all on function private.quote_revision_apply(text, int, int, boolean) from public, anon, authenticated;

create or replace function public.quote_revision_undo(p_id text, p_rev int, p_now int, p_back boolean)
returns public.quotes language plpgsql security definer set search_path to '' as $function$
declare
  q public.quotes;
  who text;
  a record;
begin
  if not public.can('quotes', 'edit') or not exists (select 1 from public.quotes x where x.id = p_id
      and (public.sees_all() or x.owner_id = auth.uid() or auth.uid() = any(coalesce(x.shared_with, '{}')))) then
    raise exception 'Bu teklifi düzenleme yetkiniz yok';
  end if;
  q := private.quote_revision_apply(p_id, p_rev, p_now, p_back);
  -- Tutar değişti: yönetici haberdar olsun
  if p_back and not public.is_admin() then
    begin
      select coalesce(nullif(full_name, ''), email) into who from public.profiles where id = auth.uid();
      for a in select id from public.profiles where is_admin and status = 'active' and id is distinct from auth.uid() loop
        perform private.push_to_user(a.id, '✏️ Revize geri alındı' || coalesce(' · ' || who, ''),
          q.customer_name || ' teklifi' || coalesce(' (' || nullif(q.quote_number, '-') || ')', '') || ' önceki hâline döndürüldü.',
          '/?open-quote=' || p_id, 'revize-geri-' || p_id || '-' || extract(epoch from now())::bigint);
      end loop;
    exception when others then null;
    end;
  end if;
  return q;
end $function$;
revoke all on function public.quote_revision_undo(text, int, int, boolean) from public, anon;
grant execute on function public.quote_revision_undo(text, int, int, boolean) to authenticated;
