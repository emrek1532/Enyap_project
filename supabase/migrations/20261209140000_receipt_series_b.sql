-- Dijital makbuz serisi B (kâğıt koçan A serisinde): B.000001, B.000002 …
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
  v_no := 'B.' || lpad(v_seq::text, 6, '0');
  select full_name into v_by from public.profiles where id = auth.uid();
  insert into public.collection_receipts (no, seq, collection_ids, customer_name, issued_by)
    values (v_no, v_seq, p_ids, v_name, v_by);
  update public.collections set receipt_no = v_no where id = any(p_ids);
  return v_no;
end; $$;
