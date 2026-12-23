-- Silinen sohbet mesajının içi boşaltılmış bildirimi hiçbir ekranda görünmez (bildirim kutusu, Yönetim > Bildirimler).
create policy notification_log_hide_erased on public.notification_log as restrictive for select to public
  using (title is distinct from 'Mesaj silindi' and not (coalesce(tag, '') like 'chat-%' and coalesce(body, '') = 'Mesaj silindi'));
