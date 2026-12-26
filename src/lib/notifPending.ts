/**
 * Bildirim kutusunda "Senden bekleyen": bildirimin istediği iş hâlâ yapılmamış mı?
 * Okunmasına değil işin şu anki durumuna bakılır (ek sorgu yok, bellekteki kayıtlardan); iş bitince satır "Bilgi"ye iner.
 */
import type { Quote, QuickNote } from '../types';
import type { HomeNotif } from '../components/HomeLauncher';
import { isHeld, type QuoteRequest } from './requests';
import { isOpenPo, isUrgentFor, needsLateReason, type PurchaseOrder } from './purchases';
import { isOrderWaiting, isPendingQuote, isReviseAsked } from './quoteRules';
import { openAsk, type Thread } from './jobChat';

export interface PendingCtx { meId: string; isAdmin: boolean; requests: QuoteRequest[]; quotes: Quote[]; purchases: PurchaseOrder[]; notes: QuickNote[]; threads?: Thread[] }

function waits(n: HomeNotif, c: PendingCtx): boolean {
  const p = new URLSearchParams((n.url || '').split('?')[1] || '');
  const t = n.title;
  const r = p.get('open-request'), q = p.get('open-quote'), nt = p.get('open-note'), po = p.get('open-purchase'), ch = p.get('open-chat');
  if (r) {
    const x = c.requests.find(y => y.id === r);
    if (!x || x.deletedAt || x.status === 'iptal' || x.status === 'yuklendi') return false;
    const mine = x.assignedTo === c.meId;
    if (/(kontrol|onay) bekliyor|Revize yüklendi/i.test(t)) return isHeld(x) && x.checkState === 'bekliyor' && !mine && (c.isAdmin || x.createdBy === c.meId);
    if (/Revize istendi/i.test(t)) return x.checkState === 'revize' && mine;
    if (/Yeni müşteri talebi|talep teklif bekliyor|Talep bekliyor|Bekleyen talep/i.test(t)) return !isHeld(x) && (mine || (c.isAdmin && !x.assignedTo));
    return false;
  }
  if (q) {
    const x = c.quotes.find(y => y.id === q);
    if (!x) return false;
    if (/Kontrol bekleyen|Revize yüklendi/i.test(t)) return c.isAdmin && !!x.reviewPending;
    if (/Revize istendi/i.test(t)) return x.reviewBy === c.meId && isReviseAsked(x);
    if (/işleme al|Bekleyen işlerin|Siparişe alınmamış/i.test(t)) return !c.isAdmin && isOrderWaiting(x);
    // Müşteriyi arama hatırlatması: arandığı bilinemez, okununca iner
    return /Teklif hatırlatma/i.test(t) && !n.read && isPendingQuote(x);
  }
  if (nt) {
    const x = c.notes.find(y => y.id === nt);
    if (!x || x.done) return false;
    return /Yeni görev/i.test(t) ? x.assignedTo === c.meId : /Not hatırlatma/i.test(t);
  }
  if (po) {
    const x = c.purchases.find(y => y.id === po);
    if (!x || x.deletedAt) return false;
    if (/silme isteği/i.test(t)) return c.isAdmin && !!x.removeRequest;
    if (/Gecikme sebebi/i.test(t)) return needsLateReason(x) && (x.assignedTo || x.createdBy) === c.meId;
    return /takibi sende|termin/i.test(t) && isOpenPo(x) && (!n.read || isUrgentFor(x, c.meId));
  }
  if (ch) {
    if (!/sordu|cevap bekliyor/i.test(t)) return false;
    const th = c.threads?.find(y => y.key === ch);
    return th ? openAsk(th.msgs, c.meId).length > 0 : !n.read;
  }
  // Kayda bağlı olmayanlar: okunana kadar
  return !n.read && /Yeni cihaz|Bekleyen işlerin|Mikro teklif kontrolü zamanı/i.test(t);
}

/** Senden bekleyenler (aynı kayıt için yalnız en yenisi) ve geri kalanlar; `items` yeniden eskiye */
export function splitPending(items: HomeNotif[], c?: PendingCtx): { todo: HomeNotif[]; info: HomeNotif[] } {
  const todo: HomeNotif[] = [], info: HomeNotif[] = [], seen = new Set<string>();
  for (const n of items) {
    const key = (n.url || '').replace(/&m=.*$/, '') + (/open-/.test(n.url || '') ? '' : n.title);
    if (c && !seen.has(key) && waits(n, c)) { seen.add(key); todo.push(n); } else info.push(n);
  }
  return { todo, info };
}
