import { useCallback, useEffect, useRef } from 'react';

const OVERLAP = 60_000; // aynı anda yazılan kayıt atlanmasın diye son 1 dakika yeniden okunur
const MIN_GAP = 10_000;
const LONG_GAP = 20 * 3600_000; // bu kadar uzak kalan cihaz listeyi baştan alır

/**
 * Canlı liste (Talepler, Satın Alma): açılışta tam liste, sonra canlı bağlantı.
 * Telefon arka plandayken canlı bağlantı kopar ve aradaki değişiklikler bir daha gelmez; bu yüzden uygulama öne
 * gelince, internet dönünce ve 5 dakikada bir yalnız son okumadan beri değişenler çekilir (çoğunlukla 0-2 satır).
 * İmleç yalnız bu okumalarla ilerler: canlı gelen tek kayıt, ondan önce kaçanları atlatmasın.
 */
export function useLiveList<T extends { updatedAt: string }>(enabled: boolean, src: {
  all: () => Promise<T[]>; since: (iso: string) => Promise<T[]>; subscribe: (onChange: (id: string) => void) => () => void;
  one: (id: string) => Promise<T | null>; setAll: (rows: T[], again?: boolean) => void; upsert: (row: T) => void;
  /** Silinen satırları bir gün sonra tümüyle kaldırılan liste (sohbet): uzun aradan sonra değişenler yetmez, tam liste alınır */
  reloadAfterGap?: boolean;
}): () => void {
  const ref = useRef(src);
  ref.current = src;
  const cursor = useRef<number | null>(null);
  const last = useRef(0);
  const busy = useRef(false);

  const refresh = useCallback(async (retry = true) => {
    if (!enabled || busy.current || Date.now() - last.current < MIN_GAP) return;
    busy.current = true;
    let failed = false;
    try {
      const s = ref.current;
      const again = !!s.reloadAfterGap && last.current > 0 && Date.now() - last.current > LONG_GAP;
      const from = again ? null : cursor.current;
      const rows = from === null ? await s.all() : await s.since(new Date(from - OVERLAP).toISOString());
      if (from === null) s.setAll(rows, again); else rows.forEach(s.upsert);
      if (rows.length) cursor.current = Math.max(from ?? 0, ...rows.map(r => Date.parse(r.updatedAt)));
      last.current = Date.now();
    } catch { failed = true; }
    busy.current = false;
    // Telefon uyanınca ağ birkaç saniye geç gelebilir: bir kez daha denenir
    if (failed && retry) setTimeout(() => refresh(false), 4000);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let off = false;
    refresh();
    const unsub = ref.current.subscribe(id => {
      if (id) ref.current.one(id).then(r => { if (r && !off) ref.current.upsert(r); }).catch(() => undefined);
    });
    const wake = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    const timer = setInterval(() => { if (navigator.onLine) wake(); }, 5 * 60_000);
    return () => {
      off = true; unsub(); clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [enabled, refresh]);

  return refresh;
}
