-- Makbuz silme: kayıt yok edilmez, "silindi" (iptal) işaretlenir; numara tekrar kullanılmaz (sıra boşluksuz izlenir).
-- Tahsilatlar makbuzsuz kalır, istenirse yeniden makbuz verilir (yeni numarayla).
alter table public.collection_receipts add column if not exists cancelled_at timestamptz;
alter table public.collection_receipts add column if not exists cancelled_by text;

create or replace function public.cancel_collection_receipt(p_no text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not (public.can('collections', 'edit') and public.can_remove()) then raise exception 'yetki yok'; end if;
  update public.collection_receipts
    set cancelled_at = now(), cancelled_by = (select full_name from public.profiles where id = auth.uid())
    where no = p_no and cancelled_at is null;
  update public.collections set receipt_no = null where receipt_no = p_no;
end; $$;
revoke all on function public.cancel_collection_receipt(text) from public, anon;
grant execute on function public.cancel_collection_receipt(text) to authenticated;
