import { AppData, Quote } from '../types';
import type { PendingOp } from './db';
import type { QuoteRequest } from './requests';

/** Bellekte tutulan sayfa listeleri (lib/kept.ts) */
export const keptMemory = new Map<string, unknown>();
const clearKept = () => keptMemory.clear();

const LOCAL_STORAGE_KEY = 'enyap_isi_portal_db_v1';
const OUTBOX_KEY = 'enyap_isi_outbox_v1';

const fixArchived = (data: AppData): AppData => {
  // Arşiv durumu kaldırıldı; eski önbellekte kalanlar Beklemede sayılır
  data.quotes = (data.quotes || []).map((q: Quote) =>
    (q.status as string) === 'arsiv' ? { ...q, status: 'gonderildi' } : q);
  return data;
};

/**
 * Son bilinen veriler cihazda IndexedDB'de tutulur (internet yokken de açılsın, her açılışta tam indirme olmasın).
 * localStorage'ın ~5 MB sınırı (Safari/iPad) 1600+ teklife yetmiyordu: kayıt sessizce başarısız olup her açılışta
 * tüm veri yeniden iniyordu. Eski localStorage kaydı varsa bir kez IndexedDB'ye taşınır.
 */
const IDB_NAME = 'enyap';
const IDB_STORE = 'kv';
const IDB_KEY = 'data';

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
let dbp: Promise<IDBDatabase> | null = null;
const db = () => (dbp ||= idb().catch(e => { dbp = null; throw e; }));

async function idbGet<T>(key: string): Promise<T | undefined> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const r = d.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
    r.onsuccess = () => resolve(r.result as T | undefined);
    r.onerror = () => reject(r.error);
  });
}
async function idbPut(key: string, value: unknown): Promise<void> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(IDB_STORE, 'readwrite');
    if (value === undefined) tx.objectStore(IDB_STORE).delete(key); else tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Eski sürümün localStorage önbelleği (sığdıysa); varsa hemen gösterilir */
export function loadLocalData(): AppData | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) return fixArchived(JSON.parse(raw));
  } catch (err) {
    console.error('Failed to load local data:', err);
  }
  return null;
}

/** Cihazdaki veriyi IndexedDB'den okur (açılışta bir kez); yoksa eski localStorage kaydını taşır */
export async function loadLocalDataAsync(): Promise<AppData | null> {
  try {
    const d = await idbGet<AppData>(IDB_KEY);
    if (d) {
      try { localStorage.removeItem(LOCAL_STORAGE_KEY); } catch { /* yok */ }
      return fixArchived(d);
    }
  } catch (err) {
    console.error('IndexedDB okunamadı:', err);
  }
  const legacy = loadLocalData();
  if (legacy) saveLocalData(legacy);
  return legacy;
}

/** Açılışta hemen başlar: React çizilirken cihazdaki veri okunmaya başlanmış olur */
export const localDataReady: Promise<AppData | null> =
  typeof indexedDB !== 'undefined' ? loadLocalDataAsync() : Promise.resolve(loadLocalData());

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let pending: AppData | null = null;
const flush = () => {
  const d = pending;
  pending = null;
  if (!d) return;
  idbPut(IDB_KEY, d).then(
    () => { try { localStorage.removeItem(LOCAL_STORAGE_KEY); } catch { /* yok */ } },
    err => {
      console.error('IndexedDB yazılamadı:', err);
      try { localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(d)); } catch { /* sığmadı */ }
    });
};

/** Veriyi cihaza yazar; arka arkaya değişiklikler 400 ms içinde tek yazmada birleşir */
export function saveLocalData(data: AppData): void {
  pending = data;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 400);
}

if (typeof window !== 'undefined') {
  // Uygulama arka plana geçerken bekleyen yazmayı hemen yap
  const now = () => { clearTimeout(saveTimer); flush(); flushLists(); };
  window.addEventListener('pagehide', now);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') now(); });
}

