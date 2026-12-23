/**
 * Tekliflerde kırmızı "Revize geldi" işareti (yöneticiye): başkası teklifi revize edince yanar, teklif ya da talebi açılınca söner.
 * Ek sorgu yok: bellekteki tekliflerden (`revisedAt`/`revisedBy`, sunucu yazar); bakılanlar kişi başına cihazda (`quote-seen-<kişi>`).
 */
import { useMemo, useSyncExternalStore } from 'react';
import type { Quote } from '../types';

interface Seen { since: string; ids: Record<string, string> }
const MAX = 400;
const subs = new Set<() => void>();
let owner = '';
let seen: Seen = { since: '', ids: {} };
const key = () => `quote-seen-${owner}`;
const store = () => { try { localStorage.setItem(key(), JSON.stringify(seen)); } catch { /* yer yoksa yalnız bellekte */ } };
const load = (meId: string): Seen => {
  if (owner !== meId) {
    owner = meId;
    let v: Seen | null = null;
    try { v = JSON.parse(localStorage.getItem(key()) || 'null'); } catch { /* bozuksa baştan */ }
    // Cihazda ilk açılış: bir günden eski revizeler bakılmış sayılır
    seen = v?.since && v.ids ? v : { since: new Date(Date.now() - 86400000).toISOString(), ids: {} };
    if (!v) store();
  }
  return seen;
};
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** Teklife bakıldı: işaret söner (yeniden revize edilince yine yanar) */
export function markQuoteSeen(q?: Pick<Quote, 'id' | 'revisedAt'> | null) {
  if (!owner || !q?.revisedAt || seen.ids[q.id] === q.revisedAt) return;
  const { [q.id]: _old, ...rest } = seen.ids;
  seen = { ...seen, ids: Object.fromEntries(Object.entries({ ...rest, [q.id]: q.revisedAt }).slice(-MAX)) };
  store();
  subs.forEach(f => f());
}

/** Bakılmamış revizesi olan teklifler (id) */
export function useQuoteNews(quotes: Quote[], meId: string, isAdmin: boolean): Set<string> {
  const s = useSyncExternalStore(subscribe, () => load(meId));
  return useMemo(() => new Set(!isAdmin ? [] : quotes
    .filter(q => q.revisedAt && q.revisedBy !== meId && q.status !== 'iptal' && Date.parse(q.revisedAt) > Date.parse(s.since) && s.ids[q.id] !== q.revisedAt)
    .map(q => q.id)), [quotes, meId, isAdmin, s]);
}
