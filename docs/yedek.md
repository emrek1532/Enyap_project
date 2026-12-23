# Haftalık otomatik yedek

- Ne zaman: her pazar 03:17 (İstanbul), cron `weekly-backup` → `run_weekly_backup()` → Edge Function `weekly-backup`.
- Nerede: Supabase → Storage → gizli kova `backups`, klasör `YYYY-AA-GG_SSDD`, tablo başına bir `.json.gz` (`{table, count, rows}`). Yaklaşık 3 MB. Son 8 yedek durur; eskisi yalnız yenisi eksiksizse silinir.
- Ne girer: bütün `public` tablolar (yeni tablo kendiliğinden girer). Girmeyenler `backup_tables()` içinde: gizli anahtarlar (`push_config`, `push_subscriptions`, `upload_tokens`) ve günlük/yeniden üretilebilenler (`ai_usage`, `notification_log`, `pricelist_jobs`, `supplier_raw_pages`, `supplier_brand_cache`).
- Girmeyen diğerleri: dosyalar (talep ekleri, makbuz imzaları), giriş şifreleri (`auth`), `private` şeması.
- Silinen sohbet mesajları yedekte tutulmaz: silince (ve her yedekte) fonksiyon `{"scrub":true}` ile eski yedeklerdeki `job_messages` dosyasından o satırları çıkarır; geri yüklenemez.
- Denetim: cron `weekly-backup-check` pazar 09:12; tam yedek yoksa yöneticilere bildirim. Kayıt: `private.backup_log`.
- Elle yedek (büyük bir değişiklikten önce): `select public.run_weekly_backup();`, 20-30 sn sonra `select at, folder, ok from private.backup_log order by id desc limit 1;`
- Dosya sağlam mı: fonksiyona `{"verify":"<klasör>","table":"<tablo>"}` gövdesi (anahtar `private.backup_config`) satırları sayar.
- Sınır: yedek aynı Supabase projesindedir. Yanlış silme/bozmaya karşı korur; projenin tümü kaybolursa korumaz. Bunun için klasör ara sıra panelden bilgisayara indirilmeli.

## Geri yükleme
Önce elle yeni yedek al. Panelden ilgili `.json.gz` indirilir, içindeki `rows` geçici tabloya konur. Yalnız eksik kayıtlar eklenir, var olanlara dokunulmaz:

```sql
begin;
-- Tetikleyiciler (bildirim, Sheets) çalışmasın
set local session_replication_role = replica;
insert into public.quotes
select r.* from json_populate_recordset(null::public.quotes, '<rows>'::json) r
on conflict (id) do nothing;
commit;
```

Cihazların geri gelen kaydı görmesi için `synced_at` olan tablolarda geri yüklenen satırların `synced_at` değeri `now()` yapılır.
