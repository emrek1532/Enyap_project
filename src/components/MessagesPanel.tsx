/**
 * Mesajlar (WhatsApp düzeni): listede her konu (talep, teklif, sipariş, müşteri) ve düz "Sohbet" tek satır: başlık + son mesaj.
 * Dokununca konuşma açılır (telefonda tam ekran, geniş ekranda listenin sağında). Soran "Tamam, bitti" ya da "Kapat" deyince konu "Önceki konuşmalar"a geçer.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Archive, ArrowLeft, Building2, Check, ExternalLink, FileText, Inbox, MessageCircle, MoreVertical, PencilLine, Search, Trash2, Truck, X } from 'lucide-react';
import type { Customer, Quote } from '../types';
import { isHeld, type QuoteRequest } from '../lib/requests';
import { reviseApprovedHint } from './ReviseForm';
import type { PurchaseOrder } from '../lib/purchases';
import { quoteNo } from '../lib/quoteRules';
import { trMoney } from '../lib/num';
import { type JobMessage, type JobRef, type Thread, cariId, isGenel, isSettled, openRevise, useJobChat } from '../lib/jobChat';
import { Bubble, Composer, RemoveAsk, TypingBubble, TypingOr, pill, replyTarget, typingKeys, useWide } from './JobChat';
import { Ticks, TalkBubble } from './TalkBubble';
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
  const wide = useWide();
  const [tab, setTab] = useState<'acik' | 'cevap' | 'eski'>('acik');
  // Açık konuşma: iş konusu (subject) ya da düz sohbet (talkKey)
  const [subject, setSubject] = useState<Subject | null>(null);
  const [talkKey, setTalkKey] = useState<string | null>(null);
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
  const canRevise = (s: Subject) => !!s.req?.quoteId && canApprove(s.req) && s.req.checkState !== 'revize' && (isHeld(s.req) || (s.req.status === 'yuklendi' && !!s.quote && (isAdmin || s.quote.status !== 'onaylandi') && s.quote.status !== 'iptal'));

  // Açık konu: kapatılmamış her konuşma (soru olsun olmasın, hangi pencereden yazılırsa yazılsın). Sayfadayken biten konu gözün önünden kaçmaz,
  // "Kapat"la ya da sayfaya bir sonraki girişte Önceki konuşmalar'a geçer.
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set());
  const [closed, setClosed] = useState<ReadonlyMap<string, string>>(() => new Map());
  const pending = (t: Thread) => t.ask.length > 0 || t.wait.length > 0 || t.unread > 0 || t.msgs.some(m => m.isQuestion && !m.doneAt) || !isSettled(t.msgs);
  const keep = (key: string) => { setKept(s => (s.has(key) ? s : new Set(s).add(key))); setClosed(m => { if (!m.has(key)) return m; const n = new Map(m); n.delete(key); return n; }); };
  const rows = threads.map(t => ({ t, s: subjOfThread(t) }));
  const isOpen = ({ t, s }: { t: Thread; s: Subject }) => pending(t) || (closed.get(t.key) !== t.last.id && (kept.has(t.key) || toCheck(s)));
  const pendingKeys = threads.filter(pending).map(t => t.key).join('|');
  useEffect(() => { if (pendingKeys) setKept(s => { const add = pendingKeys.split('|').filter(k => !s.has(k)); return add.length ? new Set([...s, ...add]) : s; }); }, [pendingKeys]);
  const open = rows.filter(isOpen), old = rows.filter(x => !isOpen(x)), answer = open.filter(x => x.t.ask.length);
  const ff = foldTr(find.trim());
  const shown = tab === 'acik' ? open : tab === 'cevap' ? answer : old.filter(({ t, s }) => !ff || foldTr(`${s.title} ${s.sub} ${t.msgs.map(m => m.body).join(' ')}`).includes(ff));

  const talkShown = tab === 'cevap' ? [] : talks.filter(t => (tab === 'acik') === (t.key === TALK) && (tab === 'acik' || !ff || foldTr(`sohbet ${t.msgs.map(m => m.body).join(' ')}`).includes(ff)));
  // İş konuları ve sohbet aynı listede, en yeni üstte
  const flow: { x?: { t: Thread; s: Subject }; talk?: Talk; on: string }[] = [...shown.map(x => ({ x, on: x.t.last.createdAt })), ...talkShown.map(t => ({ talk: t, on: t.last.createdAt }))].sort((a, b) => b.on.localeCompare(a.on));

  const sel = subject && rows.find(x => same(subject.job, x.s.job));
  const list = subject ? chat.of(subject.job) : [];
  const live = subject ? sel?.s || subjectOf(subject.job, subject.title) : null;
  // Alıntılanan (cevap verilen) mesaj
  const [quote, setQuote] = useState<JobMessage | null>(null);
  const onReply = useCallback((m: JobMessage) => setQuote(m), []);
  const onJobReply = (m: JobMessage) => { const a = replyTarget(m, sel?.t.ask || []); setItem(''); setReply(a?.id || ''); setQuote(a ? null : m); };
  const leave = () => { setQuote(null); setSubject(null); setTalkKey(null); setItem(''); setReply(''); setErr(''); setPick(null); setItemPick(false); };
  const choose = (s: Subject) => {
    leave(); setSubject(s);
    chat.load(s.job).catch(() => setErr('Eski mesajlar alınamadı; internet bağlantınızı kontrol edin.'));
  };
  const openTalk = (key: string) => { leave(); setTalkKey(key); };

  // Bildirimden gelince o konuşma açılır
  useEffect(() => {
    if (!focus) return;
    if (isGenel(focus)) { if (chat.threads.length) { chat.clearFocus(); setTab('acik'); openTalk(TALK); } return; }
    const x = rows.find(({ t }) => t.key === focus || t.msgs.some(m => m.requestId === focus || m.purchaseId === focus));
    if (x) { chat.clearFocus(); setTab('acik'); choose(x.s); }
  }, [focus, chat.threads]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sayfa kaydırılmaz: kutu başlıkla alt menü arasını doldurur, liste kendi içinde kayar
  const wrap = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(200);
  useEffect(() => {
    const f = () => { if (wrap.current) setTop(Math.round(wrap.current.getBoundingClientRect().top + window.scrollY)); };
    f(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f);
  }, []);

  const closeTopic = async (t: Thread) => {
    try { for (const m of [...t.wait, ...t.got]) await chat.close(m.id); await chat.closeThread(t.key, t.last.createdAt); setClosed(m => new Map(m).set(t.key, t.last.id)); leave(); }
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
    ? { hint: live.quote.status === 'onaylandi' ? reviseApprovedHint(live.quote) : 'Talep "Revize istendi" olur, hazırlayana bildirim gider.', run: async (note: string) => { await onRevise(live.req!, note); chat.refresh(); } }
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

  // ---- Açık konuşma ----
  const st = sel?.t, msgs = st?.msgs || list, room = !!live || !!talkKey;
  const talkRoom = talkKey ? talks.find(t => t.key === talkKey) : undefined, oldTalk = !!talkKey && talkKey !== TALK;
  const waitsMine = !!st && st.msgs.some(m => m.isQuestion && !m.doneAt && m.createdBy !== meId);
  const isOld = !!sel && !isOpen(sel);
  const canClose = !!sel && !isOld && !openRevise(sel.t.msgs) && !toCheck(sel.s) && !waitsMine;
  const canFix = !!live?.quote && !!openRevise(msgs) && live.req?.checkState === 'revize' && canEdit && (live.req.assignedTo === meId || isAdmin);
  const pane = live ? (
    <Room key={`${subject!.job.requestId || ''}|${subject!.job.quoteId || ''}|${subject!.job.purchaseId || ''}`} wide={wide} onBack={leave} onError={setErr}
      typing={typingKeys(live.job)} icon={<KindIcon kind={live.kind} />} title={live.title} sub={live.sub} status={st && statusPill(st, toCheck(live))} msgs={msgs}
      onOpen={openRecord(live)} openLabel={`${KIND[live.kind].label} aç`} onReply={onJobReply} onAnswer={m => (st?.ask.includes(m) ? () => onJobReply(m) : undefined)}
      onClose={canClose ? () => closeTopic(sel!.t) : undefined}
      onRemove={st && chat.remove ? async () => { await chat.remove!({ thread: st.key }); leave(); } : undefined}>
      {(canFix || toCheck(live)) && (
        <div className="px-3 pt-2.5 flex gap-2 flex-wrap">
          {canFix && <Act onClick={() => onFixQuote(live.quote!.id)} cls="bg-rose-600 text-white"><PencilLine className="w-3.5 h-3.5" />Teklifi düzelt</Act>}
          {toCheck(live) && <Act onClick={() => onApprove(live.req!).catch(e => setErr((e as Error)?.message || 'Olmadı, tekrar deneyin.'))} cls="bg-emerald-600 text-white"><Check className="w-3.5 h-3.5" />Kontrol ettim</Act>}
        </div>
      )}
      {live.items.length > 0 && !item && <div className="px-3 pt-2"><button type="button" onClick={() => setItemPick(true)} className="h-9 px-3 rounded-lg border border-[#cfe3f3] text-[12.5px] font-bold text-[#025295]">Kalem seç</button></div>}
      <Composer job={live.job} list={list} item={item} setItem={setItem} reply={reply} setReply={setReply} err={err} setErr={setErr} revise={revise} quote={quote} onQuoteClear={() => setQuote(null)}
        onSent={m => { if (tab === 'eski') setTab('acik'); if (m) keep(m.thread); }} />
    </Room>
  ) : talkKey ? (
    <Room key={talkKey} wide={wide} onBack={leave} onError={setErr} plain typing={oldTalk ? NONE : TALK_KEYS} onReply={oldTalk ? undefined : onReply} icon={TALK_ICON} title="Sohbet" sub={oldTalk ? 'Kapatılmış sohbet' : 'Bir işe bağlı değil'} msgs={talkRoom?.msgs || []}
      onClose={!oldTalk && talkRoom && chat.closeTalk ? () => { chat.closeTalk!(talkRoom.last.createdAt).then(leave, () => setErr('Kapatılamadı, tekrar deneyin.')); } : undefined}
      onRemove={talkRoom && chat.removeTalk ? async () => { await chat.removeTalk!(talkRoom.msgs); leave(); } : undefined}>
      {oldTalk ? <div className="px-3 py-3 text-center text-[13px] text-slate-500">{err ? <span className="text-rose-700">{err}</span> : 'Bu sohbet kapatıldı.'} <button type="button" onClick={() => { setTab('acik'); openTalk(TALK); }} className="font-bold text-[#025295] h-9 px-1">Yeni mesaj yaz</button></div>
        : <Composer job={talk ? { quoteId: talk.last.quoteId, src: 'teklif' } : GENEL} list={[]} item="" setItem={setItem} reply="" setReply={setReply} err={err} setErr={setErr} quick={false} quote={quote} onQuoteClear={() => setQuote(null)} placeholder="Mesaj yazın" />}
    </Room>
  ) : null;

  return (
    <>
      <div ref={wrap} className={`${listCard} max-w-6xl flex overflow-hidden [--alt:calc(98px+env(safe-area-inset-bottom,0px))] md:[--alt:24px]`} style={{ height: `max(400px, calc(100dvh - ${top}px - var(--alt)))` }}>
        <div className={`min-w-0 flex flex-col ${wide ? 'w-[380px] shrink-0 border-r border-slate-200' : 'flex-1'}`}>
          <div className="shrink-0 px-3 py-2.5 border-b border-slate-100 flex gap-1.5 overflow-x-auto no-scrollbar" role="tablist" aria-label="Konuşmalar">
            {tabBtn('acik', 'Açık', open.length + (talk ? 1 : 0))}
            {tabBtn('cevap', 'Cevap ver', answer.length, true)}
            {tabBtn('eski', 'Önceki')}
          </div>
          {tab === 'eski' && (
            <div className="shrink-0 px-3 py-2.5 border-b border-slate-100"><div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={find} onChange={e => setFind(e.target.value)} aria-label="Önceki konuşmalarda ara" placeholder="Firma, teklif no ya da mesajda ara…" className="w-full h-10 rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-[16px] sm:text-sm focus:outline-none focus:border-[#006DBB]" />
            </div></div>
          )}
          {err && !room && <div className="shrink-0 mx-3 mt-2 text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col">
            <div className="divide-y divide-slate-100">
              {flow.map(({ x, talk: k }) => k
                ? <Row key={k.key} icon={TALK_ICON} title="Sohbet" last={k.last} msgs={k.msgs} meId={meId} typing={k.key === TALK ? TALK_KEYS : NONE} active={talkKey === k.key} onClick={() => openTalk(k.key)} />
                : <Row key={x!.t.key} icon={<KindIcon kind={x!.s.kind} />} title={x!.s.title} sub={x!.s.sub} last={x!.t.last} msgs={x!.t.msgs} meId={meId} status={statusPill(x!.t, toCheck(x!.s), true)} typing={typingKeys(x!.s.job)} active={st?.key === x!.t.key} onClick={() => choose(x!.s)} />)}
              {tab === 'acik' && !talk && <Row icon={TALK_ICON} title="Sohbet" msgs={[]} meId={meId} typing={TALK_KEYS} active={talkKey === TALK} onClick={() => openTalk(TALK)} />}
            </div>
            {!flow.length && tab !== 'acik' && (
              <div className="m-auto text-center text-[13px] text-slate-500 px-6 py-8 max-w-sm">
                <MessageCircle className="w-9 h-9 mx-auto mb-2 text-slate-300" />
                {tab === 'eski' ? (find ? 'Aramanıza uyan konuşma yok.' : 'Biten konuşmalar burada durur.') : 'Sizden cevap bekleyen soru yok.'}
              </div>
            )}
            {tab === 'eski' && more !== 'bitti' && <div className="py-3 flex justify-center">{olderBtn}</div>}
          </div>
          <div className="shrink-0 border-t border-slate-200 px-3 py-2.5">
            <div className="text-[12px] font-bold text-slate-500 mb-1.5">Yeni konuşma: ne hakkında?</div>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {(['talep', 'teklif', 'cari', 'siparis'] as const).filter(k => (k !== 'siparis' || purchases.length > 0) && (k !== 'talep' || requests.length > 0)).map(k => {
                const I = KIND[k].icon;
                return <button key={k} type="button" onClick={() => setPick(k)} className={`shrink-0 h-9 px-2.5 rounded-full text-[13px] font-bold inline-flex items-center gap-1 ${KIND[k].tone}`}><I className="w-3.5 h-3.5" />{KIND[k].label}</button>;
              })}
            </div>
          </div>
        </div>
        {wide && (pane || <div className="flex-1 bg-[#F1F6FC] flex flex-col items-center justify-center text-[13px] text-slate-500"><MessageCircle className="w-10 h-10 mb-2 text-slate-300" />Okumak için soldan bir konuşma seçin.</div>)}
      </div>
      {!wide && pane}
      {pick && <Picker kind={pick} setKind={setPick} data={{ requests, quotes, customers, purchases }} subjectOf={subjectOf} onPick={choose} onClose={() => setPick(null)} />}
      {itemPick && live && (
        <Sheet title="Hangi kalem?" onClose={() => setItemPick(false)}>
          <div className="overflow-y-auto divide-y divide-slate-100 px-2 pb-safe">
            {live.items.map((x, i) => <button key={i} type="button" onClick={() => { setItem(x); setItemPick(false); }} className="w-full text-left px-3 py-3 text-sm break-words hover:bg-slate-50">{x}</button>)}
          </div>
        </Sheet>
      )}
    </>
  );
};
/** İlk sohbet mesajı: kimliği gönderirken verilir (jobChat.ts); sonrakiler açık sohbetin devamıdır, karşı tarafı sunucu oradan bulur */
const GENEL: JobRef = { quoteId: 'genel:yeni', src: 'teklif' };

