import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabase';
import { joinLive, onRejoin, onWake, recentPushes, refresher, type PushSeen } from './wake';
import type { HomeNotif } from '../components/HomeLauncher';

/**
 * Uygulama içi bildirim kutusu: gönderilen bildirimlerin kaydı (notification_log, kişi yalnız kendininkini okur).
 * Az istek: açılışta ve uygulama öne gelince son 30 kayıt; açıkken yeni bildirim ve başka
 * cihazda okunan canlı bağlantıdan ek sorgusuz gelir; zile dokununca yenilenir.
 * Son liste cihazda da durur; son listeden sonra düşen bildirimler liste inmeden hem sayıya hem listeye eklenir (`withPushes`,
 * yazısı bildirimin kendisinden): ne kırmızı işaret ne kutudaki satır ağı bekler; liste inince gerçek kayıt yerine geçer.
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
const isChat = (url?: string | null) => /[?&]open-chat=/.test(url || '');
const NEAR = 10 * 60_000;
/** Bu cihaza düşen bildirimin sunucudaki kaydı mı */
const isRowOf = (row: HomeNotif, p: PushSeen) => bare(row.url) === bare(p.url)
  && (isChat(p.url) ? Date.parse(row.at) > p.at - NEAR : row.title === p.title && Math.abs(Date.parse(row.at) - p.at) < NEAR);

/** Liste + henüz inmemiş bildirimler (yeniden eskiye). Kaydı inen bildirim ayrıca yazılmaz; `read`: burada okunanlar */
export function withPushes(items: HomeNotif[], pushes: PushSeen[], read: (p: PushSeen) => boolean = () => false): HomeNotif[] {
  const extra: HomeNotif[] = [], seen = new Set<string>();
  for (const p of [...pushes].sort((a, b) => b.at - a.at)) {
    const key = bare(p.url) + (isChat(p.url) ? '' : `|${p.title}`);
    if (!p.title || seen.has(key) || items.some(n => isRowOf(n, p))) continue;
    seen.add(key);
    // Aynı bildirim iki yerden gelebilir (ekranda duran + service worker kaydı): yazısı olan yeter
    const body = p.body || pushes.find(x => x.body && x.title === p.title && bare(x.url) === bare(p.url))?.body;
    extra.push({ id: `push:${p.at}:${key}`, at: new Date(p.at).toISOString(), title: p.title, body: body || undefined, url: p.url, read: read(p), kind: kindOf(p.tag || null) });
  }
  if (!extra.length) return items;
  // Sohbet kutuda tek satırdır: yenisi eskisinin yerine geçer
  const chats = new Set(extra.filter(n => isChat(n.url)).map(n => bare(n.url)));
  return [...extra, ...items.filter(n => !chats.has(bare(n.url)))].sort((a, b) => b.at.localeCompare(a.at));
}

export function useInbox(userId: string | undefined) {
  const [items, setItems] = useState<HomeNotif[]>(() => saved(userId).items);
  // Listeye henüz inmemiş, bu cihaza düşmüş bildirimler
  const [pushes, setPushes] = useState<PushSeen[]>([]);
  const loads = useRef(0);
  // Son indirmenin başladığı an: sonraki açılışta bundan sonra düşen bildirimlere bakılır
  const readFrom = useRef(saved(userId).at);
  // Burada okunanlar: o sırada yolda olan eski liste yeniden okunmamış göstermesin
  const readIds = useRef(new Set<string>());
  const readPushes = useRef<PushSeen[]>([]);
  const uid = useRef(userId);
  uid.current = userId;
  const [job] = useState(() => refresher(async live => {
    const me = uid.current, startedAt = Date.now();
    if (!me) return;
    const rows = await fetchInbox(me);
    if (!live() || uid.current !== me) return;
    loads.current++;
    readFrom.current = startedAt;
    // Kaydı inmeden okunan bildirimler: sunucuda hâlâ okunmamışsa şimdi yazılır
    const late = rows.filter(n => !n.read && !readIds.current.has(n.id) && readPushes.current.some(p => isRowOf(n, p) && Date.parse(n.at) < p.at + NEAR)).map(n => n.id);
    if (late.length) { late.forEach(i => readIds.current.add(i)); markInboxRead(late).catch(() => undefined); }
    readPushes.current = [];
    setItems(rows.map(n => (!n.read && readIds.current.has(n.id) ? { ...n, read: true } : n)));
    // Okuma sürerken düşenin kaydı listede olmayabilir
    setPushes(l => l.filter(p => p.at > startedAt));
  }));
  // Okundu yazılınca ve canlı gelince de saklanır: açılışta okunmuş bildirim kırmızı görünmesin
  const [first] = useState(items);
  useEffect(() => {
    if (!userId || items === first) return;
    try { localStorage.setItem(keyOf(userId), JSON.stringify({ at: readFrom.current || Date.now(), items })); } catch { /* yer yoksa ağdan gelir */ }
  }, [items, userId, first]);
  useEffect(() => {
    if (!userId) return;
    const load = () => {
      job.run();
      const n = loads.current, at = readFrom.current;
      if (at) recentPushes(at).then(l => { if (n === loads.current) setPushes(l); });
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
      });
    const leave = joinLive(ch, onRejoin(job.run));
    return () => { offWake(); leave(); job.stop(); };
  }, [job, userId]);
  const list = useMemo(() => withPushes(items, pushes, p => readPushes.current.some(x => x.at === p.at && x.url === p.url)), [items, pushes]);
  const now = useRef({ list, pushes });
  now.current = { list, pushes };
  const read = useCallback((id?: string) => {
    const { list: all, pushes: waiting } = now.current;
    const hit = all.filter(n => !n.read && (!id || n.id === id));
    if (!hit.length) return;
    const got = hit.filter(n => !n.id.startsWith('push:')).map(n => n.id);
    // Kaydı inmemiş bildirim: adresinden okundu yazılır, kaydı inince de okunmuş sayılır
    const wait = waiting.filter(p => hit.some(n => n.id.startsWith('push:') && bare(n.url) === bare(p.url) && (isChat(p.url) || n.title === p.title)));
    got.forEach(i => readIds.current.add(i));
    readPushes.current = [...readPushes.current, ...wait];
    if (!id || got.length) markInboxRead(id ? got : undefined).catch(() => undefined);
    else [...new Set(wait.map(p => p.url))].forEach(markNotifOpened);
    if (got.length) setItems(l => l.map(n => (got.includes(n.id) ? { ...n, read: true } : n)));
    if (wait.length) setPushes(l => [...l]);
  }, []);
  return { items: list, unread: list.filter(n => !n.read).length, refresh: job.run, read };
}
