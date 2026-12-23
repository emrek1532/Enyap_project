/**
 * "yazıyor…" (Supabase Realtime Broadcast): cihazdan cihaza anlık haber, veritabanına yazılmaz, sorgu yapmaz.
 * Yazarken en çok 2,5 sn'de bir haber gider; haber kesilirse karşıda 5 sn sonra söner. Mesaj metni gönderilmez.
 */
import { useEffect, useSyncExternalStore } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';

const GAP = 2500, LIFE = 5000;
interface Typist { name: string; keys: string[]; timer: ReturnType<typeof setTimeout> }
let channel: RealtimeChannel | null = null;
let joined = false;
let me = { id: '', name: '' };
const typists = new Map<string, Typist>();
const subs = new Set<() => void>();
const changed = () => subs.forEach(f => f());
const clear = (id: string) => { const t = typists.get(id); if (t) { clearTimeout(t.timer); typists.delete(id); changed(); } };

/** Karşıdan gelen haber (boş anahtar listesi: yazmayı bıraktı) */
export const receiveTyping = (p: { u?: unknown; n?: unknown; k?: unknown }) => {
  if (typeof p?.u !== 'string' || p.u === me.id) return;
  const keys = Array.isArray(p.k) ? p.k.filter((k): k is string => typeof k === 'string') : [];
  if (!keys.length) { clear(p.u); return; }
  const u = p.u, old = typists.get(u);
  if (old) clearTimeout(old.timer);
  typists.set(u, { name: String(p.n || 'Ekip').slice(0, 30), keys, timer: setTimeout(() => clear(u), LIFE) });
  changed();
};

/** Kanalı açar (sohbet yetkisi olanda, uygulamada bir kez) */
export function useTypingChannel(id: string, name: string, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    me = { id, name };
    const ch = supabase.channel('enyap-typing', { config: { private: true, broadcast: { self: false } } })
      .on('broadcast', { event: 'typing' }, m => receiveTyping(m.payload));
    channel = ch;
    let off = false;
    // Özel kanal: katılmadan önce oturum anahtarı bağlantıya verilir
    supabase.realtime.setAuth().then(() => { if (!off) ch.subscribe(s => { if (channel === ch) joined = s === 'SUBSCRIBED'; }); }, () => undefined);
    return () => { off = true; if (channel === ch) { channel = null; joined = false; } [...typists.keys()].forEach(clear); supabase.removeChannel(ch); };
  }, [id, name, enabled]);
}

let sentAt = 0, sentKey = '';
/** Kutuya yazıldıkça çağrılır; seyreltme burada */
export const sendTyping = (keys: string[]) => {
  const key = keys.join('|');
  if (!channel || !joined || !key || (key === sentKey && Date.now() - sentAt < GAP)) return;
  sentAt = Date.now(); sentKey = key;
  channel.send({ type: 'broadcast', event: 'typing', payload: { u: me.id, n: me.name, k: keys } }).catch(() => undefined);
};
/** Kutu boşaldı, mesaj gitti ya da konuşmadan çıkıldı */
export const stopTyping = () => {
  if (!sentKey) return;
  sentKey = '';
  if (channel && joined) channel.send({ type: 'broadcast', event: 'typing', payload: { u: me.id, k: [] } }).catch(() => undefined);
};
/** Mesajı gelen kişi artık yazmıyordur (bırakma haberi gecikse de söner) */
export const typingDone = clear;

/** Bu konuşmada şu an yazanların adı ("Sıla"); yoksa boş */
export function useTyping(keys: string[]): string {
  return useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; },
    () => [...typists.values()].filter(t => t.keys.some(k => keys.includes(k))).map(t => t.name).join(', '));
}
