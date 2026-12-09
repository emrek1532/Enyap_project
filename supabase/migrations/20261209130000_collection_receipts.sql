-- Dijital tahsilat makbuzu: sıralı no (D.000001 …), tahsil edenin imzası (gizli 'receipts' kovası).
-- Aynı firmadan aynı gün alınan parçalar (ör. nakit + 3 çek) tek makbuzda toplanır.
alter table public.collections add column if not exists receipt_no text;

create table if not exists public.collection_receipts (
  no text primary key,
  seq integer not null unique,
  collection_ids text[] not null,
  customer_name text not null,
  issued_by text,
  issued_at timestamptz not null default now(),
  signed_by text,
  signed_at timestamptz,
  signature_path text
);
alter table public.collection_receipts enable row level security;
create policy collection_receipts_read on public.collection_receipts for select to authenticated
  using ((select public.can('collections', 'view')));

-- Makbuz no verir (parçalardan birinde varsa onu döner). Numara atlamasın diye tek yerden, kilitli.
create or replace function public.issue_collection_receipt(p_ids text[]) returns text
language plpgsql security definer set search_path to '' as $$
declare v_no text; v_seq int; v_name text; v_by text;
begin
  if not public.can('collections', 'edit') then raise exception 'yetki yok'; end if;
  select receipt_no into v_no from public.collections where id = any(p_ids) and receipt_no is not null limit 1;
  if v_no is not null then
    update public.collections set receipt_no = v_no where id = any(p_ids) and receipt_no is null;
    return v_no;
  end if;
  select customer_name into v_name from public.collections where id = any(p_ids) limit 1;
  if v_name is null then raise exception 'tahsilat bulunamadı'; end if;
  lock table public.collection_receipts in exclusive mode;
  select coalesce(max(seq), 0) + 1 into v_seq from public.collection_receipts;
  v_no := 'D.' || lpad(v_seq::text, 6, '0');
  select full_name into v_by from public.profiles where id = auth.uid();
  insert into public.collection_receipts (no, seq, collection_ids, customer_name, issued_by)
    values (v_no, v_seq, p_ids, v_name, v_by);
  update public.collections set receipt_no = v_no where id = any(p_ids);
  return v_no;
end; $$;
revoke all on function public.issue_collection_receipt(text[]) from public, anon;
grant execute on function public.issue_collection_receipt(text[]) to authenticated;

-- İmza kaydı: resim kovaya yüklendikten sonra çağrılır
create or replace function public.sign_collection_receipt(p_no text, p_path text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not public.can('collections', 'edit') then raise exception 'yetki yok'; end if;
  update public.collection_receipts
    set signature_path = p_path, signed_at = now(),
        signed_by = (select full_name from public.profiles where id = auth.uid())
    where no = p_no;
end; $$;
revoke all on function public.sign_collection_receipt(text, text) from public, anon;
grant execute on function public.sign_collection_receipt(text, text) to authenticated;

insert into storage.buckets (id, name, public) values ('receipts', 'receipts', false) on conflict (id) do nothing;
create policy receipts_files_read on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and (select public.can('collections', 'view')));
create policy receipts_files_write on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and (select public.can('collections', 'edit')));

-- Yalnız makbuz no değişince Google Sheets'e boşuna istek gitmesin
create or replace function public.collections_sheet_sync()
 returns trigger language plpgsql security definer set search_path to '' as $function$
declare cfg private.sheet_sync; c public.collections;
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'receipt_no' - 'synced_at' - 'updated_at' - 'updated_by')
                        = (to_jsonb(old) - 'receipt_no' - 'synced_at' - 'updated_at' - 'updated_by') then
    return null;
  end if;
  select * into cfg from private.sheet_sync where id = 1;
  if cfg is null or not cfg.enabled or coalesce(cfg.url,'') = '' then return null; end if;
  c := case when tg_op = 'DELETE' then old else new end;
  perform net.http_post(url := cfg.url,
    body := jsonb_build_object(
      'secret', cfg.secret, 'kind', 'collection',
      'action', case when tg_op = 'DELETE' then 'delete' else 'upsert' end,
      'id', c.id, 'date', c.date, 'customer', c.customer_name, 'method', c.method,
      'bank', coalesce(c.bank_name,''), 'branch', coalesce(c.bank_branch,''),
      'checkNo', coalesce(c.check_no,''), 'amount', c.amount, 'currency', c.currency,
      'dueDate', c.due_date,
      'old', case when tg_op = 'INSERT' then null else jsonb_build_object(
        'date', old.date, 'customer', old.customer_name, 'amount', old.amount,
        'checkNo', coalesce(old.check_no,'')) end),
    headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 10000);
  return null;
end; $function$;
