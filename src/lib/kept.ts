/**
 * Sayfa her açılışında sunucudan okunan liste (makbuzlar, iade formları, tedarikçiler…): son hâli hemen gösterilir
 * (bellekte, yoksa cihazda), sunucudan gelen arkadan yerine geçer. Ek sorgu yok.
 * `fresh`: sunucudan geldi mi. false iken toplam, 0 ya da "kayıt yok" yazılmaz.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { keptMemory, loadList, saveList } from './storage';
import { storedSession } from './supabase';

export function useKept<T>(name: string, given?: T): [T | null, (v: T | ((old: T | null) => T)) => void, boolean] {
  const [owner] = useState(() => storedSession()?.user.id || '');
  const key = `${owner}|${name}`;
  const [value, setValue] = useState<T | null>(() => given ?? (keptMemory.get(key) as T | undefined) ?? null);
  const [fresh, setFresh] = useState(given !== undefined);
  const got = useRef(value !== null);
  useEffect(() => {
    if (got.current || !owner) return;
    let on = true;
    loadList<T>(name, owner).then(v => { if (on && v !== null && !got.current) setValue(v); });
    return () => { on = false; };
  }, [name, owner]);
  useEffect(() => {
    if (!fresh || value === null || !owner || given !== undefined) return;
    keptMemory.set(key, value);
    saveList(name, owner, value);
  }, [fresh, value]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = useCallback((v: T | ((old: T | null) => T)) => { got.current = true; setFresh(true); setValue(v as T); }, []);
  return [value, set, fresh];
}
