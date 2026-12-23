/**
 * Mesajlar: bütün işlerin soru-cevabı tek sayfada; konu seçilmeden yazılanlar tek "Sohbet" kartında. Her konu (talep, teklif, sipariş, müşteri) kendi başlığıyla aynı akışta durur;
 * aşağıdan konu seçilip sorulur, sohbetten revize istenir. Soran "Tamam, bitti" deyince konu "Önceki konuşmalar"a geçer.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Building2, Check, ChevronDown, ExternalLink, FileText, Inbox, MessageCircle, PencilLine, Plus, Search, Trash2, Truck, X } from 'lucide-react';
import type { Customer, Quote } from '../types';
import { isHeld, type QuoteRequest } from '../lib/requests';
import type { PurchaseOrder } from '../lib/purchases';
import { quoteNo } from '../lib/quoteRules';
import { trMoney } from '../lib/num';
import { type JobMessage, type JobRef, type Thread, cariId, isGenel, openRevise, useJobChat } from '../lib/jobChat';
import { Bubble, Composer, RemoveAsk, at, pill } from './JobChat';
import { TalkBubble } from './TalkBubble';
import { foldTr } from './TextSuggest';
import { listCard } from './ListUI';
import { RequestPill, isWaSent } from './RequestsPanel';

type Kind = 'talep' | 'teklif' | 'siparis' | 'cari';
const KIND: Record<Kind, { label: string; plural: string; icon: typeof Inbox; tone: string }> = {
  talep: { label: 'Talep', plural: 'Talepler', icon: Inbox, tone: 'bg-violet-50 text-violet-700' },
  teklif: { label: 'Teklif', plural: 'Teklifler', icon: FileText, tone: 'bg-[#EAF5FC] text-[#006DBB]' },
  cari: { label: 'Müşteri', plural: 'Müşteriler', icon: Building2, tone: 'bg-[#E6F7F4] text-[#008F79]' },
  siparis: { label: 'Sipariş', plural: 'Siparişler', icon: Truck, tone: 'bg-amber-50 text-amber-700' },
};
interface Subject { job: JobRef; kind: Kind; title: string; sub: string; req?: QuoteRequest; quote?: Quote; po?: PurchaseOrder; customer?: Customer; items: string[] }

const CUR = { TRY: 'TL', USD: 'USD', EUR: 'EUR' } as const;
const same = (a: JobRef | undefined, b: JobRef) => !!a && ((!!a.quoteId && a.quoteId === b.quoteId) || (!!a.requestId && a.requestId === b.requestId) || (!!a.purchaseId && a.purchaseId === b.purchaseId && !a.quoteId && !b.quoteId));
const byNew = (a: { createdAt: string }, b: { createdAt: string }) => b.createdAt.localeCompare(a.createdAt);

export const MessagesPanel: React.FC<{
  requests: QuoteRequest[]; quotes: Quote[]; customers: Customer[]; purchases: PurchaseOrder[]; meId: string; isAdmin: boolean; canEdit: boolean;
  onOpenRequest: (r: QuoteRequest) => void; onOpenQuote: (id: string) => void; onOpenPurchase: (id: string) => void; onOpenCustomer?: (name: string) => void;
  onRevise: (r: QuoteRequest, note: string) => Promise<void>; onApprove: (r: QuoteRequest) => Promise<void>; onFixQuote: (id: string) => void;
}> = ({ requests, quotes, customers, purchases, meId, isAdmin, canEdit, onOpenRequest, onOpenQuote, onOpenPurchase, onOpenCustomer, onRevise, onApprove, onFixQuote }) => {
  const chat = useJobChat()!;
  const { focus } = chat;
  const threads = useMemo(() => chat.threads.filter(t => !isGenel(t.last.quoteId)), [chat.threads]);
  // İşe bağlı olmayan mesajlar: kapatılmamış olanların hepsi tek "Sohbet" kartı; birlikte kapatılanlar Önceki'de tek kart
  const talks = useMemo(() => {
    const by = new Map<string, JobMessage[]>();
    for (const t of chat.threads) if (isGenel(t.last.quoteId)) for (const m of t.msgs) { const k = m.doneAt || ''; const l = by.get(k); if (l) l.push(m); else by.set(k, [m]); }
    return [...by.entries()].map(([k, l]): Talk => { const msgs = l.sort((x, y) => x.createdAt.localeCompare(y.createdAt)); return { key: k ? `sohbet-${k}` : TALK, msgs, last: msgs[msgs.length - 1] }; });
  }, [chat.threads]);
  const talk = talks.find(t => t.key === TALK);
  const [tab, setTab] = useState<'acik' | 'cevap' | 'eski'>('acik');
  const [subject, setSubject] = useState<Subject | null>(null);
  const [pick, setPick] = useState<Kind | null>(null);
  const [itemPick, setItemPick] = useState(false);
  const [item, setItem] = useState('');
  const [reply, setReply] = useState('');
  const [err, setErr] = useState('');
  const [find, setFind] = useState('');
  const [more, setMore] = useState<'var' | 'yukleniyor' | 'bitti'>('var');
  useEffect(() => { chat.refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const maps = useMemo(() => ({
    q: new Map(quotes.map(x => [x.id, x])), r: new Map(requests.map(x => [x.id, x])),
    rq: new Map(requests.filter(x => x.quoteId && !x.deletedAt).map(x => [x.quoteId!, x])), p: new Map(purchases.map(x => [x.id, x])), c: new Map(customers.map(x => [x.id, x])),
  }), [quotes, requests, purchases, customers]);
  const subjectOf = (job: JobRef, title = ''): Subject => {
    const cid = cariId(job.quoteId);
    if (cid) { const c = maps.c.get(cid); return { job, kind: 'cari', title: c?.name || title, sub: ['Müşteri', c?.city].filter(Boolean).join(' · '), customer: c, items: [] }; }
    const po = job.purchaseId ? maps.p.get(job.purchaseId) : undefined;
    const quote = job.quoteId ? maps.q.get(job.quoteId) : undefined;
    const req = (job.requestId ? maps.r.get(job.requestId) : undefined) || (job.quoteId ? maps.rq.get(job.quoteId) : undefined);
    const full = { ...job, requestId: job.requestId || req?.id, quoteId: job.quoteId || req?.quoteId };
    if (po && job.src === 'siparis') return { job: full, kind: 'siparis', title: po.customerName || po.supplierName, sub: ['Sipariş', po.supplierName, quote && `Teklif ${quoteNo(quote)}`].filter(Boolean).join(' · '), po, quote, req, items: po.items.map(i => `${i.name} · ${i.qty} ${i.unit}`) };
    if (quote) return { job: full, kind: 'teklif', title: quote.customerName, sub: `${quote.quoteNumber === '-' ? 'Excel teklif' : `Teklif ${quoteNo(quote)}`} · ${trMoney(quote.totalAmount)} ${CUR[quote.currency]}`, quote, req, po, items: quote.items.map(i => `${i.productName} · ${i.quantity} ${i.unit}`) };
    if (req) return { job: full, kind: 'talep', title: req.customerName, sub: `Talep · ${(req.note || req.rawText || '').trim().split('\n')[0] || 'dosyalı talep'}`, req, items: [] };
    if (po) return { job: full, kind: 'siparis', title: po.customerName || po.supplierName, sub: `Sipariş · ${po.supplierName}`, po, items: po.items.map(i => `${i.name} · ${i.qty} ${i.unit}`) };
    return { job, kind: job.quoteId ? 'teklif' : job.requestId ? 'talep' : 'siparis', title, sub: '', items: [] };
  };
  const subjOfThread = (t: Thread) => subjectOf({ quoteId: t.last.quoteId, requestId: t.last.requestId, purchaseId: t.last.purchaseId, src: t.last.src }, t.title);

  // Kontrol / revize: talepteki kuralla aynı (yönetici ya da talebi giren, hazırlayan kendisi değilse)
  const canApprove = (r?: QuoteRequest) => !!r && canEdit && (isAdmin || (r.createdBy === meId && r.assignedTo !== meId));
  const toCheck = (s: Subject) => !!s.req && !!s.req.quoteId && s.req.checkState === 'bekliyor' && isHeld(s.req) && canApprove(s.req);
  const canRevise = (s: Subject) => !!s.req?.quoteId && canApprove(s.req) && s.req.checkState !== 'revize' && (isHeld(s.req) || (s.req.status === 'yuklendi' && !!s.quote && s.quote.status !== 'onaylandi' && s.quote.status !== 'iptal'));

  // Açık konu: cevaplanmamış soru, bitmemiş revize ya da okunmamış mesaj. Sayfadayken biten konu gözün önünden kaçmaz,
  // "Kapat"la ya da sayfaya bir sonraki girişte Önceki konuşmalar'a geçer.
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set());
  const [closed, setClosed] = useState<ReadonlyMap<string, string>>(() => new Map());
  const pending = (t: Thread) => t.ask.length > 0 || t.wait.length > 0 || t.unread > 0 || t.msgs.some(m => m.isQuestion && !m.doneAt);
  const keep = (key: string) => { setKept(s => (s.has(key) ? s : new Set(s).add(key))); setClosed(m => { if (!m.has(key)) return m; const n = new Map(m); n.delete(key); return n; }); };
  const rows = threads.map(t => ({ t, s: subjOfThread(t) }));
  const isOpen = ({ t, s }: { t: Thread; s: Subject }) => pending(t) || (closed.get(t.key) !== t.last.id && (kept.has(t.key) || toCheck(s)));
  const pendingKeys = threads.filter(pending).map(t => t.key).join('|');
  useEffect(() => { if (pendingKeys) setKept(s => { const add = pendingKeys.split('|').filter(k => !s.has(k)); return add.length ? new Set([...s, ...add]) : s; }); }, [pendingKeys]);
  const open = rows.filter(isOpen).reverse(), old = rows.filter(x => !isOpen(x)), answer = open.filter(x => x.t.ask.length);
  const ff = foldTr(find.trim());
  const shown = tab === 'acik' ? open : tab === 'cevap' ? answer : old.filter(({ t, s }) => !ff || foldTr(`${s.title} ${s.sub} ${t.msgs.map(m => m.body).join(' ')}`).includes(ff));

  const talkShown = tab === 'cevap' ? [] : talks.filter(t => (tab === 'acik') === (t.key === TALK) && (tab === 'acik' || !ff || foldTr(`sohbet ${t.msgs.map(m => m.body).join(' ')}`).includes(ff)));
  // İş konuları ve sohbet aynı akışta: Açık'ta en yeni altta, Önceki'de en yeni üstte
  const flow = [...shown.map(x => ({ x, talk: undefined, on: x.t.last.createdAt })), ...talkShown.map(t => ({ x: undefined, talk: t, on: t.last.createdAt }))];
  if (talkShown.length) flow.sort((a, b) => (tab === 'eski' ? -1 : 1) * a.on.localeCompare(b.on));

  const sel = subject && rows.find(x => same(subject.job, x.s.job));
  const list = subject ? chat.of(subject.job) : [];
  const live = subject ? sel?.s || subjectOf(subject.job, subject.title) : null;
  const [quote, setQuote] = useState<JobMessage | null>(null);
  const onReply = useCallback((m: JobMessage) => { setSubject(null); setItem(''); setReply(''); setQuote(m); }, []);
  const choose = (s: Subject | null, r = '') => {
    setQuote(null);
    setSubject(s); setItem(''); setReply(r); setErr(''); setPick(null); setItemPick(false);
    if (!s) return;
    const t = threads.find(x => same(s.job, x.last));
    if (t) { keep(t.key); if (tab !== 'eski') setScrollTo(t.key); }
    chat.load(s.job).catch(() => setErr('Eski mesajlar alınamadı; internet bağlantınızı kontrol edin.'));
  };

  // Akış: en yeni altta; yeni mesajda sona iner, bildirimden gelince o konuya gider
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [scrollTo, setScrollTo] = useState<string | null>(null);
  const total = (talk?.msgs.length || 0) + threads.reduce((n, t) => n + t.msgs.length, 0);
  useEffect(() => { const b = box.current; if (b) b.scrollTop = tab === 'eski' ? 0 : b.scrollHeight; atEnd.current = true; }, [tab, total > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sohbete yeni mesaj: akışın sonundaysam sona iner; yukarıda okurken yerinde kalır
  useEffect(() => { const b = box.current; if (b && tab === 'acik' && atEnd.current) b.scrollTop = b.scrollHeight; }, [talk?.last.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Kendi mesajım ya da istediğim revize (talep üzerinden kaydolur, canlı gelir) görünür olsun
  const newest = chat.threads[0]?.last, firstNewest = useRef(newest?.id);
  useEffect(() => { if (newest && newest.id !== firstNewest.current && newest.createdBy === meId) setScrollTo(isGenel(newest.quoteId) ? TALK : newest.thread); }, [newest?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!scrollTo) return;
    const el = box.current?.querySelector(`[data-key="${CSS.escape(scrollTo)}"]`);
    if (el) { el.scrollIntoView({ block: 'end' }); setScrollTo(null); }
  }, [scrollTo, total, tab, kept]);
  useEffect(() => {
    if (!focus) return;
    if (isGenel(focus)) { if (chat.threads.length) { chat.clearFocus(); setTab('acik'); setSubject(null); setScrollTo(TALK); } return; }
    const x = rows.find(({ t }) => t.key === focus || t.msgs.some(m => m.requestId === focus || m.purchaseId === focus));
    if (x) { chat.clearFocus(); setTab('acik'); choose(x.s); }
  }, [focus, total]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sayfa kaydırılmaz: kutu başlıkla alt menü arasını doldurur, yazma kutusu hep görünür
  const wrap = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(200);
  useEffect(() => {
    const f = () => { if (wrap.current) setTop(Math.round(wrap.current.getBoundingClientRect().top + window.scrollY)); };
    f(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f);
  }, []);

  const closeTopic = async (t: Thread) => {
    try { for (const m of [...t.wait, ...t.got]) await chat.close(m.id); setClosed(m => new Map(m).set(t.key, t.last.id)); if (sel?.t.key === t.key) choose(null); }
    catch { setErr('Kapatılamadı, tekrar deneyin.'); }
  };
  const openRecord = (s: Subject) => {
    if (s.kind === 'siparis' && s.po) return () => onOpenPurchase(s.po!.id);
    if (s.quote && s.req && isHeld(s.req)) return () => onOpenRequest(s.req!);
    if (s.quote) return () => onOpenQuote(s.quote!.id);
    if (s.req) return () => onOpenRequest(s.req!);
    if (s.customer && onOpenCustomer) return () => onOpenCustomer(s.customer!.name);
    return undefined;
  };
  // Seçili işte revize: talebe bağlı teklifte talep revizeye döner; doğrudan teklifte istek soru olarak gider
  const revise = live && live.quote && live.quote.status !== 'iptal' && !openRevise(list) ? (canRevise(live)
    ? { hint: 'Talep "Revize istendi" olur, hazırlayana bildirim gider.', run: async (note: string) => { await onRevise(live.req!, note); chat.refresh(); } }
    : { hint: 'Teklifi hazırlayana düzeltme isteği gider.', run: async (note: string) => { await chat.send(live.job, { body: `Revize edelim: ${note}`, isQuestion: true }); } }) : undefined;

  const tabBtn = (id: typeof tab, label: string, n?: number, red?: boolean) => (
    <button type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
      className={`h-9 px-3 rounded-full text-[13px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap ${tab === id ? 'bg-[#006DBB] text-white' : 'bg-slate-100 text-slate-700'}`}>
      {label}{!!n && <span className={`min-w-5 h-5 px-1.5 rounded-full text-[11px] inline-flex items-center justify-center ${red ? 'bg-rose-600 text-white' : tab === id ? 'bg-white/25' : 'bg-white'}`}>{n}</span>}
    </button>
  );

  const olderBtn = (
    <button type="button" disabled={more === 'yukleniyor'} onClick={() => { setMore('yukleniyor'); chat.loadOlder().then(x => setMore(x ? 'var' : 'bitti'), () => { setMore('var'); setErr('Eski konuşmalar alınamadı.'); }); }}
            className="self-center h-10 px-4 rounded-full bg-white border border-slate-200 text-[13px] font-bold text-[#025295] shrink-0">{more === 'yukleniyor' ? 'Getiriliyor…' : 'Daha eskileri getir'}</button>
  );

  return (
    <div ref={wrap} className={`${listCard} max-w-5xl flex flex-col overflow-hidden [--alt:calc(98px+env(safe-area-inset-bottom,0px))] md:[--alt:24px]`} style={{ height: `max(400px, calc(100dvh - ${top}px - var(--alt)))` }}>
      <div className="shrink-0 px-3 py-2.5 border-b border-slate-100 flex gap-1.5 overflow-x-auto no-scrollbar" role="tablist" aria-label="Konuşmalar">
        {tabBtn('acik', 'Açık', open.length + (talk ? 1 : 0))}
        {tabBtn('cevap', 'Cevap ver', answer.length, true)}
        {tabBtn('eski', 'Önceki konuşmalar')}
      </div>
      {tab === 'eski' && (
        <div className="shrink-0 px-3 pt-2.5 bg-[#F1F6FC]"><div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={find} onChange={e => setFind(e.target.value)} aria-label="Önceki konuşmalarda ara" placeholder="Firma, teklif no ya da mesajda ara…" className="w-full h-10 rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-[16px] sm:text-sm focus:outline-none focus:border-[#006DBB]" />
        </div></div>
      )}
      <div ref={box} onScroll={e => { const b = e.currentTarget; atEnd.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80; }} className="relative flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[#F1F6FC] px-2.5 sm:px-3 py-3 flex flex-col gap-3">
        {!flow.length && (
          <div className="m-auto text-center text-[13px] text-slate-500 px-6 max-w-sm">
            <MessageCircle className="w-9 h-9 mx-auto mb-2 text-slate-300" />
            {tab === 'eski' ? (find ? 'Aramanıza uyan konuşma yok.' : 'Biten konuşmalar burada durur.') : tab === 'cevap' ? 'Sizden cevap bekleyen soru yok.' : 'Açık konu yok. Aşağıdan yazın ya da talep, teklif, müşteri, sipariş seçip sorun.'}
          </div>
        )}
        {flow.map(({ x, talk: k }, i) => {
          const first = i === 0 && tab !== 'eski';
          if (k) return <TalkCard key={k.key} t={k} first={first} old={tab === 'eski'} onError={setErr} onReply={tab === 'acik' ? onReply : undefined} onWrite={subject && tab === 'acik' ? () => { choose(null); setScrollTo(TALK); } : undefined} />;
          const { t, s } = x!;
          return <Topic key={t.key} t={t} s={s} first={first} old={tab === 'eski'} selected={sel?.t.key === t.key} onOpen={openRecord(s)} onError={setErr}
            onSelect={r => choose(s, r)} onClose={tab === 'eski' || openRevise(t.msgs) || toCheck(s) || t.msgs.some(m => m.isQuestion && !m.doneAt && m.createdBy !== meId) ? undefined : () => closeTopic(t)}
            onApprove={toCheck(s) ? () => onApprove(s.req!).catch(e => setErr((e as Error)?.message || 'Olmadı, tekrar deneyin.')) : undefined}
            onFix={openRevise(t.msgs) && s.quote && s.req?.checkState === 'revize' && canEdit && (s.req.assignedTo === meId || isAdmin) ? () => onFixQuote(s.quote!.id) : undefined} />;
        })}
        {tab === 'eski' && more !== 'bitti' && olderBtn}
      </div>
      <div className="shrink-0 bg-white border-t border-slate-200">
        {live ? (
          <div className="px-3 pt-2.5 flex items-center gap-2">
            <KindIcon kind={live.kind} small />
            <div className="flex-1 min-w-0 text-[13px] leading-snug"><b className="break-words">{live.title}</b><span className="text-slate-500"> · {live.sub}</span></div>
            {live.items.length > 0 && !item && <button type="button" onClick={() => setItemPick(true)} className="shrink-0 h-9 px-2.5 rounded-lg border border-[#cfe3f3] text-[12.5px] font-bold text-[#025295]">Kalem seç</button>}
            <button type="button" onClick={() => choose(null)} aria-label="Konuyu bırak" className="w-9 h-9 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 shrink-0"><X className="w-4 h-4" /></button>
          </div>
        ) : (
          <div className="px-3 pt-2.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[12.5px] font-bold text-slate-500 shrink-0 pr-0.5">Konu:</span>
            {(['talep', 'teklif', 'cari', 'siparis'] as const).filter(k => (k !== 'siparis' || purchases.length > 0) && (k !== 'talep' || requests.length > 0)).map(k => {
              const I = KIND[k].icon;
              return <button key={k} type="button" onClick={() => setPick(k)} className={`shrink-0 h-9 px-3 rounded-full text-[13px] font-bold inline-flex items-center gap-1.5 ${KIND[k].tone}`}><I className="w-3.5 h-3.5" />{KIND[k].label}<Plus className="w-3 h-3" /></button>;
            })}
          </div>
        )}
        <Composer job={live?.job || (talk ? { quoteId: talk.last.quoteId, src: 'teklif' } : GENEL)} list={live ? list : []} item={item} setItem={setItem} reply={reply} setReply={setReply} err={err} setErr={setErr} quick={!!live} revise={revise} quote={live ? null : quote} onQuoteClear={() => setQuote(null)}
          placeholder={live ? 'Sorunuzu yazın' : 'Mesaj yazın'}
          onSent={m => { if (tab === 'eski' || (tab === 'cevap' && !m?.replyTo)) setTab('acik'); if (!live || !m) { setScrollTo(TALK); return; } keep(m.thread); setScrollTo(m.thread); if (m.replyTo) setSubject(null); }} />
      </div>
      {pick && <Picker kind={pick} setKind={setPick} data={{ requests, quotes, customers, purchases }} subjectOf={subjectOf} onPick={choose} onClose={() => setPick(null)} />}
      {itemPick && live && (
        <Sheet title="Hangi kalem?" onClose={() => setItemPick(false)}>
          <div className="overflow-y-auto divide-y divide-slate-100 px-2 pb-safe">
            {live.items.map((x, i) => <button key={i} type="button" onClick={() => { setItem(x); setItemPick(false); }} className="w-full text-left px-3 py-3 text-sm break-words hover:bg-slate-50">{x}</button>)}
          </div>
        </Sheet>
      )}
    </div>
  );
};
/** İlk sohbet mesajı: kimliği gönderirken verilir (jobChat.ts); sonrakiler açık sohbetin devamıdır, karşı tarafı sunucu oradan bulur */
const GENEL: JobRef = { quoteId: 'genel:yeni', src: 'teklif' };

