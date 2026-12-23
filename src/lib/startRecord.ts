/**
 * Uygulama kapalıyken bildirime dokunulunca (/?open-request=… vb.) ana sayfa beklenmeden kayda gidilir:
 * kayıt, ekran çizilmeden önce istenmeye başlanır; App gelene kadar ana sayfa yerine boş pencere (NotifCover) durur.
 */
import { storedSession } from './supabase';
import { fetchRequest, type QuoteRequest } from './requests';
import { fetchPurchase, type PurchaseOrder } from './purchases';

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

const start = <T,>(key: string, get: (id: string) => Promise<T | null>) => {
  const id = params.get(key);
  let job = id && storedSession() ? get(id).catch(() => null) : null;
  /** Erken istenen kayıt bir kez kullanılır; başka kayıt ya da hata varsa yeniden istenir */
  return async (want: string): Promise<T | null> => {
    const early = want === id ? job : null;
    job = null;
    return (early && await early) || get(want);
  };
};
export const openedRequest: (id: string) => Promise<QuoteRequest | null> = start('open-request', fetchRequest);
export const openedPurchase: (id: string) => Promise<PurchaseOrder | null> = start('open-purchase', fetchPurchase);
