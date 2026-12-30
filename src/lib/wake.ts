/**
 * Uygulama öne gelince hızlı yenileme. Arka planda telefon canlı bağlantıyı dondurur; dönüşte kopuk bağlantı
 * kendiliğinden ancak yarım dakikada fark ediliyor, o arada gelen değişiklik ekrana düşmüyordu.
 */
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';

const GAP = 3000;                 // peş peşe isteklerin arası (atlanan istek kaybolmaz, süre dolunca çalışır)
const RETRY = [1500, 4000, 10_000]; // telefon uyanınca ağ birkaç saniye geç gelebilir
let shownAt = Date.now();
let hiddenAt = 0;
/** Uygulama en son ne zaman öne geldi / arka plana geçti */
export const lastShown = () => shownAt;
export const lastHidden = () => hiddenAt;

/** Öne gelince, internet dönünce ve arka plandayken bildirim düşünce (public/sw.js `push`; yalnız o zaman `url` = bildirimin adresi) çağrılır */
export function onWake(cb: (url?: string) => void): () => void {
  const vis = () => { if (document.visibilityState === 'visible') cb(); };
  // Ekran açıkken gelen bildirimi canlı bağlantı zaten getirir; yalnız arka planda ya da yeni öne gelmişken okunur
  const msg = (e: MessageEvent) => { if (e.data?.type === 'push' && (document.visibilityState !== 'visible' || Date.now() - shownAt < 10_000)) cb(String(e.data.url || '')); };
  const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
  document.addEventListener('visibilitychange', vis);
  window.addEventListener('online', vis);
  sw?.addEventListener('message', msg);
  sw?.startMessages();
  return () => {
    document.removeEventListener('visibilitychange', vis);
    window.removeEventListener('online', vis);
    sw?.removeEventListener('message', msg);
  };
}

/**
 * Aynı anda tek okuma. Arka planda donmuş yarım istek yenisini engellemez: sonucu `live()` ile atılır.
 * Okuma sürerken ya da hemen ardından istenirse bir kez daha çalışır.
 */
export function refresher(task: (live: () => boolean) => Promise<void>): { run: () => void; stop: () => void } {
  let gen = 0, busy = false, started = 0, ended = 0, again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = (ms: number, tries = 0) => { clearTimeout(timer); timer = setTimeout(() => { timer = undefined; go(tries); }, ms); };
  const go = async (tries: number) => {
    if (busy && started >= shownAt) { again = true; return; }
    const wait = ended + GAP - Date.now();
    if (!busy && wait > 0) { if (!timer) later(wait); return; }
    clearTimeout(timer); timer = undefined;
    const id = ++gen;
    busy = true; again = false; started = Date.now();
    let ok = true;
    try { await task(() => id === gen); } catch { ok = false; }
    if (id !== gen) return;
    busy = false;
    if (ok) { ended = Date.now(); if (again) later(GAP); } else if (tries < RETRY.length) later(RETRY[tries], tries + 1);
  };
  return { run: () => { go(0); }, stop: () => { gen++; busy = false; clearTimeout(timer); timer = undefined; } };
}

/** Kanal durumu: bağlantı kopup yeniden kurulunca (ilk bağlanışta değil) arada kaçanlar okunur */
export function onRejoin(cb?: () => void): (status: string) => void {
  let first = true;
  return s => { if (s !== 'SUBSCRIBED') return; if (first) first = false; else if (cb) setTimeout(cb, 1000); };
}

/**
 * Kanala oturum anahtarı hazır olunca katılır; dönen işlev kanalı kapatır.
 * Beklemeden katılınca bağlantı oturumsuz açılıyor, sunucu "invalid column for filter user_id" deyip
 * bakıldı işaretlerini canlı göndermiyordu. Oturum yenilenemezse (ağ yok) yenilenince katılır.
 */
export function joinLive(ch: RealtimeChannel, onStatus?: (status: string) => void): () => void {
  let off = false, joined = false;
  const join = async () => {
    const { data } = await supabase.auth.getSession();
    if (off || joined || !data.session) return;
    await supabase.realtime.setAuth();
    if (off || joined) return;
    joined = true;
    ch.subscribe(onStatus);
  };
  const go = () => { join().catch(() => undefined); };
  // Olay işlevinin içinden oturum sorulmaz (kütüphane kilitlenir), bu yüzden bir tur sonra
  const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { if (s && !joined) setTimeout(go, 0); });
  go();
  return () => { off = true; sub.subscription.unsubscribe(); supabase.removeChannel(ch); };
}

/** Ekranda duran bildirimler (ağ beklenmez): kırmızı işaret veri inmeden yanabilsin */
export async function shownNotifications(): Promise<(PushSeen & { close: () => void })[]> {
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    return ((await reg?.getNotifications()) || []).map(n => ({ url: String(n.data?.url || ''), title: n.title, body: n.body, tag: n.tag, at: Number(n.data?.at) || (n as Notification & { timestamp?: number }).timestamp || 0, close: () => n.close() }));
  } catch { return []; }
}

export interface PushSeen { url: string; at: number; title?: string; body?: string; tag?: string }
/** `since`ten sonra bu cihaza düşen bildirimler: ekranda duranlar + service worker'ın yazdıkları (kaydırılıp kapatılanlar da) */
export async function recentPushes(since: number): Promise<PushSeen[]> {
  let log: PushSeen[] = [];
  try { log = (await (await (await caches.open('enyap-share')).match('/pushes'))?.json()) || []; } catch { /* yoksa ekrandakiler */ }
  return [...await shownNotifications(), ...log].filter(x => x.at > since);
}

// Öne gelince canlı bağlantı yoklanır: 4 sn'de cevap yoksa kopuk sayılır ve yeniden kurulur
let beatOk = 0;
supabase.realtime.onHeartbeat(s => { if (s === 'ok') beatOk = Date.now(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') { hiddenAt = Date.now(); return; }
  shownAt = Date.now();
  const at = shownAt;
  if (!supabase.realtime.isConnected()) return; // kopuk olduğu biliniyorsa kütüphane kendisi bağlanır
  supabase.realtime.sendHeartbeat();
  // Cevapsız yoklama varken ikinci yoklama bağlantıyı yeniler
  setTimeout(() => { if (shownAt === at && document.visibilityState === 'visible' && beatOk < at && supabase.realtime.isConnected()) supabase.realtime.sendHeartbeat(); }, 4000);
});
