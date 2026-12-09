-- Tedarikçi adları Mikro cari ünvanlarıyla düzeltildi; cari kodu saklanır.
alter table public.po_suppliers add column if not exists mikro_code text;

-- Yedek (eski adlar)
create table if not exists private.po_names_backup_20261209 as
  select 'po_suppliers'::text as tbl, id, name as old_name from public.po_suppliers
  union all
  select 'purchase_orders', id, supplier_name from public.purchase_orders;

with m(old, new_name, code) as (values
  ('Ayvaz', 'HACI AYVAZ ENDÜSTRİYEL MAMULLER SAN.VE TİC.A.Ş.', '340002'),
  ('Birtek Otomasyon', 'BİRTEK OTOMASYON BOBİNAJ İMALAT SAN.VE TİC.LTD ŞTİ', '15013'),
  ('norm', 'NORM HİDROFOR POMPA SAN.TİC.LTD.ŞTİ.', '340146'),
  ('ocaklar', 'OCAKLAR YANGIN MALZ.PAZ.TİC.LTD.ŞTİ', '340662'),
  ('Asya ısı', 'ASYA ISI END.VE YAPI MALZ. SAN. VE TİC.LTD.ŞTİ', '340003'),
  ('Asya Isı Endüstri', 'ASYA ISI END.VE YAPI MALZ. SAN. VE TİC.LTD.ŞTİ', '340003'),
  ('teknopomp', 'TEKNOPOMP TEKN.POMPA.VE HİDROF.SİST.TİC.VE SAN.LTD ŞTİ', '340211')
), u1 as (
  update public.po_suppliers s set name = m.new_name, mikro_code = m.code, updated_at = now()
  from m where btrim(s.name) = m.old returning s.id
)
update public.purchase_orders o set supplier_name = m.new_name
from m where btrim(o.supplier_name) = m.old;
