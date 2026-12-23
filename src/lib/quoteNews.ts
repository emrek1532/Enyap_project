/**
 * Tekliflerde kırmızı "Revize geldi" işareti (yöneticiye): başkası teklifi revize edince yanar, teklif ya da talebi açılınca söner.
 * Ek sorgu yok: bellekteki tekliflerden (`revisedAt`/`revisedBy`, sunucu yazar); bakılanlar kişi başına sunucuda (`seenMarks.ts`), her cihazda aynı.
 */
import { useMemo, useSyncExternalStore } from 'react';
import type { Quote } from '../types';
import { BASELINE, loadMarks, putMark, subscribeMarks } from './seenMarks';

/** Teklife bakıldı: işaret söner (yeniden revize edilince yine yanar) */
export function markQuoteSeen(q?: Pick<Quote, 'id' | 'revisedAt'> | null) {
  if (q?.revisedAt) putMark(`q:${q.id}`, q.revisedAt);
}

/** Bakılmamış revizesi olan teklifler (id) */
export function useQuoteNews(quotes: Quote[], meId: string, isAdmin: boolean): Set<string> {
  const s = useSyncExternalStore(subscribeMarks, () => loadMarks(meId));
  return useMemo(() => {
    const since = Date.parse(s?.[BASELINE] || '');
    return new Set(!isAdmin || !s || !since ? [] : quotes
      .filter(q => q.revisedAt && q.revisedBy !== meId && q.status !== 'iptal' && Date.parse(q.revisedAt) > since && s[`q:${q.id}`] !== q.revisedAt)
      .map(q => q.id));
  }, [quotes, meId, isAdmin, s]);
}
