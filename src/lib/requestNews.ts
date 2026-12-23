/**
 * Taleplerde kırmızı "yeni" işareti: yeni talep, yüklenen teklif, istenen revize. Talep açılınca söner.
 * Ek sorgu yok: bellekteki canlı talep listesinden hesaplanır; bakılanlar kişi başına sunucuda (`seenMarks.ts`), her cihazda aynı.
 */
import { useMemo, useSyncExternalStore } from 'react';
import type { QuoteRequest } from './requests';
import { BASELINE, loadMarks, putMark, subscribeMarks } from './seenMarks';

export interface RequestNews { key: string; label: string; done: boolean }

/** Talepte bu kişiyi ilgilendiren son gelişme (kendi yaptığı iş hariç) */
export function newsOf(r: QuoteRequest, meId: string, isAdmin: boolean): RequestNews | null {
  if (r.deletedAt || r.status === 'iptal') return null;
  const mine = r.assignedTo === meId;
  // Teklif geldi: yönetici ve talebi giren (hazırlayanın kendisi değilse). Kontrol/revize turu değişince (checkedAt) yeniden yanar.
  const watcher = !mine && (isAdmin || r.createdBy === meId);
  if (r.status === 'yuklendi') return watcher && r.checkedBy !== meId ? { key: `teklif:${r.checkedAt || ''}`, label: 'Teklif geldi', done: true } : null;
  if (r.checkState === 'bekliyor') return watcher ? { key: `kontrol:${r.checkedAt || ''}`, label: r.checkedAt ? 'Revize geldi' : 'Teklif geldi', done: false } : null;
  if (r.checkState === 'revize') return mine && r.checkedBy !== meId ? { key: `revize:${r.checkedAt || ''}`, label: 'Revize istendi', done: false } : null;
  if (r.createdBy === meId) return null;
  // Yeni talep: atanana; henüz kimse başlamadıysa yöneticiye de
  if (mine) return { key: 'yeni:bana', label: 'Yeni talep', done: false };
  return isAdmin && r.status === 'yeni' ? { key: 'yeni', label: 'Yeni talep', done: false } : null;
}

/** Talebe bakıldı: işaret söner (yeni bir gelişme olunca yeniden yanar) */
export function markRequestSeen(r: QuoteRequest, meId: string, isAdmin: boolean) {
  const n = newsOf(r, meId, isAdmin);
  loadMarks(meId);
  if (n) putMark(r.id, n.key);
}

/** Bakılmamış gelişmeler (talep → işaret) */
export function useRequestNews(requests: QuoteRequest[], meId: string, isAdmin: boolean): Map<string, RequestNews> {
  const s = useSyncExternalStore(subscribeMarks, () => loadMarks(meId));
  return useMemo(() => {
    const m = new Map<string, RequestNews>();
    const since = Date.parse(s?.[BASELINE] || '');
    if (!s || !since) return m;
    for (const r of requests) {
      const n = newsOf(r, meId, isAdmin);
      // Kişi eklenmeden önce yüklenmiş teklifler yanmaz, süren işler yanar
      if (n && s[r.id] !== n.key && !(n.done && Date.parse(r.checkedAt || r.updatedAt) < since)) m.set(r.id, n);
    }
    return m;
  }, [requests, meId, isAdmin, s]);
}
