-- İade malzeme formu: sıralı no (İ.000001 …), iade alınan firma, neden, kalemler, fatura no'ları,
-- iade faturası dosyası ve teslim alan imzası (gizli 'receipts' kovası, returns/ altında).
-- Cari bakiyeden düşülecekse tahsilatlara "İade" satırı yazılır; o satırın receipt_no'su form no olur.
create table if not exists public.return_forms (
  no text primary key,
  seq integer not null unique,
  date date not null,
  customer_name text not null,
  delivered_by text,
  reason text,
  note text,
  items jsonb not null default '[]'::jsonb,
  vat_rate numeric not null default 20,
  total numeric not null default 0,
  currency text not null default 'TRY',
  sale_invoice_no text,
  return_invoice_no text,
  invoice_path text,
  invoice_name text,
  collection_id text,
  created_by text,
  created_at timestamptz not null default now(),
  signed_by text,
  signed_at timestamptz,
  signature_path text
);
alter table public.return_forms enable row level security;
create policy return_forms_read on public.return_forms for select to authenticated
  using ((select public.can('collections', 'view')));
create index if not exists return_forms_collection_idx on public.return_forms (collection_id);

-- Formu kaydeder ve no verir. p_collection: yeni "İade" tahsilat satırı (cari bakiyeden düşülecekse);
-- p_link_id: var olan İade satırına bağlamak için. Numara atlamasın diye kilitli.
create or replace function public.issue_return_form(p_form jsonb, p_collection jsonb default null, p_link_id text default null)
returns text language plpgsql security definer set search_path to '' as $$
declare v_no text; v_seq int; v_by text; v_cid text := p_link_id;
begin
  if not public.can('collections', 'edit') then raise exception 'yetki yok'; end if;
  if coalesce(trim(p_form->>'customer_name'), '') = '' then raise exception 'firma yok'; end if;
  if p_link_id is not null then
    select receipt_no into v_no from public.collections where id = p_link_id;
    if v_no is not null then return v_no; end if;
  end if;
  select full_name into v_by from public.profiles where id = auth.uid();
  lock table public.return_forms in exclusive mode;
  select coalesce(max(seq), 0) + 1 into v_seq from public.return_forms;
  v_no := 'İ.' || lpad(v_seq::text, 6, '0');
  if p_collection is not null then
    v_cid := p_collection->>'id';
    insert into public.collections (id, date, customer_name, amount, currency, method, description, created_by, created_at, updated_at, receipt_no, updated_by)
      values (v_cid, (p_collection->>'date')::date, p_collection->>'customer_name', (p_collection->>'amount')::numeric,
              coalesce(p_collection->>'currency', 'TRY'), 'İade', nullif(p_collection->>'description', ''),
              coalesce(p_collection->>'created_by', 'isparta'), now(), now(), v_no, v_by);
  elsif v_cid is not null then
    update public.collections set receipt_no = v_no where id = v_cid;
  end if;
  insert into public.return_forms (no, seq, date, customer_name, delivered_by, reason, note, items, vat_rate, total, currency,
      sale_invoice_no, return_invoice_no, invoice_path, invoice_name, collection_id, created_by, signed_by, signed_at, signature_path)
    values (v_no, v_seq, (p_form->>'date')::date, p_form->>'customer_name', nullif(p_form->>'delivered_by', ''),
      nullif(p_form->>'reason', ''), nullif(p_form->>'note', ''), coalesce(p_form->'items', '[]'::jsonb),
      coalesce((p_form->>'vat_rate')::numeric, 20), coalesce((p_form->>'total')::numeric, 0), coalesce(p_form->>'currency', 'TRY'),
      nullif(p_form->>'sale_invoice_no', ''), nullif(p_form->>'return_invoice_no', ''),
      nullif(p_form->>'invoice_path', ''), nullif(p_form->>'invoice_name', ''), v_cid, v_by,
      case when p_form->>'signature_path' is not null then v_by end,
      case when p_form->>'signature_path' is not null then now() end,
      nullif(p_form->>'signature_path', ''));
  return v_no;
end; $$;
revoke all on function public.issue_return_form(jsonb, jsonb, text) from public, anon;
grant execute on function public.issue_return_form(jsonb, jsonb, text) to authenticated;
