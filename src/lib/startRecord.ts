/**
 * Uygulama kapalıyken bildirime dokunulunca (/?open-request=… vb.) ana sayfa beklenmeden kayda gidilir:
 * kayıt daha index.html'deyken istenir; App gelene kadar ana sayfa yerine boş pencere (NotifCover) durur.
 */
import { storedSession } from './supabase';
import { fetchRequest, fromRow as requestFromRow, type QuoteRequest } from './requests';
import { fetchPurchase, fromRow as purchaseFromRow, type PurchaseOrder } from './purchases';
import { fetchQuote, rowToQuote } from './db';
import { loadLocalRequest } from './storage';
import type { Quote } from '../types';

const params = new URLSearchParams(window.location.search);
/** Uygulama bildirim adresiyle açıldıysa o adres (App adresi hemen temizler, burada kalır) */
const START_URL = [...params.keys()].some(k => k.startsWith('open-') || k === 'day-report')
  ? window.location.pathname + window.location.search : null;

let used = false;
/** Yalnız ilk açılışta adresi verir (çıkış yapıp yeniden girince eski kayıt açılmasın) */
export function takeStartUrl(): string | null {
  if (used) return null;
  used = true;
  return START_URL;
}
export const START_LABEL = params.has('open-request') ? 'Talep' : params.has('open-quote') ? 'Teklif'
  : params.has('open-purchase') ? 'Sipariş' : params.has('open-note') ? 'Not'
  : params.has('open-chat') ? 'Mesajlar' : 'Gün sonu raporu';

type Row = Record<string, any>;
/** index.html'de, bu dosya inmeden istenmiş satır. null: sunucuda yok, undefined: alınamadı (yeniden istenir) */
const early = (window as Window & { __enyapEarly?: { key: string; id: string; row: Promise<Row | null | undefined> } }).__enyapEarly;

const start = <T,>(key: string, get: (id: string) => Promise<T | null>, map: (r: Row) => T) => {
  const id = params.get(key);
  let job: Promise<T | null | undefined> | null = !id || !storedSession() ? null
    : (early?.key === key && early.id === id ? early.row.then(r => (r ? map(r) : r === null ? null : get(id))) : get(id)).catch(() => undefined);
  /** Erken istenen kayıt bir kez kullanılır; başka kayıt ya da hata varsa yeniden istenir */
  return async (want: string): Promise<T | null> => {
    const first = want === id && job ? await job : undefined;
    job = null;
    return first === undefined ? get(want) : first;
  };
};
export const openedRequest: (id: string) => Promise<QuoteRequest | null> = start('open-request', fetchRequest, requestFromRow);
export const openedPurchase: (id: string) => Promise<PurchaseOrder | null> = start('open-purchase', fetchPurchase, purchaseFromRow);
export const openedQuote: (id: string) => Promise<Quote | null> = start('open-quote', fetchQuote, rowToQuote);

/** Bildirimdeki talebin cihazdaki son hâli (varsa): güncel hâli gelene kadar gösterilir */
const reqId = params.get('open-request');
const me = storedSession()?.user.id;
const known = reqId && me ? loadLocalRequest(me, reqId) : null;
export const knownRequest = (id: string): QuoteRequest | null => (id === reqId ? known : null);
