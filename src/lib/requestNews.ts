/**
 * Taleplerde kırmızı "yeni" işareti: yeni talep, yüklenen teklif, istenen revize. Talep açılınca söner.
 * Ek sorgu yok: bellekteki canlı talep listesinden hesaplanır; bakılanlar kişi başına cihazda (`req-seen-<kişi>`) saklanır.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { QuoteRequest } from './requests';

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

type Seen = Record<string, string>;
const MAX = 600;
const subs = new Set<() => void>();
let owner = '';
let seen: Seen | null = null; // null: bu cihazda henüz hiç kaydedilmedi
const load = (meId: string): Seen | null => {
  if (owner !== meId) {
    owner = meId;
    try { seen = JSON.parse(localStorage.getItem(`req-seen-${meId}`) || 'null'); } catch { seen = null; }
  }
  return seen;
};
const save = (next: Seen) => {
  seen = Object.fromEntries(Object.entries(next).slice(-MAX));
  try { localStorage.setItem(`req-seen-${owner}`, JSON.stringify(seen)); } catch { /* yer yoksa yalnız bellekte */ }
  subs.forEach(f => f());
};
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** Talebe bakıldı: işaret söner (yeni bir gelişme olunca yeniden yanar) */
export function markRequestSeen(r: QuoteRequest, meId: string, isAdmin: boolean) {
  const n = newsOf(r, meId, isAdmin);
  const s = load(meId) || {};
  if (!n || s[r.id] === n.key) return;
  const { [r.id]: _old, ...rest } = s;
  save({ ...rest, [r.id]: n.key });
}

/** Bakılmamış gelişmeler (talep → işaret) */
export function useRequestNews(requests: QuoteRequest[], meId: string, isAdmin: boolean): Map<string, RequestNews> {
  const s = useSyncExternalStore(subscribe, () => load(meId));
  // Cihazda ilk açılış: geçmişte yüklenmiş teklifler bakılmış sayılır, yalnız süren işler yanar
  useEffect(() => {
    if (load(meId) || !requests.length) return;
    const first: Seen = {};
    for (const r of requests) { const n = newsOf(r, meId, isAdmin); if (n?.done) first[r.id] = n.key; }
    save(first);
  }, [requests, meId, isAdmin, s]);
  return useMemo(() => {
    const m = new Map<string, RequestNews>();
    if (s) for (const r of requests) { const n = newsOf(r, meId, isAdmin); if (n && s[r.id] !== n.key) m.set(r.id, n); }
    return m;
  }, [requests, meId, isAdmin, s]);
}