const dayLabel = (iso: string) => {
  const d = new Date(iso), n = new Date(), y = new Date(); y.setDate(n.getDate() - 1);
  return d.toDateString() === n.toDateString() ? 'Bugün' : d.toDateString() === y.toDateString() ? 'Dün' : d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric' });
};
const TALK = 'sohbet';
interface Talk { key: string; msgs: JobMessage[]; last: JobMessage }
/** İşe bağlı olmayan yazışma: akışta tek kart, içi WhatsApp gibi düz (konu, durum yok); yönetici kapatana dek açık kalır */
const TalkCard: React.FC<{ t: Talk; first: boolean; old: boolean; onWrite?: () => void; onReply?: (m: JobMessage) => void; onError: (s: string) => void }> = ({ t, first, old, onWrite, onReply, onError }) => {
  const { meId, markRead, remove, closeTalk, edit, retry } = useJobChat()!;
  const [n, setN] = useState(30);
  const [exp, setExp] = useState(false);
  const [del, setDel] = useState(false);
  const el = useRef<HTMLElement>(null);
  const unread = [...new Set(t.msgs.filter(m => m.toUser === meId && !m.readAt).map(m => m.thread))].join('|');
  useEffect(() => {
    if (!unread || !el.current) return;
    let seen = false;
    const f = () => { if (seen && document.visibilityState === 'visible') unread.split('|').forEach(markRead); };
    const io = new IntersectionObserver(e => { seen = e[e.length - 1].isIntersecting; f(); }, { rootMargin: '0px 0px -60px 0px' });
    io.observe(el.current); document.addEventListener('visibilitychange', f);
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', f); };
  }, [unread, markRead]);
  const folded = old && !exp, msgs = t.msgs.slice(-n), byId = useMemo(() => new Map(t.msgs.map(m => [m.id, m])), [t.msgs]);
  const head = <><span className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0"><MessageCircle className="w-4 h-4" /></span>
    <span className="flex-1 min-w-0"><span className="block text-sm font-black text-slate-900">Sohbet</span>
      {old && <span className="block text-[12px] text-slate-500">{at(t.last.createdAt)}</span>}
      {folded && <span className="block text-[13px] text-slate-700 mt-0.5 break-words line-clamp-2">{t.last.createdBy === meId ? 'Siz' : t.last.authorName}: {t.last.body}</span>}</span></>;
  return (
    <section ref={el} data-key={t.key} aria-label="Sohbet" className={`rounded-2xl bg-white border border-slate-200/70 shrink-0 ${first ? 'mt-auto' : ''}`}>
      {old ? <button type="button" aria-expanded={exp} onClick={() => setExp(!exp)} className="w-full text-left flex items-start gap-2.5 px-3 py-2.5">{head}<ChevronDown className={`w-4 h-4 mt-2.5 text-slate-400 shrink-0 ${exp ? 'rotate-180' : ''}`} /></button>
        : <div className="flex items-center gap-2.5 px-3 pt-2.5 pb-1">{head}</div>}
      {!folded && (
        <div className="px-3 pb-3 flex flex-col gap-1.5">
          {t.msgs.length > n && <button type="button" onClick={() => setN(n + 100)} className="self-center text-[12px] font-bold text-[#025295] py-1">Önceki {t.msgs.length - n} mesaj</button>}
          {msgs.map((m, i) => {
            const p = msgs[i - 1], day = dayLabel(m.createdAt), newDay = !p || dayLabel(p.createdAt) !== day;
            return (
              <React.Fragment key={m.id}>
                {newDay && <div className="self-center my-0.5 rounded-full bg-slate-100 px-3 py-1 text-[11.5px] font-bold text-slate-500">{day}</div>}
                <TalkBubble m={m} q={m.replyTo ? byId.get(m.replyTo) : undefined} meId={meId} name={newDay || p.createdBy !== m.createdBy} onReply={onReply} edit={old ? undefined : edit} retry={retry} remove={remove} onError={onError} />
              </React.Fragment>
            );
          })}
          <div className="flex gap-2 flex-wrap justify-end pt-0.5">
            {onWrite && <Act onClick={onWrite} cls="bg-[#EAF5FC] text-[#025295]"><MessageCircle className="w-3.5 h-3.5" />Yaz</Act>}
            {!old && closeTalk && <Act onClick={() => closeTalk(t.last.createdAt).catch(() => onError('Kapatılamadı, tekrar deneyin.'))} cls="bg-slate-100 text-slate-700"><Archive className="w-3.5 h-3.5" />Kapat</Act>}
            {remove && !del && <Act onClick={() => setDel(true)} cls="bg-rose-50 text-rose-700"><Trash2 className="w-3.5 h-3.5" />Konuşmayı sil</Act>}
          </div>
          {del && remove && <RemoveAsk text="Bu sohbetin bütün mesajları herkesten silinsin mi?" onYes={async () => { for (const m of t.msgs) await remove({ id: m.id }); }} onNo={() => setDel(false)} onError={onError} />}
        </div>
      )}
    </section>
  );
};

