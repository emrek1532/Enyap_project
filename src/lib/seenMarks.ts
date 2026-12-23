/**
 * "Bakıldı" işaretleri (kırmızı nokta/sayı) kişi başına sunucuda (`seen_marks`): bir cihazda bakılan hepsinde söner.
 * Az istek: ilk açılışta hepsi, sonra yalnız son okumadan beri değişenler; açıkken canlı bağlantıdan ek sorgusuz gelir.
 * Cihazdaki kopya (`seen-marks-<kişi>`) açılışta hemen göstermek ve internetsizken bakılanları saklamak içindir.
 */
import { useEffect } from 'react';
import { supabase } from './supabase';

export type Marks = Record<string, string>;
interface Store { at: string; marks: Marks; wait: Marks } // at: son okunan sunucu saati; wait: henüz gönderilemeyenler
interface Row { item: string; key: string; seen_at: string }

/** Bu işaretin anından önceki gelişmeler bakılmış sayılır */
export const BASELINE = 'baseline';
const PAGE = 1000, OVERLAP = 60_000, MIN_GAP = 10_000;
const empty = (): Store => ({ at: '', marks: {}, wait: {} });
const subs = new Set<() => void>();
let owner = '';
let st = empty();

const commit = (next: Store) => {
  const changed = next.marks !== st.marks;
  st = next;
  try { localStorage.setItem(`seen-marks-${owner}`, JSON.stringify(st)); } catch { /* yer yoksa yalnız bellekte */ }
  if (changed) subs.forEach(f => f());
};

/** Kişinin işaretleri; sunucudan hiç okunmadıysa null (yanlış kırmızı göstermemek için) */
export const loadMarks = (meId: string): Marks | null => {
  if (owner !== meId) {
    owner = meId;
    st = empty();
    try {
      const v = JSON.parse(localStorage.getItem(`seen-marks-${meId}`) || 'null');
      if (v?.marks && v.wait) st = v;
    } catch { /* bozuksa sunucudan */ }
  }
  return st.at ? st.marks : null;
};
export const subscribeMarks = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** Sunucudan gelen satırlar; burada bakılıp henüz gönderilemeyen kayıt ezilmez */
const merge = (rows: Row[], at = st.at) => {
  const fresh = rows.filter(r => !(r.item in st.wait) && st.marks[r.item] !== r.key);
  const marks = fresh.length || (!st.at && at) ? { ...st.marks, ...Object.fromEntries(fresh.map(r => [r.item, r.key])) } : st.marks;
  if (marks !== st.marks || at !== st.at) commit({ ...st, marks, at });
};

let sending = false;
async function flush() {
  const me = owner, sent = st.wait;
  if (sending || !Object.keys(sent).length) return;
  sending = true;
  let ok = false;
  try { ok = !(await supabase.rpc('mark_seen', { p_marks: Object.fromEntries(Object.entries(sent).slice(0, 500)) })).error; } catch { /* sonra yeniden denenir */ }
  sending = false;
  if (!ok || owner !== me) return;
  const done = new Set(Object.keys(sent).slice(0, 500));
  commit({ ...st, wait: Object.fromEntries(Object.entries(st.wait).filter(([k, v]) => !done.has(k) || sent[k] !== v)) });
  if (Object.keys(st.wait).length) flush();
}

/** Bakıldı: bu cihazda hemen söner, sunucuya arkadan yazılır */
export function putMark(item: string, key: string) {
  if (!owner || st.marks[item] === key) return;
  commit({ ...st, marks: { ...st.marks, [item]: key }, wait: { ...st.wait, [item]: key } });
  flush();
}

let busy = false, last = 0;
async function refresh() {
  if (busy || Date.now() - last < MIN_GAP) return;
  busy = true;
  const me = owner;
  try {
    const rows: Row[] = [];
    const from = st.at ? new Date(Date.parse(st.at) - OVERLAP).toISOString() : '';
    for (let page = 0; ; page++) {
      let q = supabase.from('seen_marks').select('item, key, seen_at').eq('user_id', me);
      if (from) q = q.gte('seen_at', from);
      const { data, error } = await q.order('seen_at').order('item').range(page * PAGE, page * PAGE + PAGE - 1);
      if (error) throw error;
      rows.push(...(data as Row[]));
      if (data.length < PAGE) break;
    }
    if (owner === me) {
      last = Date.now();
      merge(rows, rows.length ? rows[rows.length - 1].seen_at : st.at || new Date().toISOString());
      // Yeni kişi: bundan öncesi bakılmış sayılır
      if (!st.marks[BASELINE]) putMark(BASELINE, new Date().toISOString());
      flush();
    }
  } catch { /* internet yok: öne gelince yeniden */ }
  busy = false;
}

/** Uygulamada bir kez: açılışta, öne gelince ve internet dönünce okur, açıkken canlı dinler */
export function useSeenSync(meId: string) {
  useEffect(() => {
    loadMarks(meId);
    last = 0;
    refresh();
    const ch = supabase.channel('enyap-seen')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'seen_marks', filter: `user_id=eq.${meId}` }, (p: any) => {
        // İmleç ilerlemez: canlı gelen kayıt, ondan önce kaçanı atlatmasın. İlk okuma bitmeden gelen, okumayla gelir.
        if (p.new?.item && owner === meId && st.at) merge([p.new as Row]);
      }).subscribe();
    const wake = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      supabase.removeChannel(ch);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [meId]);
}