/**
 * Son bilinen talepler: yalnız bildirimle açılışta, güncel hâli sunucudan gelene kadar göstermek için.
 * IndexedDB'de değil: oradaki büyük veri okunurken bekliyordu. En yeni 80 talep, en çok ~300 KB.
 * Liste ve sayılar buradan doldurulmaz (eski kalmasın). Kişiye bağlıdır, çıkışta silinir.
 */
const REQ_KEY = 'enyap-known-requests';
let reqTimer: ReturnType<typeof setTimeout> | undefined;
export function saveLocalRequests(uid: string, list: QuoteRequest[]): void {
  clearTimeout(reqTimer);
  reqTimer = setTimeout(() => {
    try {
      let rows = [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 80);
      let text = JSON.stringify({ uid, list: rows });
      while (text.length > 300_000 && rows.length > 1) {
        rows = rows.slice(0, rows.length >> 1);
        text = JSON.stringify({ uid, list: rows });
      }
      if (text.length <= 300_000) localStorage.setItem(REQ_KEY, text); else localStorage.removeItem(REQ_KEY);
    } catch { /* sığmadı: talep sunucudan gelir */ }
  }, 1500);
}
export function loadLocalRequest(uid: string, id: string): QuoteRequest | null {
  try {
    const c: { uid: string; list: QuoteRequest[] } | null = JSON.parse(localStorage.getItem(REQ_KEY) || 'null');
    return (c?.uid === uid && c.list.find(r => r.id === id)) || null;
  } catch { return null; }
}

/**
 * Sayfa listelerinin son hâli (Talepler, Satın Alma, sohbet, makbuzlar…): açılışta sunucu beklenmeden gösterilir,
 * liste inince yerine geçer. Kişiye ve sürüme bağlıdır, çıkışta silinir. Tam bilgi sayılmaz: 0, borç, "yok" buradan yazılmaz.
 */
const listTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; run: () => void }>();
const LIST = 'list-';
const stamp = (owner: string) => `${owner}|${__APP_VERSION__}`;
export function saveList(name: string, owner: string, value: unknown): void {
  clearTimeout(listTimers.get(name)?.timer);
  const run = () => { listTimers.delete(name); idbPut(LIST + name, { owner: stamp(owner), value }).catch(() => undefined); };
  listTimers.set(name, { run, timer: setTimeout(run, 1000) });
}
export async function loadList<T>(name: string, owner: string): Promise<T | null> {
  try {
    const v = await idbGet<{ owner: string; value: T }>(LIST + name);
    return v?.owner === stamp(owner) ? v.value : null;
  } catch { return null; }
}
const flushLists = () => [...listTimers.values()].forEach(x => { clearTimeout(x.timer); x.run(); });
async function clearLists() {
  listTimers.forEach(x => clearTimeout(x.timer));
  listTimers.clear();
  const d = await db();
  d.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).delete(IDBKeyRange.bound(LIST, LIST + '\uffff'));
}

/** Çevrimdışıyken sunucuya yazılamayan değişiklikler kuyruğu */
export function loadOutbox(): PendingOp[] {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    if (raw) {
      const ops: PendingOp[] = JSON.parse(raw);
      // Eski sürümün otomatik arşivleme işlemleri artık gönderilmez
      const kept = ops.filter(op =>
        !(op.kind === 'upsert' && op.entity === 'quotes' && ((op.record as Quote)?.status as string) === 'arsiv'));
      if (kept.length !== ops.length) saveOutbox(kept);
      return kept;
    }
  } catch (err) {
    console.error('Failed to load outbox:', err);
  }
  return [];
}

export function saveOutbox(ops: PendingOp[]): void {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(ops));
  } catch (err) {
    console.error('Failed to save outbox:', err);
  }
}

export function clearLocalCache(): void {
  clearTimeout(saveTimer);
  pending = null;
  localStorage.removeItem(LOCAL_STORAGE_KEY);
  localStorage.removeItem(OUTBOX_KEY);
  clearTimeout(reqTimer);
  idbPut(IDB_KEY, undefined).catch(() => undefined);
  clearKept();
  clearLists().catch(() => undefined);
  localStorage.removeItem(REQ_KEY);
  if (typeof caches !== 'undefined') caches.open('enyap-share').then(c => c.delete('/pushes')).catch(() => undefined);
}