const KindIcon: React.FC<{ kind: Kind; small?: boolean }> = ({ kind, small }) => {
  const I = KIND[kind].icon;
  return <span className={`${small ? 'w-8 h-8 rounded-lg' : 'w-9 h-9 rounded-xl'} ${KIND[kind].tone} flex items-center justify-center shrink-0`}><I className="w-4 h-4" /></span>;
};

const TAIL = 4;
/** Akıştaki tek konu: başlık + mesajlar */
const Topic: React.FC<{
  t: Thread; s: Subject; first: boolean; old: boolean; selected: boolean; onOpen?: () => void; onError: (s: string) => void;
  onSelect: (reply?: string) => void; onClose?: () => void; onApprove?: () => void; onFix?: () => void;
}> = ({ t, s, first, old, selected, onOpen, onError, onSelect, onClose, onApprove, onFix }) => {
  const { meId, markRead, load, remove } = useJobChat()!;
  const [all, setAll] = useState(false);
  const [exp, setExp] = useState(false);
  const [del, setDel] = useState(false);
  const el = useRef<HTMLElement>(null);
  // Okundu: konu gerçekten ekranda göründüyse
  useEffect(() => {
    if (!t.unread || !el.current) return;
    let seen = false;
    const f = () => { if (seen && document.visibilityState === 'visible') markRead(t.key); };
    const io = new IntersectionObserver(e => { seen = e[e.length - 1].isIntersecting; f(); }, { rootMargin: '0px 0px -60px 0px' });
    io.observe(el.current); document.addEventListener('visibilitychange', f);
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', f); };
  }, [t.unread, t.key, markRead]);
  const rev = openRevise(t.msgs), folded = old && !exp;
  const list = all || exp ? t.msgs : t.msgs.slice(-TAIL), lastMine = [...t.msgs].reverse().find(m => m.createdBy === meId);
  const status = t.ask.length ? <span className={`${pill} bg-rose-600 text-white`}>Cevap ver</span>
    : rev ? <span className={`${pill} bg-rose-100 text-rose-800`}>Revize bekliyor</span>
    : onApprove ? <span className={`${pill} bg-indigo-100 text-indigo-800`}>Kontrol bekliyor</span>
    : t.got.length ? <span className={`${pill} bg-sky-100 text-sky-800`}>Cevap geldi</span>
    : t.wait.length ? <span className={`${pill} bg-amber-100 text-amber-800`}>Cevap bekliyor</span>
    : t.msgs.some(m => m.isQuestion && !m.doneAt) ? <span className={`${pill} bg-slate-100 text-slate-700`}>Cevap yazıldı</span>
    : <span className={`${pill} bg-emerald-100 text-emerald-800`}><Check className="w-3 h-3" />Bitti</span>;
  return (
    <section ref={el} data-key={t.key} className={`rounded-2xl bg-white border shrink-0 ${first ? 'mt-auto' : ''} ${selected ? 'border-[#006DBB] ring-2 ring-[#006DBB]/20' : 'border-slate-200/70'}`}>
      <div className="flex items-start gap-2.5 px-3 pt-2.5 pb-2">
        <KindIcon kind={s.kind} />
        <button type="button" onClick={() => { if (folded) { setExp(true); load(s.job).catch(() => undefined); } else if (old) setExp(false); else onSelect(); }} aria-expanded={old ? exp : undefined} className="flex-1 min-w-0 text-left">
          <span className="flex items-center gap-x-2 gap-y-1 flex-wrap"><span className="text-sm font-black text-slate-900 leading-snug break-words">{s.title}</span>{status}</span>
          <span className="block text-[12px] text-slate-500 break-words">{s.sub}{old ? `${s.sub ? ' · ' : ''}${at(t.last.createdAt)}` : ''}</span>
          {folded && <span className="block text-[13px] text-slate-700 mt-0.5 break-words line-clamp-2">{t.last.createdBy === meId ? 'Siz' : t.last.authorName}: {t.last.body}</span>}
        </button>
        {onOpen && !folded && <button type="button" onClick={onOpen} aria-label={`${KIND[s.kind].label} aç`} title="Kaydı aç" className="w-9 h-9 flex items-center justify-center rounded-lg text-[#025295] hover:bg-slate-100 shrink-0"><ExternalLink className="w-4 h-4" /></button>}
        {old && <ChevronDown className={`w-4 h-4 mt-2.5 text-slate-400 shrink-0 ${exp ? 'rotate-180' : ''}`} />}
      </div>
      {!folded && (
        <div className="px-3 pb-3 flex flex-col gap-2">
          {t.msgs.length > list.length && <button type="button" onClick={() => { setAll(true); load(s.job).catch(() => undefined); }} className="self-center text-[12px] font-bold text-[#025295] py-1">Önceki {t.msgs.length - list.length} mesaj</button>}
          {list.map(m => <Bubble key={m.id} m={m} list={t.msgs} showSeen={m === lastMine} onError={onError} onAnswer={t.ask.includes(m) ? () => onSelect(m.id) : undefined} />)}
          <div className="flex gap-2 flex-wrap justify-end">
            {onFix && <Act onClick={onFix} cls="bg-rose-600 text-white"><PencilLine className="w-3.5 h-3.5" />Teklifi düzelt</Act>}
            {onApprove && <Act onClick={onApprove} cls="bg-emerald-600 text-white"><Check className="w-3.5 h-3.5" />Kontrol ettim</Act>}
            {!selected && <Act onClick={() => onSelect()} cls="bg-[#EAF5FC] text-[#025295]"><MessageCircle className="w-3.5 h-3.5" />Yaz</Act>}
            {onClose && <Act onClick={onClose} cls="bg-slate-100 text-slate-700"><Archive className="w-3.5 h-3.5" />Kapat</Act>}
            {remove && !del && <Act onClick={() => setDel(true)} cls="bg-rose-50 text-rose-700"><Trash2 className="w-3.5 h-3.5" />Konuşmayı sil</Act>}
          </div>
          {del && remove && <RemoveAsk text="Bu konuşmanın bütün mesajları herkesten silinsin mi?" onYes={() => remove({ thread: t.key })} onNo={() => setDel(false)} onError={onError} />}
        </div>
      )}
    </section>
  );
};
const Act: React.FC<{ onClick: () => void; cls: string; children: React.ReactNode }> = ({ onClick, cls, children }) => (
  <button type="button" onClick={onClick} className={`h-9 px-3 rounded-full text-[12.5px] font-bold inline-flex items-center gap-1.5 ${cls}`}>{children}</button>
);

