/**
 * İş üzerinden soru-cevap (tablo job_messages): talep, bağlı teklif ve bağlı siparişler aynı konuşmayı paylaşır.
 * Kime gideceğini, bağlı kayıtları, bildirimi ve hatırlatmayı veritabanı yapar (20261223090000_job_messages.sql).
 * Veri kullanımı: açılışta tek sorgu (cevap bekleyen sorular + son 14 gün, en fazla 200), sonra canlı güncelleme;
 * eski mesajlar yalnız o konuşma açılınca, oturumda bir kez.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabase';
import { closeChatNotification } from './push';
import { typingDone } from './typing';
import { useLiveList } from './liveList';
import { joinLive, onRejoin, onWake, shownNotifications } from './wake';
import { isFresh, listLoaded, useFirstIds } from './firstCounts';
import { uploadFile, type ReqFile } from './requests';

export type JobSrc = 'talep' | 'teklif' | 'siparis';
export const SRC_LABEL: Record<JobSrc, string> = { talep: 'Talep', teklif: 'Teklif', siparis: 'Sipariş' };

export interface JobMessage {
  id: string; thread: string; requestId?: string | null; quoteId?: string | null; purchaseId?: string | null;
  title: string; src: JobSrc; body: string; file?: ReqFile | null; item?: string | null;
  isQuestion: boolean; qkind?: string | null; replyTo?: string | null; due?: string | null;
  toUser?: string | null; toName?: string | null; createdBy: string; authorName: string;
  createdAt: string; updatedAt: string; readAt?: string | null; doneAt?: string | null; deletedAt?: string | null;
  deliveredAt?: string | null; editedAt?: string | null;
  /** Yalnız bu cihazda: gönderiliyor / gönderilemedi */
  local?: 'gidiyor' | 'hata';
}
/** Müşteri konusu quoteId 'cari:<müşteri id>', işe bağlı olmayan konu 'genel:<uuid>' olarak saklanır */
export const cariId = (quoteId?: string | null) => (quoteId?.startsWith('cari:') ? quoteId.slice(5) : null);
export const isGenel = (quoteId?: string | null) => !!quoteId?.startsWith('genel:');
export const srcLabel = (m: Pick<JobMessage, 'src' | 'quoteId'>) => (cariId(m.quoteId) ? 'Müşteri' : isGenel(m.quoteId) ? 'Genel' : SRC_LABEL[m.src]);
/** Konuşmanın bağlı olduğu iş: bilinen kimlikler verilir, biri yeter */
export interface JobRef { requestId?: string | null; quoteId?: string | null; purchaseId?: string | null; src: JobSrc }

type Row = Record<string, any>;
const fromRow = (r: Row): JobMessage => ({
  id: r.id, thread: r.quote_id || r.request_id || r.purchase_id, requestId: r.request_id, quoteId: r.quote_id, purchaseId: r.purchase_id, title: r.title || '', src: r.src, body: r.body,
  file: r.file, item: r.item, isQuestion: !!r.is_question, qkind: r.qkind, replyTo: r.reply_to, due: r.due, toUser: r.to_user, toName: r.to_name,
  createdBy: r.created_by, authorName: r.author_name || 'Ekip', createdAt: r.created_at, updatedAt: r.updated_at, readAt: r.read_at, doneAt: r.done_at, deletedAt: r.deleted_at, deliveredAt: r.delivered_at, editedAt: r.edited_at,
});
const must = <T,>(res: { data: T; error: { message: string } | null }): T => { if (res.error) throw new Error(res.error.message); return res.data; };
const table = () => supabase.from('job_messages');

