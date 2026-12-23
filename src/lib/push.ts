/** Telefona/bilgisayara bildirim (Web Push): teklif hatırlatmaları sunucudan gönderilir */
import { supabase } from './supabase';

const VAPID_PUBLIC = 'BEmS4BsSaaJHThsS_esF8NRHVZvEmgjWuH4geyvbdqkwHhHrcAl8FT7WpnBWfQsIAscz6tztRkc5bw2BtP3TUSM';

const toBytes = (b64: string) => {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(s, c => c.charCodeAt(0));
};

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** Bu cihazda bildirim açık mı */
export async function pushEnabled(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.ready;
  return !!(await reg.pushManager.getSubscription());
}

/** Bildirimi aç: izin ister, aboneliği oluşturup sunucuya kaydeder */
export async function enablePush(email?: string): Promise<void> {
  if (!pushSupported()) throw new Error('Bu tarayıcı bildirim desteklemiyor. Uygulamayı ana ekrana ekleyip oradan açın.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Bildirim izni verilmedi. Tarayıcı ayarlarından izin verin.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(VAPID_PUBLIC) as BufferSource });
  const j = sub.toJSON() as any;
  const { error } = await supabase.from('push_subscriptions').upsert({
    endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_email: email || null,
  });
  if (error) throw error;
  rememberOwner(j.endpoint, email);
}

const OWNER_KEY = 'push-owner';
const rememberOwner = (endpoint: string, email?: string) => {
  try { if (email) localStorage.setItem(OWNER_KEY, endpoint + '|' + email.toLowerCase()); else localStorage.removeItem(OWNER_KEY); } catch { /* yok */ }
};

/** Bu cihazın bildirim kaydını giriş yapan kişiye bağlar (başka hesapla açılmış kalmışsa düzeltir).
 *  Yalnız kayıt sahibi değiştiğinde tek istek atar. */
export async function syncPushOwner(email: string): Promise<void> {
  if (!email || !pushSupported() || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  const j = sub.toJSON() as any;
  let saved = '';
  try { saved = localStorage.getItem(OWNER_KEY) || ''; } catch { /* yok */ }
  if (saved === j.endpoint + '|' + email.toLowerCase()) return;
  const { error } = await supabase.from('push_subscriptions').upsert({
    endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_email: email,
  });
  if (!error) rememberOwner(j.endpoint, email);
}

/** Çıkışta: bu cihaz artık kimseye bildirim almasın (sonraki girişte yeni kişiye bağlanır) */
export async function releasePushOwner(): Promise<void> {
  try {
    if (!pushSupported()) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  } catch { /* çevrimdışı vb. */ }
  rememberOwner('', '');
}

/** Service worker sorar: gelen mesajın konuşması ekranda mı? Ekrandaysa bildirim sessiz kalır.
 *  Konuşma pencereleri `data-chat` ile işaretli (konu anahtarları; Sohbet kartında "genel:"). */
export function answerChatOpen(): void {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data?.type !== 'chat-open?') return;
    const thread = String(e.data.thread);
    e.ports[0]?.postMessage([...document.querySelectorAll<HTMLElement>('[data-chat]')]
      .some(el => el.getClientRects().length > 0 && el.dataset.chat!.split('|').some(k => k && thread.startsWith(k))));
  });
  navigator.serviceWorker.startMessages();
}

const PENDING = '/open-url';
/** Dokunulan bildirimin bekleyen adresi (public/sw.js yazar): bir kez okunur, 2 dakikadan eskisi açılmaz */
async function takePendingOpen(): Promise<string | null> {
  try {
    if (!(await caches.has('enyap-share'))) return null;
    const cache = await caches.open('enyap-share');
    const hit = await cache.match(PENDING);
    // İki okuma çakışırsa yalnız kaydı silebilen açar
    if (!hit || !(await cache.delete(PENDING))) return null;
    const { url, at } = await hit.json();
    return typeof url === 'string' && Date.now() - at < 120000 ? url : null;
  } catch { return null; }
}

/** Uygulama açıkken dokunulan bildirim: service worker adresi yollar, kayıt sayfa yenilenmeden açılır.
 *  Mesaj ulaşmadıysa uygulama öne gelince bekleyen adres açılır. `skip`: sayfa zaten bildirim adresiyle açıldı. */
export function listenNotificationOpen(open: (url: string) => void, skip: boolean): () => void {
  if (!('serviceWorker' in navigator) || !('caches' in window)) return () => undefined;
  let last = { url: '', at: 0 };
  // Aynı dokunuş hem mesajla hem bekleyen kayıttan gelebilir
  const run = (url: string) => {
    if (url === last.url && Date.now() - last.at < 5000) return;
    last = { url, at: Date.now() };
    open(url);
  };
  const onMessage = (e: MessageEvent) => {
    if (e.data?.type !== 'open-url') return;
    e.ports[0]?.postMessage(true);
    takePendingOpen();
    run(String(e.data.url));
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') takePendingOpen().then(url => { if (url) run(url); });
  };
  navigator.serviceWorker.addEventListener('message', onMessage);
  document.addEventListener('visibilitychange', onVisible);
  navigator.serviceWorker.startMessages();
  takePendingOpen().then(url => { if (url && !skip) run(url); });
  return () => {
    navigator.serviceWorker.removeEventListener('message', onMessage);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

/** Okunan konuşmanın bildirimi ekrandan kalkar */
export async function closeChatNotification(thread: string): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  (await reg?.getNotifications({ tag: `chat-${thread}` }))?.forEach(n => n.close());
}

/** Bu cihazda bildirimi kapat */
export async function disablePush(): Promise<void> {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  rememberOwner('', '');
  await sub.unsubscribe();
}
