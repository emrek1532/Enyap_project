-- Kayıt (canlıda uygulandı 09.12.2026): Mikro ad değişikliğinde büyük/küçük harf farkıyla
-- eşleşmeyen tahsilat/teklif kayıtları (ör. "NSC İklimlendirme" ↔ "Nsc İklimlendirme") cariye bağlandı;
-- kısaltma ile başlayan 5 cari adının ilk kelimesi büyük yazıldı (NSC, RNC, MRS, ERD, UHT).
-- Eski adlar: private.customer_rename_20261209b (id, old_name, new_name).
create table if not exists private.customer_rename_20261209b as
select id, name as old_name, upper(split_part(name,' ',1)) || substr(name, length(split_part(name,' ',1))+1) as new_name
from public.customers where split_part(name,' ',1) in ('Nsc','Rnc','Mrs','Erd','Uht') and mikro_code is not null;
revoke all on private.customer_rename_20261209b from public, anon, authenticated;
update public.customers c set name = b.new_name from private.customer_rename_20261209b b where c.id = b.id and c.name = b.old_name;

create temp table fm on commit drop as
select distinct lower(k) lk, f from (
  select m.old_name k, coalesce(b.new_name, m.new_name) f from private.customer_rename_20261209 m left join private.customer_rename_20261209b b on b.old_name = m.new_name
  union all select m.new_name, coalesce(b.new_name, m.new_name) from private.customer_rename_20261209 m left join private.customer_rename_20261209b b on b.old_name = m.new_name
  union all select b.old_name, b.new_name from private.customer_rename_20261209b b) z;
update public.collections t set customer_name = fm.f from fm where lower(t.customer_name) = fm.lk and t.customer_name <> fm.f;
update public.quotes t set customer_name = fm.f from fm where lower(t.customer_name) = fm.lk and t.customer_name <> fm.f;
update public.quote_requests t set customer_name = fm.f from fm where lower(t.customer_name) = fm.lk and t.customer_name <> fm.f;
update public.purchase_orders t set customer_name = fm.f from fm where lower(t.customer_name) = fm.lk and t.customer_name <> fm.f;
update public.orders t set customer_name = fm.f from fm where lower(t.customer_name) = fm.lk and t.customer_name <> fm.f;
update public.visits t set customer_name = fm.f from fm where lower(t.customer_name) = fm.lk and t.customer_name <> fm.f;
update public.quotes set customer_name = 'DK Solar Enerji' where customer_name = 'Dk Solar Enerji';
