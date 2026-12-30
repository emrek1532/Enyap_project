import { useCallback, useEffect, useRef, useState } from 'react';
import { onWake, refresher } from './wake';
import { loadList, saveList } from './storage';

const OVERLAP = 60_000; // aynı anda yazılan kayıt atlanmasın diye son 1 dakika yeniden okunur
const LONG_GAP = 20 * 3600_000; // bu kadar uzak kalan cihaz listeyi baştan alır

/**
 * Canlı liste (Talepler, Satın Alma): açılışta tam liste, sonra canlı bağlantı.
 * Telefon arka plandayken canlı bağlantı kopar ve aradaki değişiklikler bir daha gelmez; bu yüzden uygulama öne
 * gelince, internet dönünce ve 5 dakikada bir yalnız son okumadan beri değişenler çekilir (çoğunlukla 0-2 satır).
 * İmleç yalnız bu okumalarla ilerler: canlı gelen tek kayıt, ondan önce kaçanları atlatmasın.
 */
export function useLiveList<T extends { updatedAt: string }>(enabled: boolean, src: {
  all: () => Promise<T[]>; since: (iso: string) => Promise<T[]>; subscribe: (onChange: (id: string) => void, onRejoin: () => void) => () => void;
  one: (id: string) => Promise<T | null>; setAll: (rows: T[], again?: boolean) => void; upsert: (row: T) => void;
  /** Silinen satırları bir gün sonra tümüyle kaldırılan liste (sohbet): uzun aradan sonra değişenler yetmez, tam liste alınır */
  reloadAfterGap?: boolean;
  /** Her başarılı okumadan sonra (okumanın başladığı an) */
  done?: (startedAt: number) => void;
  /** Son liste cihazda durur ve açılışta sunucu beklenmeden gösterilir (`seed`: eldekilere ekler, ezmez; `done` çağrılmaz) */
  kept?: { name: string; owner: string; rows: T[]; seed: (rows: T[]) => void };
}): () => void {
  const ref = useRef(src);
  ref.current = src;
  const cursor = useRef<number | null>(null);
  const last = useRef(0);
  const [job] = useState(() => refresher(async live => {
    const s = ref.current, startedAt = Date.now();
    const again = !!s.reloadAfterGap && last.current > 0 && Date.now() - last.current > LONG_GAP;
    const from = again ? null : cursor.current;
    const rows = from === null ? await s.all() : await s.since(new Date(from - OVERLAP).toISOString());
    if (!live()) return;
    if (from === null) s.setAll(rows, again); else rows.forEach(s.upsert);
    if (rows.length) cursor.current = Math.max(from ?? 0, ...rows.map(r => Date.parse(r.updatedAt)));
    last.current = Date.now();
    s.done?.(startedAt);
  }));
  const { name, owner, rows } = src.kept || {};
  useEffect(() => {
    if (!enabled || !name || !owner) return;
    let off = false;
    loadList<T[]>(name, owner).then(l => { if (!off && l?.length && !last.current) ref.current.kept?.seed(l); });
    return () => { off = true; };
  }, [enabled, name, owner]);
  useEffect(() => { if (enabled && name && owner && rows && last.current) saveList(name, owner, rows); }, [enabled, name, owner, rows]);
  const refresh = useCallback(() => { if (enabled) job.run(); }, [enabled, job]);

  useEffect(() => {
    if (!enabled) return;
    let off = false;
    refresh();
    const unsub = ref.current.subscribe(id => {
      if (id) ref.current.one(id).then(r => { if (r && !off) ref.current.upsert(r); }).catch(() => undefined);
    }, refresh);
    const offWake = onWake(refresh);
    const timer = setInterval(() => { if (navigator.onLine && document.visibilityState === 'visible') refresh(); }, 5 * 60_000);
    return () => { off = true; unsub(); offWake(); clearInterval(timer); job.stop(); };
  }, [enabled, refresh, job]);

  return refresh;
}
