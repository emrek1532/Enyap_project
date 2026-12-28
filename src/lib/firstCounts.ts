/**
 * Açılışta ve öne gelince alt banttaki kırmızı sayılar ağı beklemeden yansın: her sayının son hâli (kayıt kimlikleri)
 * cihazda durur, uygulama kapalıyken ya da arka plandayken düşen bildirimler (public/sw.js `/pushes`) üstüne eklenir.
 * Bildirimden sonra başlayan bir okuma bitince (`listLoaded`) gerçek sayı yerine geçer.
 * Yalnız sayı içindir; listeler buradan doldurulmaz. Ek sorgu yok.
 */
import { useEffect, useRef, useState } from 'react';
import { lastHidden, lastShown, onWake, recentPushes, type PushSeen } from './wake';

interface Known { at: number; ids: string[] }
const keyOf = (uid: string, name: string) => `enyap-count-${name}-${uid}`;
const read = (uid: string, name: string): Known => {
  try { const v = JSON.parse(localStorage.getItem(keyOf(uid, name)) || 'null'); if (v?.at && Array.isArray(v.ids)) return v; } catch { /* bozuksa ağdan */ }
  return { at: 0, ids: [] };
};

/** Sayının geldiği liste; `data` = eşitlenen veri (teklifler, notlar) */
export type CountList = 'requests' | 'purchases' | 'messages' | 'data';
// Listenin son başarılı okumasının başladığı an: ondan önce düşen bildirimlerin kaydı listede vardır
const loaded: Partial<Record<CountList, number>> = {};
const subs = new Set<() => void>();
export function listLoaded(list: CountList, startedAt: number) { loaded[list] = startedAt; subs.forEach(f => f()); }

/** Eldeki kayıt var mı; `at` verilirse o anda düşen bildirimin değişikliğini de içeriyor mu (canlı bağlantıdan gelmiş olabilir) */
export const isFresh = (updatedAt: string | undefined, at?: number) => updatedAt !== undefined && (!at || Date.parse(updatedAt) > at - 30_000);

/**
 * Sayılan kayıtların kimlikleri. `ready` olana kadar: eldekiler + son bilinenler; elde olan kayda (`has`) her zaman gerçek
 * hâliyle bakılır (açılıp bakılan hemen söner). Üstüne, listeye henüz inmemiş bildirimlerin kayıtları (`pushed`) eklenir.
 */
export function useFirstIds(uid: string, name: string, list: CountList, ready: boolean, live: string[], has: (id: string, at?: number) => boolean, pushed?: (p: PushSeen) => string | null | undefined): string[] {
  const [first] = useState(() => read(uid, name));
  const [pushes, setPushes] = useState<PushSeen[]>([]);
  const waiting = useRef(pushes);
  waiting.current = pushes;
  const text = live.join('|');
  const counts = !!pushed;
  useEffect(() => {
    if (!counts) return;
    let off = false;
    const drop = () => setPushes(l => { const n = l.filter(p => p.at > (loaded[list] || 0)); return n.length === l.length ? l : n; });
    const look = () => {
      // Uygulama açıkken düşenleri canlı bağlantı getirdi; yalnız kapalıyken ya da arka plandayken düşenlere bakılır
      const since = loaded[list] ? Math.max(loaded[list]!, lastHidden()) : first.at;
      if (since) recentPushes(since).then(l => {
        const until = lastShown() > lastHidden() && loaded[list] ? lastShown() + 10_000 : Infinity;
        const fresh = l.filter(p => p.at > (loaded[list] || 0) && p.at < until);
        if (!off && fresh.length) setPushes(o => [...o, ...fresh.filter(p => !o.some(x => x.at === p.at && x.url === p.url))]);
      });
    };
    look();
    subs.add(drop);
    const offWake = onWake(look);
    return () => { off = true; subs.delete(drop); offWake(); };
  }, [counts, list, first]);
  useEffect(() => {
    if (!ready) return;
    const save = () => {
      // Kaydı henüz inmemiş bildirimler sonraki açılışta da sayılsın; açıkken gelenler yeniden sayılmasın
      const at = !loaded[list] && first.at ? first.at : Math.min(Date.now(), ...waiting.current.map(p => p.at - 1));
      try { localStorage.setItem(keyOf(uid, name), JSON.stringify({ at, ids: text ? text.split('|') : [] })); } catch { /* yer yoksa ağdan */ }
    };
    save();
    const hide = () => { if (document.visibilityState === 'hidden') save(); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [uid, name, list, ready, text, first]);
  const known = ready ? [] : first.ids.filter(id => !has(id));
  const extra = pushed ? pushes.flatMap(p => { const id = pushed(p); return id && !has(id, p.at) ? [id] : []; }) : [];
  return known.length || extra.length ? [...new Set([...live, ...known, ...extra])] : live;
}
