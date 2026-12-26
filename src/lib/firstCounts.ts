/**
 * Açılışta alt banttaki kırmızı sayılar ağı beklemeden yansın: her sayının son hâli (kayıt kimlikleri) cihazda durur,
 * uygulama kapalıyken düşen bildirimler (public/sw.js `/pushes`) üstüne eklenir. Liste inince gerçek sayı yerine geçer.
 * Yalnız sayı içindir; listeler buradan doldurulmaz. Ek sorgu yok.
 */
import { useEffect, useMemo, useState } from 'react';
import { recentPushes, type PushSeen } from './wake';

interface Known { at: number; ids: string[] }
const keyOf = (uid: string, name: string) => `enyap-count-${name}-${uid}`;
const read = (uid: string, name: string): Known => {
  try { const v = JSON.parse(localStorage.getItem(keyOf(uid, name)) || 'null'); if (v?.at && Array.isArray(v.ids)) return v; } catch { /* bozuksa ağdan */ }
  return { at: 0, ids: [] };
};

/**
 * Sayılan kayıtların kimlikleri. `ready` olana kadar: eldekiler + son bilinenler + kapalıyken bildirimi düşenler (`pushed`);
 * elde olan kayda (`has`) her zaman gerçek hâliyle bakılır (açılıp bakılan hemen söner).
 */
export function useFirstIds(uid: string, name: string, ready: boolean, live: string[], has: (id: string) => boolean, pushed?: (p: PushSeen) => string | null): string[] {
  const [known, setKnown] = useState(() => read(uid, name).ids);
  const text = live.join('|');
  useEffect(() => {
    const { at } = read(uid, name);
    if (ready || !pushed || !at) return;
    let off = false;
    recentPushes(at).then(l => {
      const ids = l.map(pushed).filter((x): x is string => !!x);
      if (!off && ids.length) setKnown(k => [...new Set([...k, ...ids])]);
    });
    return () => { off = true; };
  }, [uid, name, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready) return;
    const save = () => { try { localStorage.setItem(keyOf(uid, name), JSON.stringify({ at: Date.now(), ids: text ? text.split('|') : [] })); } catch { /* yer yoksa ağdan */ } };
    save();
    // Uygulama açıkken gelen bildirimler sonraki açılışta yeniden sayılmasın
    const hide = () => { if (document.visibilityState === 'hidden') save(); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [uid, name, ready, text]);
  return useMemo(() => (ready ? live : [...new Set([...live, ...known.filter(id => !has(id))])]), [ready, text, known, has]); // eslint-disable-line react-hooks/exhaustive-deps
}
