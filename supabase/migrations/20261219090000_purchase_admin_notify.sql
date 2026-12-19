-- Satın Alma: yeni sipariş girildiğinde ve sipariş yola çıktığında (shipped_at ilk kez dolunca) yöneticilere bildirim.
-- İşlemi yapan yönetici kendine bildirim almaz. Dokununca sipariş açılır.
create or replace function private.purchase_orders_admin_notify() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  a record;
  title text;
  who text;
  n int;
begin
  if new.deleted_at is not null then return new; end if;
  if tg_op = 'INSERT' then
    select p.full_name into who from public.profiles p where p.id = coalesce(auth.uid(), new.created_by);
    title := '🛒 Yeni sipariş' || coalesce(' · ' || who, '');
  elsif new.shipped_at is not null and old.shipped_at is null then
    title := '🚚 Sipariş yola çıktı';
  else
    return new;
  end if;
  n := coalesce(jsonb_array_length(case when jsonb_typeof(new.items) = 'array' then new.items end), 0);
  for a in select id from public.profiles where is_admin and status = 'active' and id is distinct from auth.uid() loop
    perform private.push_to_user(a.id, title,
      new.supplier_name || coalesce(' → ' || new.customer_name, '') || case when n > 0 then ' · ' || n || ' kalem' else '' end,
      '/?open-purchase=' || new.id, 'po-admin-' || new.id);
  end loop;
  return new;
exception when others then
  return new;
end $$;
create or replace trigger purchase_orders_admin_notify after insert or update on public.purchase_orders
  for each row execute function private.purchase_orders_admin_notify();
