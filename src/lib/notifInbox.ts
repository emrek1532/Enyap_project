import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { onRejoin, onWake, refresher, shownNotifications } from './wake';
import type { HomeNotif } from '../components/HomeLauncher';

/**
 * Uygulama içi bildirim kutusu: gönderilen bildirimlerin kaydı (notification_log, kişi yalnız kendininkini okur).
 * Az istek: açılışta ve uygulama öne gelince son 30 kayıt; açıkken yeni bildirim ve başka
 * cihazda okunan canlı bağlantıdan ek sorgusuz gelir; zile dokununca yenilenir.
 * Son liste cihazda da durur; ekranda bekleyen bildirimler liste inmeden sayıya eklenir: kırmızı işaret ağı beklemez.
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

const keyOf = (id?: string) => `enyap-inbox-${id}`;
const saved = (id?: string): { at: number; items: HomeNotif[] } => {
  try { const v = JSON.parse(localStorage.getItem(keyOf(id)) || 'null'); if (id && v?.at && Array.isArray(v.items)) return v; } catch { /* bozuksa ağdan */ }
  return { at: 0, items: [] };
};
/** Aynı konuşmanın bildirimleri tek satırdır: mesaj kimliği sayılmaz */
const bare = (url?: string | null) => (url || '').replace(/&m=.*$/, '');

export function useInbox(userId: string | undefined) {
  const [items, setItems] = useState<HomeNotif[]>(() => saved(userId).items);
  // Listeye henüz inmemiş, ekranda duran bildirimler
  const [extra, setExtra] = useState<string[]>([]);
  const loads = useRef(0);
  const uid = useRef(userId);
  uid.current = userId;
  const [job] = useState(() => refresher(async live => {
    const me = uid.current;
    if (!me) return;
    const rows = await fetchInbox(me);
    if (!live() || uid.current !== me) return;
    loads.current++;
    setItems(rows); setExtra([]);
  }));
  // Okundu yazılınca ve canlı gelince de saklanır: açılışta okunmuş bildirim kırmızı görünmesin
  const [first] = useState(items);
  useEffect(() => {
    if (!userId || items === first) return;
    try { localStorage.setItem(keyOf(userId), JSON.stringify({ at: Date.now(), items })); } catch { /* yer yoksa ağdan gelir */ }
  }, [items, userId, first]);
  useEffect(() => {
    if (!userId) return;
    const load = () => {
      job.run();
      const n = loads.current, { at } = saved(userId);
      shownNotifications().then(l => {
        if (at && n === loads.current) setExtra([...new Set(l.filter(x => x.at > at).map(x => bare(x.url)))]);
      });
    };
    load();
    const offWake = onWake(load);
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
      }).subscribe(onRejoin(job.run));
    return () => { offWake(); supabase.removeChannel(ch); job.stop(); };
  }, [job, userId]);
  const read = useCallback((id?: string) => {
    if (!id) setExtra([]);
    setItems(l => {
      const ids = id ? [id] : l.filter(n => !n.read).map(n => n.id);
      if (ids.length) markInboxRead(id ? ids : undefined).catch(() => undefined);
      return l.map(n => (!id || n.id === id ? { ...n, read: true } : n));
    });
  }, []);
  const fresh = items.filter(n => !n.read);
  return { items, unread: fresh.length + extra.filter(u => !fresh.some(n => bare(n.url) === u)).length, refresh: job.run, read };
}