const FIRST = 200;
const fetchAll = async () => {
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  const open = 'and(is_question.eq.true,done_at.is.null),and(quote_id.like."genel:*",done_at.is.null)';
  const rows = (must(await table().select('*').is('deleted_at', null).or(`created_at.gte.${since},${open}`).order('created_at', { ascending: false }).limit(FIRST)) || []).map(fromRow);
  if (rows.length < FIRST) return rows;
  // Yoğun dönem: sınırın dışında kalan eski açık sorular kaybolmasın (yalnız sınır dolunca ikinci sorgu)
  return [...rows, ...(must(await table().select('*').is('deleted_at', null).or(open).lt('created_at', rows[rows.length - 1].createdAt).order('created_at', { ascending: false }).limit(FIRST)) || []).map(fromRow)];
};
const fetchSince = async (iso: string) => (must(await table().select('*').gt('updated_at', iso).order('updated_at').limit(200)) || []).map(fromRow);
const fetchOne = async (id: string) => { const d = must(await table().select('*').eq('id', id).maybeSingle()); return d ? fromRow(d) : null; };
/** Bir işin tüm mesajları (kimlikler uuid / teklif id; süzgece yazılmadan önce denetlenir) */
const fetchJob = async (j: JobRef) => {
  const safe = (v?: string | null) => (v && /^[\w.:-]+$/.test(v) ? v : null);
  const uuid = (v?: string | null) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  const or = [safe(j.quoteId) && `quote_id.eq.${j.quoteId}`, uuid(j.requestId) && `request_id.eq.${j.requestId}`, uuid(j.purchaseId) && `purchase_id.eq.${j.purchaseId}`].filter(Boolean).join(',');
  return or ? (must(await table().select('*').is('deleted_at', null).or(or).order('created_at', { ascending: false }).limit(300)) || []).map(fromRow) : [];
};
/** Önceki konuşmalar: verilen tarihten eskiler (100'er) */
const fetchOlder = async (before: string) => (must(await table().select('*').lt('created_at', before).order('created_at', { ascending: false }).limit(100)) || []).map(fromRow);
/** Canlı gelen satır doğrudan kullanılır (ayrıca sorgu yok); büyük metin eksik geldiyse tek kayıt çekilir */
const subscribe = (onChange: (id: string) => void, onRow: (m: JobMessage) => void, onGone: (id: string) => void, rejoined: () => void) => {
  const ch = supabase.channel('enyap-job-messages')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'job_messages' }, (p: any) => (p.eventType === 'DELETE' ? onGone(p.old?.id) : p.new?.id && p.new.body && p.new.created_by && !p.errors?.length ? onRow(fromRow(p.new)) : onChange(p.new?.id || p.old?.id)));
  return joinLive(ch, onRejoin(rejoined));
};

export interface NewMessage { body: string; item?: string; isQuestion?: boolean; qkind?: string; replyTo?: string; due?: string; file?: File }

export interface JobChatValue {
  meId: string;
  /** İşin mesajları, eskiden yeniye */
  of: (j: JobRef) => JobMessage[];
  threads: Thread[];
  /** Cevap ya da okunma bekleyen konuşma sayısı (menüdeki kırmızı sayı) */
  badge: number;
  /** Mesajlar indi mi (inene kadar badge son bilinenden) */
  ready: boolean;
  /** Cevabını benim vermem gereken soru sayısı */
  waiting: number;
  load: (j: JobRef) => Promise<void>;
  /** Daha eski mesajları getirir; kalmadıysa false */
  loadOlder: () => Promise<boolean>;
  send: (j: JobRef, m: NewMessage) => Promise<JobMessage>;
  /** Yazı mesajı hemen ekrana düşer, arkadan gönderilir; gönderilemezse balonda "Tekrar dene" */
  say: (j: JobRef, m: Omit<NewMessage, 'file'>) => JobMessage;
  retry: (id: string) => void;
  edit: (id: string, body: string) => Promise<void>;
  markRead: (thread: string) => void;
  close: (id: string) => Promise<void>;
  /** İş konuşmasını (verilen mesaja kadar) kapatır: Mesajlar'da Önceki'ye geçer */
  closeThread: (thread: string, until: string) => Promise<void>;
  /** Yalnız yöneticide: mesajı ya da bütün konuşmayı siler (kuralı sunucu denetler) */
  remove?: (x: { id: string } | { thread: string }) => Promise<void>;
  /** Yalnız yöneticide: Sohbet kartının tamamını tek istekte siler */
  removeTalk?: (msgs: JobMessage[]) => Promise<void>;
  /** Yalnız yöneticide: açık sohbeti (verilen mesaja kadar) kapatır */
  closeTalk?: (until: string) => Promise<void>;
  refresh: () => void;
  /** Bildirimden gelinen konuşma: Mesajlar'da öne getirilir (bir kez kullanılır) */
  focus: string | null;
  clearFocus: () => void;
}
export const JobChatContext = createContext<JobChatValue | null>(null);
export const useJobChat = () => useContext(JobChatContext);

export interface Thread { key: string; title: string; msgs: JobMessage[]; last: JobMessage; ask: JobMessage[]; wait: JobMessage[]; got: JobMessage[]; unread: number }

