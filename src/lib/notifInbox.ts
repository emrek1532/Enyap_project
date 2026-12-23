import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import type { HomeNotif } from '../components/HomeLauncher';

/**
 * Uygulama içi bildirim kutusu: gönderilen bildirimlerin kaydı (notification_log, kişi yalnız kendininkini okur).
 * Az istek: açılışta ve uygulama öne gelince (en fazla dakikada bir) son 30 kayıt; açıkken yeni bildirim ve başka
 * cihazda okunan canlı bağlantıdan ek sorgusuz gelir; zile dokununca yenilenir.
 */
const kindOf = (tag: string | null): HomeNotif['kind'] => {
  const t = (tag || '').split('-')[0];
  if (['quote', 'review', 'processed', 'approved', 'followup', 'order'].includes(t)) return 'quote';
  if (t === 'req' || t === 'chat') return 'request';
  if (t === 'note' || t === 'assigned') return 'task';
  if (t === 'po' || t === 'purchase') return 'po';
  if (['cek', 'check', 'collection', 'receipt'].includes(t)) return 'money';
  return 'other';
};

const fromRow = (r: any): HomeNotif => ({ id: String(r.id), at: r.at, title: r.title || 'Bildirim', body: r.body || undefined, url: r.url, read: !!r.read_at, kind: kindOf(r.tag) });

export async function fetchInbox(userId: string): Promise<HomeNotif[]> {
  const { data, error } = await supabase.from('notification_log').select('id, at, title, body, url, tag, read_at')
    .eq('user_id', userId).order('id', { ascending: false }).limit(30);
  if (error) throw error;
  return (data || []).map(fromRow);
}

export async function markInboxRead(ids?: string[]) {
  await supabase.rpc('mark_notifications_read', { p_ids: ids ? ids.map(Number) : null });
}

/** Telefonun bildirimine dokunulup açılan kayıt: aynı adresli bildirimler kutuda da okundu olur (canlı bağlantı listeyi günceller) */
export function markNotifOpened(url: string) {
  if (url.startsWith('/?')) supabase.rpc('mark_notifications_opened', { p_url: url }).then(() => undefined, () => undefined);
}

export function useInbox(userId: string | undefined) {
  const [items, setItems] = useState<HomeNotif[]>([]);
  const last = useRef(0);
  const load = useCallback((force = false) => {
    if (!userId || (!force && Date.now() - last.current < 60 * 1000)) return;
    last.current = Date.now();
    fetchInbox(userId).then(setItems).catch(() => undefined);
  }, [userId]);
  useEffect(() => {
    load(true);
    const vis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', vis);
    if (!userId) return () => document.removeEventListener('visibilitychange', vis);
    const ch = supabase.channel('enyap-inbox')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notification_log', filter: `user_id=eq.${userId}` }, (p: any) => {
        if (!p.new?.id) return;
        const n = fromRow(p.new);
        setItems(l => {
          const old = l.find(x => x.id === n.id);
          // Listede olmayan eski kaydın güncellemesi (okundu yazılması) listeye girmez
          if (!old) return p.eventType === 'INSERT' ? [n, ...l].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, 30) : l;
          return l.map(x => (x === old ? { ...n, read: n.read || old.read } : x));
        });
      }).subscribe();
    return () => { document.removeEventListener('visibilitychange', vis); supabase.removeChannel(ch); };
  }, [load, userId]);
  const read = useCallback((id?: string) => {
    setItems(l => {
      const ids = id ? [id] : l.filter(n => !n.read).map(n => n.id);
      if (ids.length) markInboxRead(id ? ids : undefined).catch(() => undefined);
      return l.map(n => (!id || n.id === id ? { ...n, read: true } : n));
    });
  }, []);
  return { items, unread: items.filter(n => !n.read).length, refresh: () => load(true), read };
}
