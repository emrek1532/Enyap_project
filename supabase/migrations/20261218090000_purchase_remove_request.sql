-- Satın Alma: siparişi yalnız yönetici siler. Diğerleri neden yazıp silme isteği gönderir; yöneticiye bildirim gider,
-- yönetici onaylarsa silinir (yumuşak silme, deleted_at), reddederse istek kalkar.
alter table public.purchase_orders add column if not exists remove_request jsonb; -- {by, byName, at, reason}

create or replace function private.purchase_orders_guard() returns trigger
language plpgsql set search_path to '' as $$
begin
  if new.deleted_at is not null and old.deleted_at is null and auth.uid() is not null and not public.is_admin() then
    raise exception 'Siparişi yalnız yönetici silebilir; silme isteği gönderin.';
  end if;
  return new;
end $$;
create or replace trigger purchase_orders_guard before update on public.purchase_orders
  for each row execute function private.purchase_orders_guard();

-- Silme isteği gelince yöneticilere bildirim
create or replace function private.purchase_orders_remove_notify() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  a record;
begin
  if new.remove_request is not null and old.remove_request is null and new.deleted_at is null then
    for a in select id from public.profiles where is_admin and status = 'active' and id is distinct from auth.uid() loop
      perform private.push_to_user(a.id, '🗑️ Sipariş silme isteği' || coalesce(' · ' || (new.remove_request ->> 'byName'), ''),
        new.supplier_name || coalesce(' → ' || new.customer_name, '') || coalesce(' · neden: ' || (new.remove_request ->> 'reason'), ''),
        '/?open-purchase=' || new.id, 'po-remove-' || new.id);
    end loop;
  end if;
  return new;
exception when others then
  return new;
end $$;
create or replace trigger purchase_orders_remove_notify after update on public.purchase_orders
  for each row execute function private.purchase_orders_remove_notify();