/** Revize kaydı (veritabanı yazar): cevapla değil, teklif düzeltilince kapanır; soru sayılarına girmez */
export const isRevise = (m: JobMessage) => m.qkind === 'revize';
export const openRevise = (l: JobMessage[]) => l.find(m => isRevise(m) && m.isQuestion && !m.doneAt);
/** Yazılan takipli soru mu: "?" geçer ve yanında yazı vardır (tek başına "?" dürtmedir, düz mesaj gider) */
export const asksSomething = (b: string) => b.includes('?') && /[\p{L}\p{N}]/u.test(b);
/** Açık soru: buna yazılan cevaptır (revize hariç) */
export const isOpenQ = (m?: JobMessage | null) => !!m && m.isQuestion && !m.doneAt && !isRevise(m);
/** Kendi mesajım düzenlenebilir mi (kuralı sunucu da denetler): hazır soru, revize, kapanmış soru ve onaylanmış termin düzenlenmez */
export const canEditMsg = (m: JobMessage, q?: JobMessage) => !m.qkind && !m.doneAt && !(q?.qkind === 'termin' && q.doneAt);
/** Soruya yazılan son söz: karşı taraftansa "Cevap geldi" (kapatmaya soran karar verir), soransa ("Hâlâ bekliyorum") yeniden cevap bekler */
export const lastReply = (l: JobMessage[], q: JobMessage) => { for (let i = l.length - 1; i >= 0; i--) if (l[i].replyTo === q.id) return l[i]; return undefined; };
export const isAnswered = (l: JobMessage[], q: JobMessage) => { const r = lastReply(l, q); return !!r && r.createdBy !== q.createdBy; };
/** Cevabı gelmiş, "Tamam, bitti" demem beklenen sorularım */
export const openGot = (l: JobMessage[], me: string) => l.filter(m => m.isQuestion && !m.doneAt && !isRevise(m) && m.createdBy === me && isAnswered(l, m));
/** Bana sorulan açık sorular (ask) ve benim cevap beklediklerim (wait) */
export const openAsk = (l: JobMessage[], me: string) => l.filter(m => m.isQuestion && !m.doneAt && !isRevise(m) && m.createdBy !== me && (!m.toUser || m.toUser === me) && !isAnswered(l, m));
export const openWait = (l: JobMessage[], me: string) => l.filter(m => m.isQuestion && !m.doneAt && !isRevise(m) && m.createdBy === me && !isAnswered(l, m));
/** Konuşma bitti mi: son mesaj kapatılmış ya da ondan sonra bir soru "Tamam, bitti" ile kapanmış.
 *  Kendiliğinden kapananlar (ne_zaman, revize) araya yazılmış başka mesajı bitirmez. */
export const isSettled = (l: JobMessage[]) => {
  const last = l[l.length - 1];
  if (!last || last.doneAt) return true;
  const at = Date.parse(last.createdAt);
  return l.some(q => q.isQuestion && !!q.doneAt && Date.parse(q.doneAt) >= at
    && (q.qkind === 'ne_zaman' ? last.replyTo === q.id : isRevise(q) ? isRevise(last) : true));
};
/** İşin son termini: kalemsiz "Termin ne?" sorusunun en yeni cevabı (süre yazılmış ya da soran "Tamam, bitti" demiş; "bakıyorum" termin sayılmaz) */
export const lastTermin = (l: JobMessage[]) => {
  const q = new Map(l.filter(m => m.qkind === 'termin' && !m.item).map(m => [m.id, m]));
  return [...l].reverse().find(m => { const x = m.replyTo && q.get(m.replyTo); return !!x && m.createdBy !== x.createdBy && (!!m.due || (!!x.doneAt && lastReply(l.filter(y => y.createdAt <= x.doneAt!), x) === m)); }) || null;
};

const chatOfPush = (p: { url: string }) => new URLSearchParams(p.url.split('?')[1] || '').get('open-chat');

/** Ekranda duran sohbet bildirimleri (mesaj kimliği taşıyanlar) */
const chatNotifs = async () => (await shownNotifications()).flatMap(n => {
  const p = new URLSearchParams(n.url.split('?')[1] || ''), thread = p.get('open-chat'), id = p.get('m');
  return thread && id ? [{ ...n, thread, id }] : [];
});
/** Cihazdaki son bilgi: sohbet en son ne zaman indi ve o an hangi mesajlar okunmamıştı */
const knownKey = (me: string) => `enyap-chat-known-${me}`;
const known = (me: string): { at: number; unread: string[] } | null => {
  try { const v = JSON.parse(localStorage.getItem(knownKey(me)) || 'null'); return v?.at && Array.isArray(v.unread) ? v : null; } catch { return null; }
};

