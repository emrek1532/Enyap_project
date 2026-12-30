import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';

/** Aylık hedefler (TL): onaylanan satış ve tahsilat */
export interface Targets { sales: number; collection: number }

const KEY = 'enyap-setting-';

// Aynı ayarı kullanan kartların hepsi ayrı ayrı sormasın (günde 600 istek ediyordu): cevap 5 dk paylaşılır
const asked = new Map<string, { at: number; job: Promise<{ value: unknown } | null> }>();
function ask(key: string) {
  const had = asked.get(key);
  if (had && Date.now() - had.at < 5 * 60_000) return had.job;
  const job = Promise.resolve(supabase.from('app_settings').select('value').eq('key', key).maybeSingle())
    .then(({ data, error }) => { if (error) throw error; return data as { value: unknown } | null; });
  asked.set(key, { at: Date.now(), job });
  job.catch(() => { if (asked.get(key)?.job === job) asked.delete(key); });
  return job;
}

/** Ortak ayar (app_settings tablosu): önce önbellekten gelir, sunucudan güncellenir */
export function useSetting<T>(key: string, fallback: T): [T, (v: T) => Promise<void>] {
  const [value, setValue] = useState<T>(() => {
    try { const raw = localStorage.getItem(KEY + key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
  });
  useEffect(() => {
    ask(key).then(data => {
      if (!data) return;
      setValue(data.value as T);
      try { localStorage.setItem(KEY + key, JSON.stringify(data.value)); } catch { /* yok */ }
    }, () => undefined);
  }, [key]);
  const save = useCallback(async (v: T) => {
    setValue(v);
    asked.delete(key);
    try { localStorage.setItem(KEY + key, JSON.stringify(v)); } catch { /* yok */ }
    const { error } = await supabase.from('app_settings').upsert({ key, value: v, updated_at: new Date().toISOString() });
    asked.delete(key); // kayıt sürerken okunan eski değer paylaşılmasın
    if (error) throw error;
  }, [key]);
  return [value, save];
}
