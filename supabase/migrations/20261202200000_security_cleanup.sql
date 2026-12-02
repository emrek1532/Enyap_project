-- Güvenlik temizliği (sistem taraması, 2 Aralık 2026)

-- 1) Korumasız kalan iki eski yedek tablo: RLS aç (politika yok = API'den kimse erişemez)
alter table public.faf_fiyat_kontrol_20261113 enable row level security;
alter table public.supplier_items_backup_faf_disli_20261113 enable row level security;

-- 2) Bildirim gönderen fonksiyonu yalnız zamanlanmış görev (postgres) çalıştırsın
revoke execute on function public.send_request_reminders() from public, anon, authenticated;

-- 3) Giriş yapmamış (anon) kullanıcının çağırmasına gerek olmayan fonksiyonlar
revoke execute on function public.can_remove() from public, anon;
revoke execute on function public.note_assignees() from public, anon;
revoke execute on function public.quote_max_seq(integer) from public, anon;
revoke execute on function public.request_assignees() from public, anon;
revoke execute on function public.sees_all() from public, anon;
revoke execute on function public.stamp_updated_by() from public, anon, authenticated;
grant execute on function public.can_remove(), public.note_assignees(), public.quote_max_seq(integer),
  public.request_assignees(), public.sees_all() to authenticated;

-- 4) Talep hatırlatması: "Otomatik hazırla" kaldırıldı, metni güncelle
create or replace function public.send_request_reminders()
 returns integer language plpgsql security definer set search_path to ''
as $function$
declare
  r record;
  n int := 0;
  h int := extract(hour from (now() at time zone 'Europe/Istanbul'))::int;
begin
  if h < 8 or h >= 20 then return 0; end if;
  for r in
    select * from public.quote_requests
    where status = 'yeni' and reminded_at is null and created_at < now() - interval '4 hours'
    limit 20
  loop
    perform private.push_to_user(r.created_by, 'Talep bekliyor',
      r.customer_name || ' talebi 4 saattir hazırlanmadı. Dokunun, teklifi girin.',
      '/?open-request=' || r.id, 'req-wait-' || r.id);
    update public.quote_requests set reminded_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $function$;
revoke execute on function public.send_request_reminders() from public, anon, authenticated;

-- 5) Eksik dizinler (talep atama / oluşturan sorguları)
create index if not exists quote_requests_assigned_to_idx on public.quote_requests (assigned_to);
create index if not exists quote_requests_created_by_idx on public.quote_requests (created_by);