const Sheet: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => (
  <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div role="dialog" aria-label={title} className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-3xl h-[85dvh] sm:h-[70vh] flex flex-col overflow-hidden shadow-2xl">
      <div className="shrink-0 flex items-center px-4 pt-3 pb-1"><h3 className="flex-1 text-base font-black text-slate-900">{title}</h3><button type="button" onClick={onClose} aria-label="Kapat" className="w-10 h-10 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"><X className="w-5 h-5" /></button></div>
      {children}
    </div>
  </div>
);

/** Seçicideki durum sekmeleri (Talepler sayfasıyla aynı mantık); ilki varsayılan */
const FILTERS: Partial<Record<Kind, { id: string; label: string; ok: (s: Subject) => boolean }[]>> = {
  talep: [
    { id: 'acik', label: 'Açık', ok: s => s.req?.status === 'yeni' || s.req?.status === 'hazirlaniyor' },
    { id: 'kontrol', label: 'Kontrol / revize', ok: s => !!s.req && isHeld(s.req) },
    { id: 'gonderilen', label: 'Teklifi yüklenen', ok: s => s.req?.status === 'yuklendi' && s.quote?.status !== 'onaylandi' },
    { id: 'onay', label: 'Onaylanan', ok: s => s.quote?.status === 'onaylandi' },
  ],
  teklif: [
    { id: 'bekleyen', label: 'Bekleyen', ok: s => s.quote?.status !== 'onaylandi' },
    { id: 'onay', label: 'Onaylanan', ok: s => s.quote?.status === 'onaylandi' },
  ],
  siparis: [
    { id: 'acik', label: 'Açık', ok: s => s.po?.status !== 'geldi' },
    { id: 'tamam', label: 'Teslim alınan', ok: s => s.po?.status === 'geldi' },
  ],
};