export function useJobChatStore(meId: string, enabled: boolean, isAdmin = false): JobChatValue & { setFocus: (t: string | null) => void } {
  const [map, setMap] = useState<Map<string, JobMessage>>(() => new Map());
  const mapRef = useRef(map);
  mapRef.current = map;
  const [focus, setFocus] = useState<string | null>(null);
  const loaded = useRef(new Set<string>());
  const reads = useRef(0);
  const [ready, setReady] = useState(!enabled);
  const readAt = useRef(0);
  const [shown, setShown] = useState<{ thread: string; id: string }[]>([]);
  const readHere = useRef(new Set<string>());
  const put = useCallback((rows: JobMessage[]) => setMap(m => {
    // Geç gelen eski hâl yeniyi ezmesin; burada okunan mesaj "ulaştı" kaydıyla yeniden okunmamış olmasın; aynısı gelirse çizim olmasın
    const fresh = rows.filter(r => !m.has(r.id) || m.get(r.id)!.updatedAt <= r.updatedAt)
      .map(r => (!r.readAt && readHere.current.has(r.id) ? { ...r, readAt: m.get(r.id)?.readAt || r.updatedAt } : r))
      .filter(r => { const o = m.get(r.id); return !o || JSON.stringify(o) !== JSON.stringify(r); });
    if (!fresh.length) return m;
    const n = new Map(m); fresh.forEach(r => n.set(r.id, r)); return n;
  }), []);
  // "Daha eskileri getir" buradan sürer: ilk liste sınıra takıldıysa son gelen mesajdan, takılmadıysa 14 gün öncesinden
  const oldest = useRef<string | null>(null);
  // Cihazdaki son hâlinden gösterilen mesajlar: ilk okumada gelmeyen (silinmiş ya da eskimiş) listeden çıkar
  const kept = useRef(new Set<string>());
  const keepRows = useMemo(() => [...map.values()].filter(m => !m.local && !m.deletedAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, FIRST), [map]);
  // Silinen mesajın boş kaydı da kaldırıldı (gece temizliği): sorgu yapmadan bellekten çıkar
  const gone = (id?: string) => { if (id) setMap(m => { if (!m.has(id)) return m; const n = new Map(m); n.delete(id); return n; }); };
  const refresh = useLiveList<JobMessage>(enabled, { all: fetchAll, since: fetchSince, one: fetchOne, subscribe: (f, rejoined) => subscribe(f, m => { if (m.deletedAt) closeChatNotification(m.thread).catch(() => undefined); if (Date.now() - Date.parse(m.createdAt) < 10000 && m.updatedAt === m.createdAt) typingDone(m.createdBy); put([m]); }, gone, rejoined),
    reloadAfterGap: true,
    setAll: (rows, again) => {
      // Uzun aradan sonra bellektekiler atılır (arada silinip kaydı kalkan mesaj ekranda kalmasın); gönderilmeyi bekleyenler durur
      if (again) { loaded.current.clear(); oldest.current = null; setMap(m => new Map([...m].filter(([, x]) => x.local))); }
      if (rows.length >= FIRST) oldest.current = rows[FIRST - 1].createdAt;
      const now = new Set(rows.map(r => r.id)), old = [...kept.current].filter(id => !now.has(id));
      kept.current.clear();
      if (old.length) setMap(m => { const n = new Map(m); old.forEach(id => n.delete(id)); return n; });
      put(rows);
    }, upsert: r => put([r]), done: at => { listLoaded('messages', at); reads.current++; setReady(true); readAt.current = Date.now(); sweepSoon(); setShown(s => (s.length ? [] : s)); },
    kept: { name: 'messages', owner: meId, rows: keepRows, seed: rows => { rows.forEach(r => { if (!mapRef.current.has(r.id)) kept.current.add(r.id); }); put(rows); } } });
  // Ekranda bildirimi duran ama mesajı henüz inmemiş konuşmalar: kırmızı sayı ağı beklemez.
  // Yalnız son indirmeden sonra gelen ya da o an okunmamış olan sayılır (okunmuş mesajın asılı kalan bildirimi sayılmaz)
  useEffect(() => {
    if (!enabled) return;
    const look = () => {
      const n = reads.current;
      const k = known(meId);
      if (k) chatNotifs().then(l => {
        const ids = l.filter(x => x.at > k.at || k.unread.includes(x.id)).map(x => ({ thread: x.thread, id: x.id }));
        if (ids.length && n === reads.current) setShown(ids);
      });
    };
    look();
    return onWake(look);
  }, [enabled, meId]);
  // Okunmuş ya da silinmiş mesajın bildirimi ekrandan kalkar (başka cihazda okunmuş, ya da konuşma açıkken okunduktan sonra düşmüş olabilir)
  const sweepTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  function sweepSoon() {
    clearTimeout(sweepTimer.current);
    sweepTimer.current = setTimeout(() => {
      if (!readAt.current) return;
      const now = mapRef.current;
      const unread = [...now.values()].filter(m => m.toUser === meId && !m.readAt && !m.deletedAt).map(m => m.id);
      try { localStorage.setItem(knownKey(meId), JSON.stringify({ at: readAt.current, unread })); } catch { /* yer yoksa sayı ağdan gelir */ }
      // Listede olmayan mesaj silinmiştir; listenin kapsamadığı eskiler ve son okumadan sonra düşenler ellenmez
      const from = oldest.current ? Date.parse(oldest.current) : Date.now() - 13 * 86400000;
      chatNotifs().then(l => l.forEach(n => {
        const m = now.get(n.id);
        if (m ? !!m.deletedAt || (m.toUser === meId && !!m.readAt) : n.at > from && n.at < readAt.current - 60_000) n.close();
      }));
    }, 1500);
  }
  useEffect(() => { if (enabled) sweepSoon(); }, [map, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!enabled || !('serviceWorker' in navigator)) return;
    const onPush = (e: MessageEvent) => { if (e.data?.type === 'push') sweepSoon(); };
    navigator.serviceWorker.addEventListener('message', onPush);
    return () => { navigator.serviceWorker.removeEventListener('message', onPush); clearTimeout(sweepTimer.current); };
  }, [enabled, meId]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => [...map.values()].filter(m => !m.deletedAt).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [map]);
  const idx = useMemo(() => {
    const by = new Map<string, JobMessage[]>();
    for (const m of list) for (const k of [m.quoteId && `q${m.quoteId}`, m.requestId && `r${m.requestId}`, m.purchaseId && `p${m.purchaseId}`]) if (k) { const l = by.get(k); if (l) l.push(m); else by.set(k, [m]); }
    return by;
  }, [list]);
  const of = useCallback((j: JobRef) => (j.quoteId && idx.get(`q${j.quoteId}`)) || (j.requestId && idx.get(`r${j.requestId}`)) || (j.purchaseId && idx.get(`p${j.purchaseId}`)) || [], [idx]);
  const threads = useMemo(() => {
    const by = new Map<string, JobMessage[]>();
    for (const m of list) { const l = by.get(m.thread); if (l) l.push(m); else by.set(m.thread, [m]); }
    return [...by.entries()].map(([key, msgs]): Thread => {
      const last = msgs[msgs.length - 1];
      return { key, title: last.title, msgs, last, ask: openAsk(msgs, meId), wait: openWait(msgs, meId), got: openGot(msgs, meId), unread: msgs.filter(m => m.toUser === meId && !m.readAt).length };
    }).sort((a, b) => b.last.createdAt.localeCompare(a.last.createdAt));
  }, [list, meId]);

  const load = useCallback(async (j: JobRef) => {
    const k = `${j.quoteId || ''}|${j.requestId || ''}|${j.purchaseId || ''}`;
    if (loaded.current.has(k)) return;
    loaded.current.add(k);
    try { const rows = await fetchJob(j); rows.forEach(r => kept.current.delete(r.id)); put(rows); } catch (e) { loaded.current.delete(k); throw e; }
  }, [put]);
  const send = useCallback(async (j: JobRef, m: NewMessage) => {
    const file = m.file ? await uploadFile('chat', m.file) : null;
    const row = must(await table().insert({
      request_id: j.requestId || null, quote_id: (j.quoteId === 'genel:yeni' ? `genel:${crypto.randomUUID()}` : j.quoteId) || null, purchase_id: j.purchaseId || null, src: j.src, body: m.body, file,
      item: m.item || null, is_question: !!m.isQuestion, qkind: m.qkind || null, reply_to: m.replyTo || null, due: m.due || null,
    }).select('*').single());
    const sent = fromRow(row);
    put([sent]);
    return sent;
  }, [put]);
  // Mesajlar sırayla gider (peş peşe yazılanların yeri karışmasın)
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const post = useCallback((m: JobMessage) => {
    queue.current = queue.current.then(async () => {
      // Yanıtsız kalan istek arkadaki mesajları bekletmesin (kaydolduysa tekrar denemede 23505 döner, çift olmaz)
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
      try {
        const res = await table().insert({
          id: m.id, request_id: m.requestId || null, quote_id: m.quoteId || null, purchase_id: m.purchaseId || null, src: m.src, body: m.body, item: m.item || null,
          is_question: m.isQuestion, qkind: m.qkind || null, reply_to: m.replyTo || null, due: m.due || null,
        }).select('*').abortSignal(ctl.signal).single();
        // 23505: önceki denemede kaydolmuş, yalnız cevabı gelmemiş
        const row = res.error?.code === '23505' ? await fetchOne(m.id) : fromRow(must(res));
        if (row) put([row]);
      } catch { setMap(old => { const x = old.get(m.id); return x?.local ? new Map(old).set(m.id, { ...x, local: 'hata' }) : old; }); } finally { clearTimeout(timer); }
    });
  }, [put]);
  const say = useCallback((j: JobRef, x: Omit<NewMessage, 'file'>) => {
    const quoteId = j.quoteId === 'genel:yeni' ? `genel:${crypto.randomUUID()}` : j.quoteId || null, thread = (quoteId || j.requestId || j.purchaseId)!;
    // Telefon saati geri kalsa da en alta düşsün; updatedAt boş: sunucudan gelen kayıt her zaman yerine geçer
    let t = Date.now();
    mapRef.current.forEach(m => { if (m.thread === thread || (isGenel(quoteId) && isGenel(m.quoteId))) t = Math.max(t, Date.parse(m.createdAt) + 1); });
    const m: JobMessage = { id: crypto.randomUUID(), thread, quoteId, requestId: j.requestId, purchaseId: j.purchaseId, title: [...mapRef.current.values()].find(m => m.thread === thread)?.title || '', src: j.src, body: x.body, item: x.item, isQuestion: !!x.isQuestion, qkind: x.qkind, replyTo: x.replyTo, due: x.due, createdBy: meId, authorName: '', createdAt: new Date(t).toISOString(), updatedAt: '', local: 'gidiyor' };
    put([m]); post(m);
    return m;
  }, [meId, put, post]);
  const retry = useCallback((id: string) => {
    const m = mapRef.current.get(id);
    if (!m?.local) return;
    setMap(old => new Map(old).set(id, { ...m, local: 'gidiyor' })); post(m);
  }, [post]);
  const edit = useCallback(async (id: string, body: string) => { put([fromRow(must(await supabase.rpc('job_message_edit', { p_id: id, p_body: body })) as Row)]); }, [put]);
  // Bana gelenler bu cihaza ulaştı: karşıda çift tik (toplu, tek istek)
  const arrived = useRef(new Set<string>());
  useEffect(() => {
    if (!list.some(m => m.toUser === meId && !m.deliveredAt && !m.readAt && !arrived.current.has(m.id))) return;
    const t = setTimeout(() => {
      // Bu arada okunduysa ayrıca yazmaya gerek yok
      const ids = [...mapRef.current.values()].filter(m => m.toUser === meId && !m.deliveredAt && !m.readAt && !arrived.current.has(m.id)).map(m => m.id);
      if (!ids.length) return;
      ids.forEach(i => arrived.current.add(i));
      supabase.rpc('job_messages_delivered').then(r => { if (r.error) ids.forEach(i => arrived.current.delete(i)); }, () => ids.forEach(i => arrived.current.delete(i)));
    }, 400);
    return () => clearTimeout(t);
  }, [list, meId]);
  const loadOlder = useCallback(async () => {
    // İlk sayfa 14 günden başlar: açık eski soru tek başına bellekte olabilir, arası atlanmasın
    const rows = await fetchOlder(oldest.current || new Date(Date.now() - 14 * 86400000).toISOString());
    if (rows.length) { oldest.current = rows[rows.length - 1].createdAt; put(rows); }
    return rows.length === 100;
  }, [put]);
  const markRead = useCallback((thread: string) => {
    const at = new Date().toISOString();
    setMap(old => { const n = new Map(old); old.forEach(m => { if (m.thread === thread && m.toUser === meId && !m.readAt) n.set(m.id, { ...m, readAt: at }); }); return n; });
    closeChatNotification(thread).catch(() => undefined);
    const ids = [...mapRef.current.values()].filter(m => m.thread === thread && m.toUser === meId && !m.readAt).map(m => m.id);
    ids.forEach(i => readHere.current.add(i));
    // Sunucuya yazılamadıysa sonraki okumada yeniden okunmamış görünür ve tekrar denenir
    const undo = () => ids.forEach(i => readHere.current.delete(i));
    supabase.rpc('job_thread_read', { p_thread: thread }).then(r => { if (r.error) undo(); }, undo);
  }, [meId]);
  const close = useCallback(async (id: string) => {
    must(await supabase.rpc('job_question_close', { p_id: id }));
    setMap(old => { const q = old.get(id); return q ? new Map(old).set(id, { ...q, doneAt: new Date().toISOString() }) : old; });
  }, []);
  const closeThread = useCallback(async (thread: string, until: string) => {
    const at = must(await supabase.rpc('job_thread_close', { p_thread: thread, p_until: until })) as string;
    setMap(old => { const n = new Map(old); old.forEach(m => { if (m.thread === thread && !m.isQuestion && !m.doneAt && !m.deletedAt && m.createdAt <= until) n.set(m.id, { ...m, doneAt: at }); }); return n; });
  }, []);
  const removeRow = useCallback(async (x: { id: string } | { thread: string }) => {
    must(await supabase.rpc('job_messages_remove', 'id' in x ? { p_id: x.id } : { p_thread: x.thread }));
    const at = new Date().toISOString();
    setMap(old => { const n = new Map(old); old.forEach(m => { if ('id' in x ? m.id === x.id : m.thread === x.thread) n.set(m.id, { ...m, deletedAt: at }); }); return n; });
  }, []);
  const removeTalkRows = useCallback(async (msgs: JobMessage[]) => {
    const last = [...msgs].reverse().find(m => !m.local);
    if (last) must(await supabase.rpc('job_talk_remove', { p_last: last.id }));
    const at = new Date().toISOString(), ids = new Set(msgs.map(m => m.id));
    setMap(old => { const n = new Map(old); old.forEach(m => { if (ids.has(m.id)) n.set(m.id, { ...m, deletedAt: at }); }); return n; });
  }, []);
  const closeRow = useCallback(async (until: string) => {
    const at = must(await supabase.rpc('job_talk_close', { p_until: until })) as string;
    setMap(old => { const n = new Map(old); old.forEach(m => { if (isGenel(m.quoteId) && !m.doneAt && !m.deletedAt && m.createdAt <= until) n.set(m.id, { ...m, doneAt: at }); }); return n; });
  }, []);
  const closeTalk = isAdmin ? closeRow : undefined;
  const remove = isAdmin ? removeRow : undefined, removeTalk = isAdmin ? removeTalkRows : undefined;
  const clearFocus = useCallback(() => setFocus(null), []);
  const waiting = threads.reduce((t, x) => t + x.ask.length, 0);
  // Açılışta mesajlar inene kadar son bilinen + kapalıyken bildirimi düşen konuşmalar
  const inMemory = useMemo(() => { const s = new Map(threads.map(t => [t.key, t.last.createdAt])); return (k: string, at?: number) => isFresh(s.get(k), at); }, [threads]);
  const red = new Set(useFirstIds(meId, 'messages', 'messages', ready && enabled, threads.filter(t => t.ask.length || t.unread).map(t => t.key), inMemory, chatOfPush));
  shown.forEach(x => { if (!map.has(x.id)) red.add(x.thread); });
  const badge = red.size;
  return useMemo(() => ({ meId, of, threads, badge, waiting, ready, load, loadOlder, send, say, retry, edit, markRead, close, closeThread, remove, removeTalk, closeTalk, refresh, focus, clearFocus, setFocus }), [meId, of, threads, badge, waiting, ready, load, loadOlder, send, say, retry, edit, markRead, close, closeThread, remove, removeTalk, closeTalk, refresh, focus, clearFocus]);
}