const dayLabel = (iso: string) => {
  const d = new Date(iso), n = new Date(), y = new Date(); y.setDate(n.getDate() - 1);
  return d.toDateString() === n.toDateString() ? 'Bugün' : d.toDateString() === y.toDateString() ? 'Dün' : d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric' });
};
const TALK = 'sohbet', TALK_KEYS = ['genel'], NONE: string[] = [];
interface Talk { key: string; msgs: JobMessage[]; last: JobMessage }
const TALK_ICON = <span className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0"><MessageCircle className="w-4 h-4" /></span>;
const hour = (iso: string) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
/** Listede tarih: bugün saat, dün "Dün", daha eskisi gün.ay */
const when = (iso: string) => { const d = dayLabel(iso); return d === 'Bugün' ? hour(iso) : d === 'Dün' ? d : new Date(iso).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' }); };

/** Konunun durumu; listede (short) biten konuda rozet yok */
const statusPill = (t: Thread, check: boolean, short = false) => t.ask.length ? <span className={`${pill} bg-rose-600 text-white`}>Cevap ver</span>
  : openRevise(t.msgs) ? <span className={`${pill} bg-rose-100 text-rose-800`}>Revize bekliyor</span>
  : check ? <span className={`${pill} bg-indigo-100 text-indigo-800`}>Kontrol bekliyor</span>
  : t.got.length ? <span className={`${pill} bg-sky-100 text-sky-800`}>Cevap geldi</span>
  : t.wait.length ? <span className={`${pill} bg-amber-100 text-amber-800`}>Cevap bekliyor</span>
  : t.msgs.some(m => m.isQuestion && !m.doneAt) ? <span className={`${pill} bg-slate-100 text-slate-700`}>Cevap yazıldı</span>
  : short || !isSettled(t.msgs) ? null : <span className={`${pill} bg-emerald-100 text-emerald-800`}><Check className="w-3 h-3" />Bitti</span>;

/** Listedeki tek satır: başlık, iş bilgisi, son mesaj (kendi mesajımsa önünde tik: gönderildi / ulaştı / okundu); sağda saat ve okunmamış sayısı */
const Row: React.FC<{ icon: React.ReactNode; title: string; sub?: string; last?: JobMessage; msgs: JobMessage[]; meId: string; status?: React.ReactNode; active: boolean; typing?: string[]; onClick: () => void }> = ({ icon, title, sub, last, msgs, meId, status, active, typing = NONE, onClick }) => {
  const unread = msgs.filter(m => m.toUser === meId && !m.readAt).length;
  return (
    <button type="button" onClick={onClick} className={`w-full text-left px-3 py-3 flex items-start gap-3 ${active ? 'bg-[#EAF5FC]' : 'hover:bg-slate-50'}`}>
      {icon}
      <span className="flex-1 min-w-0">
        <span className="flex items-start gap-2">
          <span className="flex-1 min-w-0 text-[14.5px] font-bold text-slate-900 leading-snug break-words">{title}</span>
          {last && <span className={`shrink-0 text-[11.5px] mt-0.5 ${unread ? 'font-bold text-[#006DBB]' : 'text-slate-500'}`}>{when(last.createdAt)}</span>}
        </span>
        {sub && <span className="block truncate text-[12px] text-slate-500">{sub}</span>}
        <span className="flex items-center gap-2 mt-0.5">
          <span className={`flex-1 min-w-0 truncate text-[13.5px] ${unread ? 'font-bold text-slate-900' : 'text-slate-600'}`}><TypingOr keys={typing}>{last ? <>{last.createdBy === meId && (last.local === 'hata' ? <span className="font-bold text-rose-700">Gönderilemedi · </span> : <Ticks m={last} cls="w-4 h-4 mr-1" />)}{last.createdBy === meId ? 'Siz' : last.authorName}: {last.body}</> : 'Mesaj yazmak için dokunun'}</TypingOr></span>
          {status}
          {unread > 0 && <span aria-label={`${unread} okunmamış`} className="shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-[#006DBB] text-white text-[11px] font-bold inline-flex items-center justify-center">{unread}</span>}
        </span>
      </span>
    </button>
  );
};

/** Açık konuşma: telefonda tam ekran (geri tuşu arka plana dokunmuş sayılır, listeye döner), geniş ekranda listenin sağında */
const Room: React.FC<{
  wide: boolean; plain?: boolean; typing?: string[]; icon: React.ReactNode; title: string; sub?: string; status?: React.ReactNode; msgs: JobMessage[]; children: React.ReactNode;
  /** Kaydırarak cevap (kapatılmış sohbette yok) */
  onReply?: (m: JobMessage) => void;
  onBack: () => void; onOpen?: () => void; openLabel?: string; onAnswer?: (m: JobMessage) => (() => void) | undefined; onClose?: () => void; onRemove?: () => Promise<void>; onError: (s: string) => void;
}> = ({ wide, plain, typing = NONE, onReply, icon, title, sub, status, msgs, children, onBack, onOpen, openLabel, onAnswer, onClose, onRemove, onError }) => {
  const { meId, markRead, edit, retry, remove } = useJobChat()!;
  const [n, setN] = useState(30);
  const [menu, setMenu] = useState(false);
  const [del, setDel] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const last = msgs[msgs.length - 1];
  // En yeni altta: açılışta ve kendi mesajımda sona iner; yukarıda okurken gelen mesaj yerinden oynatmaz
  useLayoutEffect(() => { const b = box.current; if (b && (atEnd.current || last?.createdBy === meId)) { b.scrollTop = b.scrollHeight; atEnd.current = true; } }, [last?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { const b = box.current; if (b && atEnd.current) b.scrollTop = b.scrollHeight; }, [msgs.length]);
  const unread = [...new Set(msgs.filter(m => m.toUser === meId && !m.readAt).map(m => m.thread))].join('|');
  useEffect(() => {
    if (!unread) return;
    const f = () => { if (document.visibilityState === 'visible') unread.split('|').forEach(markRead); };
    f(); document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [unread, markRead]);
  const byId = useMemo(() => new Map(msgs.map(m => [m.id, m])), [msgs]);
  const [openedAt] = useState(() => new Date().toISOString());
  const shown = msgs.slice(-n);
  const icoBtn = 'w-10 h-10 flex items-center justify-center rounded-full hover:bg-slate-100 shrink-0';
  const body = (
    <section aria-label={title} data-chat={plain ? 'genel:' : [...new Set(msgs.map(m => m.thread))].join('|')} className={`${wide ? 'flex-1 min-w-0' : 'w-full h-full'} flex flex-col bg-white`}>
      <div className={`shrink-0 border-b border-slate-200 ${wide ? '' : 'pt-safe'}`}>
        <div className="flex items-center gap-2 pl-1.5 pr-2 py-2">
          {wide ? <span className="w-1" /> : <button type="button" onClick={onBack} aria-label="Konuşmalara dön" className={`${icoBtn} text-slate-700`}><ArrowLeft className="w-5 h-5" /></button>}
          {icon}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap"><h3 className="text-[14.5px] font-black text-slate-900 leading-snug break-words">{title}</h3>{status}</div>
            {sub && <div className="text-[12px] text-slate-500 truncate">{sub}</div>}
          </div>
          {onOpen && <button type="button" onClick={onOpen} aria-label={openLabel} title={openLabel} className={`${icoBtn} text-[#025295]`}><ExternalLink className="w-[18px] h-[18px]" /></button>}
          {(onClose || onRemove) && <button type="button" onClick={() => { setMenu(!menu); setDel(false); }} aria-expanded={menu} aria-label="Konuşma işlemleri" className={`${icoBtn} text-slate-600`}><MoreVertical className="w-5 h-5" /></button>}
        </div>
        {menu && (
          <div className="px-3 pb-2.5">
            <div className="flex gap-2 flex-wrap justify-end">
              {onClose && <Act onClick={onClose} cls="bg-slate-100 text-slate-700"><Archive className="w-3.5 h-3.5" />Konuşmayı kapat</Act>}
              {onRemove && !del && <Act onClick={() => setDel(true)} cls="bg-rose-50 text-rose-700"><Trash2 className="w-3.5 h-3.5" />Konuşmayı sil</Act>}
            </div>
            {del && onRemove && <RemoveAsk text="Bu konuşmanın bütün mesajları herkesten silinsin mi?" onYes={onRemove} onNo={() => setDel(false)} onError={onError} />}
          </div>
        )}
      </div>
      <div ref={box} role="log" aria-label="Mesajlar" onScroll={e => { const b = e.currentTarget; atEnd.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80; }}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[#F1F6FC] px-3 py-3 flex flex-col gap-2">
        <div className="mt-auto" />
        {msgs.length > n && <button type="button" onClick={() => setN(n + 100)} className="self-center text-[12px] font-bold text-[#025295] py-1">Önceki {msgs.length - n} mesaj</button>}
        {!msgs.length && <div className="mb-auto text-center text-[13px] text-slate-500 px-6"><MessageCircle className="w-9 h-9 mx-auto mb-2 text-slate-300" />Henüz mesaj yok. Aşağıdan yazın.</div>}
        {shown.map((m, i) => {
          const p = shown[i - 1], day = dayLabel(m.createdAt), newDay = !p || dayLabel(p.createdAt) !== day;
          return (
            <React.Fragment key={m.id}>
              {newDay && <div className="self-center my-0.5 rounded-full bg-white px-3 py-1 text-[11.5px] font-bold text-slate-500">{day}</div>}
              {plain ? <TalkBubble m={m} fresh={m.createdAt > openedAt} q={m.replyTo ? byId.get(m.replyTo) : undefined} meId={meId} name={newDay || p.createdBy !== m.createdBy} onReply={onReply} edit={onReply ? edit : undefined} retry={retry} remove={remove} onError={onError} />
                : <Bubble m={m} list={msgs} name={newDay || p.createdBy !== m.createdBy} onError={onError} onReply={onReply!} onAnswer={onAnswer?.(m)} />}
            </React.Fragment>
          );
        })}
        <TypingBubble keys={typing} />
      </div>
      <div className={`shrink-0 bg-white border-t border-slate-200 ${wide ? '' : 'pb-safe'}`}>{children}</div>
    </section>
  );
  return wide ? body : <div className="fixed inset-0 z-[45] bg-slate-900/35" onClick={e => { if (e.target === e.currentTarget) onBack(); }}>{body}</div>;
};

const KindIcon: React.FC<{ kind: Kind }> = ({ kind }) => {
  const I = KIND[kind].icon;
  return <span className={`w-9 h-9 rounded-xl ${KIND[kind].tone} flex items-center justify-center shrink-0`}><I className="w-4 h-4" /></span>;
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