const rowPill = (kind: Kind, s: Subject) => {
  if (s.quote?.status === 'onaylandi' && kind !== 'siparis') return <span className={`${pill} bg-emerald-100 text-emerald-800`}><Check className="w-3 h-3" />Müşteri onayladı</span>;
  if (kind === 'talep' && s.req) return <RequestPill status={s.req.status} wa={isWaSent(s.req)} check={s.req.checkState} />;
  return null;
};

/** Konu seçici: talep / teklif / müşteri / sipariş; veri bellekten, ek sorgu yok */
const Picker: React.FC<{
  kind: Kind; setKind: (k: Kind) => void; data: { requests: QuoteRequest[]; quotes: Quote[]; customers: Customer[]; purchases: PurchaseOrder[] };
  subjectOf: (j: JobRef, title?: string) => Subject; onPick: (s: Subject) => void; onClose: () => void;
}> = ({ kind, setKind, data, subjectOf, onPick, onClose }) => {
  const [q, setQ] = useState('');
  const [n, setN] = useState(40);
  // Her türün son seçilen sekmesi; '' = varsayılan (ilk sekme)
  const [flt, setFlt] = useState<Partial<Record<Kind, string>>>({});
  const filters = FILTERS[kind] || [], cur = flt[kind] === 'hepsi' ? undefined : filters.find(f => f.id === flt[kind]) || filters[0];
  useEffect(() => setN(40), [q, kind, flt]);
  const all = useMemo((): { s: Subject; hay: string }[] => {
    const mk = (s: Subject, extra = '') => ({ s, hay: foldTr(`${s.title} ${s.sub} ${extra}`) });
    if (kind === 'talep') return data.requests.filter(r => !r.deletedAt && r.status !== 'iptal').sort(byNew).map(r => { const s = subjectOf({ requestId: r.id, quoteId: r.quoteId, src: 'talep' }); return mk({ ...s, kind: 'talep', title: r.customerName, sub: [`Talep · ${(r.note || r.rawText || '').trim().split('\n')[0] || 'dosyalı talep'}`, s.quote && s.quote.quoteNumber !== '-' && `Teklif ${quoteNo(s.quote)}`].filter(Boolean).join(' · ') }); });
    if (kind === 'teklif') return data.quotes.filter(x => x.status !== 'iptal').sort(byNew).map(x => mk(subjectOf({ quoteId: x.id, src: 'teklif' }), x.items.map(i => i.productName).join(' ')));
    if (kind === 'siparis') return data.purchases.filter(p => !p.deletedAt && p.status !== 'iptal').sort(byNew).map(p => mk(subjectOf({ purchaseId: p.id, quoteId: p.quoteId, src: 'siparis' }), p.items.map(i => i.name).join(' ')));
    return [...data.customers].sort((a, b) => a.name.localeCompare(b.name, 'tr')).map(c => mk(subjectOf({ quoteId: `cari:${c.id}`, src: 'teklif' })));
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const words = foldTr(q.trim()).split(/\s+/).filter(Boolean);
  // Sayılar aramaya göre: aranan firma hangi sekmedeyse görünür
  const found = all.filter(x => words.every(w => x.hay.includes(w))), hits = cur ? found.filter(x => cur.ok(x.s)) : found;
  return (
    <Sheet title="Ne hakkında soracaksınız?" onClose={onClose}>
      <div className="shrink-0 px-4 pt-1 pb-2 space-y-2">
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
          {(['talep', 'teklif', 'cari', 'siparis'] as const).map(k => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`shrink-0 h-9 px-3 rounded-full text-[13px] font-bold ${kind === k ? 'bg-[#006DBB] text-white' : 'bg-slate-100 text-slate-700'}`}>{KIND[k].plural}</button>)}
        </div>
        <div className="relative"><Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={e => setQ(e.target.value)} aria-label="Konu ara" placeholder={kind === 'cari' ? 'Firma ara…' : 'Firma, teklif no ya da ürün ara…'} className="w-full h-11 rounded-xl border border-slate-200 pl-9 pr-3 text-[16px] sm:text-sm focus:outline-none focus:border-[#006DBB]" /></div>
        {filters.length > 0 && (
          <div className="flex gap-4 overflow-x-auto no-scrollbar border-b border-slate-200" role="group" aria-label="Durum">
            {[...filters, { id: 'hepsi', label: 'Hepsi', ok: () => true }].map(f => {
              const on = (cur?.id || 'hepsi') === f.id;
              return <button key={f.id} type="button" aria-pressed={on} onClick={() => setFlt(x => ({ ...x, [kind]: f.id }))} className={`shrink-0 h-10 text-[13px] font-bold border-b-2 ${on ? 'border-[#006DBB] text-[#006DBB]' : 'border-transparent text-slate-500'}`}>{f.label} ({found.filter(x => f.ok(x.s)).length})</button>;
            })}
          </div>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-slate-100 px-2 pb-safe">
        {hits.slice(0, n).map(({ s }, i) => (
          <button key={i} type="button" onClick={() => onPick(s)} className="w-full text-left px-2 py-2.5 flex items-start gap-2.5 rounded-xl hover:bg-slate-50">
            <KindIcon kind={s.kind} />
            <span className="flex-1 min-w-0"><span className="flex items-center gap-x-2 gap-y-1 flex-wrap"><span className="text-sm font-bold text-slate-900 break-words leading-snug">{s.title}</span>{rowPill(kind, s)}</span><span className="block text-[12px] text-slate-500 break-words line-clamp-2">{s.sub}</span></span>
          </button>
        ))}
        {!hits.length && (
          <div className="py-10 text-center text-sm text-slate-500">
            {cur ? `"${cur.label}" içinde kayıt yok.` : 'Kayıt bulunamadı.'}
            {cur && found.length > 0 && <button type="button" onClick={() => setFlt(x => ({ ...x, [kind]: 'hepsi' }))} className="block mx-auto mt-2 h-10 px-4 rounded-full bg-[#EAF5FC] font-bold text-[#025295]">Hepsinde göster ({found.length})</button>}
          </div>
        )}
        {hits.length > n && <button type="button" onClick={() => setN(n + 80)} className="w-full py-3 text-[13px] font-bold text-[#025295]">Daha fazla göster ({hits.length - n})</button>}
      </div>
    </Sheet>
  );
};
