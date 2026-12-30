import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CheckCircle2, PencilLine, RotateCcw, ShieldCheck, ExternalLink, FileSpreadsheet, FileText, Image as ImageIcon, Inbox, Loader2, Paperclip, Send, Trash2, X } from 'lucide-react';
import { ReviseForm, reviseApprovedHint } from './ReviseForm';
import type { Customer, Quote } from '../types';
import { ListWait, OfflineNote, listCard, SearchBox, UnderlineTabs, NewButton } from './ListUI';
import { foldTr } from '../lib/materials';
import { findCustomer } from '../lib/customers';
import { SuggestInput } from './SuggestInput';
import { quoteAmountParts } from '../lib/money';
import { formatTl, quoteTry, useRates } from '../lib/rates';
import { quoteNo, revOf } from '../lib/quoteRules';
import type { PurchaseOrder } from '../lib/purchases';
import { markRequestSeen, useRequestNews } from '../lib/requestNews';
import { markQuoteSeen, useQuoteNews } from '../lib/quoteNews';
import { ChatSplit, ChatTag } from './JobChat';
import { isRevise, useJobChat, type JobRef } from '../lib/jobChat';
import { fetchRevisionTimes } from '../lib/db';
import { FlowBar, FlowTimeline, NOW_METRICS, METRIC_LABEL, Metric, PERIODS, Period, ReqFlow, RequestsStats, buildFlow, hitMetric, metricTime, periodRange } from './RequestsStats';
import {
  Assignee, QuoteRequest, REQUEST_STATUS, RequestStatus, CheckState, isHeld, createRequest, editRequest, fetchAssignees, fileUrl, patchRequest, removeRequest,
} from '../lib/requests';

// Listede firma adının ilk iki kelimesi (tam ad detayda); "Doğal Gaz" bölünmez: "Murat Doğal Gaz"
const twoWords = (s: string) => {
  const w = s.trim().split(/\s+/);
  return w.slice(0, /^doğal$/i.test(w[1] || '') && /^gaz$/i.test(w[2] || '') ? 3 : 2).join(' ');
};

const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 1) return 'şimdi';
  if (m < 60) return `${m} dk önce`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} saat önce`;
  const d = Math.round(h / 24);
  return d === 1 ? 'dün' : `${d} gün önce`;
};

/** "Teklifi yüklenen" sekmesindeki gün başlığı (yüklenme gününe göre) */
const dayTitle = (t: number) => {
  const d0 = (x: number) => new Date(x).setHours(0, 0, 0, 0);
  const n = Math.round((d0(Date.now()) - d0(t)) / 86400000);
  return n <= 0 ? 'Bugün yüklenenler' : n === 1 ? 'Dün yüklenenler' : new Date(t).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' });
};

/** Teklif sisteme girilmeden müşteriye WhatsApp'tan yazıyla gönderilip kapatılan talep (notun sonuna eklenir) */
export const WA_SENT = "WhatsApp'tan gönderildi";
export const isWaSent = (r: Pick<QuoteRequest, 'status' | 'note' | 'quoteId'>) => r.status === 'yuklendi' && !r.quoteId && (r.note || '').includes(WA_SENT);

const CHECK_PILL: Partial<Record<CheckState, { label: string; cls: string }>> = {
  bekliyor: { label: 'Kontrol bekliyor', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  revize: { label: 'Revize istendi', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
};
export const RequestPill: React.FC<{ status: RequestStatus; wa?: boolean; check?: CheckState | null }> = ({ status, wa, check }) => {
  const c = check && status !== 'yuklendi' && status !== 'iptal' ? CHECK_PILL[check] : undefined;
  return <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold border whitespace-nowrap ${c?.cls || REQUEST_STATUS[status].cls}`}>{c?.label || (wa ? WA_SENT : REQUEST_STATUS[status].label)}</span>;
};
const pill = (r: QuoteRequest) => <RequestPill status={r.status} wa={isWaSent(r)} check={r.checkState} />;

/** Paylaş menüsünden (WhatsApp) gelen yazı / dosya: Talep gir formu dolu açılır */
export interface SharedRequestInput { text?: string; file?: File }

type Tab = 'open' | 'mine' | 'check' | 'done' | 'cancel';

export const RequestsPanel: React.FC<{
  requests: QuoteRequest[];
  /** Talepler / siparişler indi mi (inene kadar 0 ya da "yok" yazılmaz) */
  ready?: boolean;
  poReady?: boolean;
  customers: Customer[];
  quotes: Quote[];
  /** Satın alma siparişleri (teklife bağlı sipariş verildiyse "Siparişe alındı" sayılır) */
  purchases?: PurchaseOrder[];
  meId: string;
  assignees: Assignee[];
  canEdit: boolean;
  /** Talep silme yalnız yönetici */
  canDelete?: boolean;
  /** Yönetici: talep tekliflerini onaylar / revize ister */
  isAdmin?: boolean;
  /** Revize: teklif düzenleme penceresi */
  onEditQuote?: (quoteId: string) => void;
  /** Onaylanınca teklifin "Kontrol bekliyor" işareti kalkar */
  onApproved?: (quoteId: string) => void;
  /** Yönetici: müşteri onaylı teklifte revize ister (onay da geri alınır) */
  onReviseApproved?: (q: Quote, note: string) => Promise<void>;
  onSaved: (r: QuoteRequest, opts?: { created?: boolean }) => void;
  onDraft: (draft: Partial<Quote>, req: QuoteRequest) => void;
  onOpenQuote: (quoteId: string) => void;
  /** Excel teklif yükle: dosya talebe eklenir, teklif no'suz teklif açılır (tutar isteğe bağlı) */
  onExcelQuote: (req: QuoteRequest, file: File, amount: number, currency: 'TRY' | 'USD' | 'EUR') => Promise<void>;
  /** Bildirimden açılacak talep */
  openId?: string | null;
  onOpenedId?: () => void;
  /** Sayfa başlığındaki "Talep gir" düğmesi sayacı */
  newRequest?: number;
  shared?: SharedRequestInput | null;
  onSharedUsed?: () => void;
}> = ({ requests, ready = true, poReady = true, customers, quotes, purchases = [], meId, assignees: given, canEdit, canDelete, isAdmin, onEditQuote, onApproved, onReviseApproved, onSaved, onDraft, onOpenQuote, onExcelQuote, openId, onOpenedId, newRequest, shared, onSharedUsed }) => {
  const [tab, setTab] = useState<Tab>('open');
  const [q, setQ] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  // Liste açılışta oturum hazır olmadan boş gelebilir: başka kimse yoksa bir kez yeniden iste
  const [fetched, setFetched] = useState<Assignee[] | null>(null);
  const assignees = fetched && fetched.length > given.length ? fetched : given;
  const needAssignees = (formOpen || !!detailId) && !assignees.some(a => a.id !== meId);
  useEffect(() => { if (needAssignees) fetchAssignees().then(setFetched, () => undefined); }, [needAssignees]);
  const names = useMemo(() => new Map(assignees.map(a => [a.id, a.fullName])), [assignees]);

  useEffect(() => { if (newRequest) setFormOpen(true); }, [newRequest]);
  useEffect(() => { if (shared) setFormOpen(true); }, [shared]);
  useEffect(() => {
    if (!openId) return;
    if (requests.some(r => r.id === openId)) { setDetailId(openId); onOpenedId?.(); }
  }, [openId, requests]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bakılmamış gelişme: satırda ve sekmede kırmızı işaret (talep açılınca söner)
  const reqNews = useRequestNews(requests, meId, !!isAdmin);
  const quoteNews = useQuoteNews(quotes, meId, !!isAdmin);
  const news = useMemo(() => {
    const m = new Map(reqNews);
    // Bağlı teklif kendiliğinden revize edildiyse de yanar
    for (const r of requests) if (r.quoteId && r.status !== 'iptal' && quoteNews.has(r.quoteId)) m.set(r.id, { key: 'rev', label: 'Revize geldi', done: false });
    return m;
  }, [reqNews, quoteNews, requests]);
  const isOpen = (r: QuoteRequest) => r.status === 'yeni' || r.status === 'hazirlaniyor';
  const counts = {
    open: requests.filter(isOpen).length,
    mine: requests.filter(r => isOpen(r) && r.assignedTo === meId).length,
    check: requests.filter(isHeld).length,
    done: requests.filter(r => r.status === 'yuklendi').length,
    cancel: requests.filter(r => r.status === 'iptal').length,
  };
  const num = (n: number) => (ready ? ` (${n})` : '');
  // Özet: dönem + ölçü (kart) + kişi süzgeci; aşama zamanları bellekteki teklif/siparişten
  const [period, setPeriod] = useState<Period>('today');
  const [metric, setMetric] = useState<Metric | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const rates = useRates(quotes);
  const flows = useMemo(() => {
    const qm = new Map(quotes.map(x => [x.id, x]));
    const po = new Map<string, number[]>();
    for (const o of purchases) if (o.quoteId && o.status !== 'iptal') po.set(o.quoteId, [...(po.get(o.quoteId) || []), Date.parse(o.createdAt)]);
    return new Map<string, ReqFlow>(requests.map(r => [r.id, buildFlow(r, qm, po)]));
  }, [requests, quotes, purchases]);
  const rows = useMemo(() => requests.map(r => ({ r, f: flows.get(r.id)! })), [requests, flows]);
  const range = periodRange(period);
  const matchQ = (r: QuoteRequest) => !q.trim() || foldTr(`${r.customerName} ${r.note || ''} ${r.rawText || ''} ${flows.get(r.id)?.quote?.quoteNumber || ''}`).includes(foldTr(q));
  const byPerson = (r: QuoteRequest) => person === null || (r.assignedTo || '') === person;
  const list = metric
    ? rows.filter(x => hitMetric(metric, x.r, x.f, range) && byPerson(x.r) && matchQ(x.r)).sort((a, b) => metricTime(metric, b.f) - metricTime(metric, a.f)).map(x => x.r)
    : requests.filter(r => (tab === 'open' ? isOpen(r) : tab === 'mine' ? isOpen(r) && r.assignedTo === meId : tab === 'check' ? isHeld(r) : tab === 'done' ? r.status === 'yuklendi' : r.status === 'iptal'))
      .filter(r => byPerson(r) && matchQ(r));
  // Teklifi yüklenenler talebin değil yüklenmenin gününe göre sıralanır ve günlere ayrılır
  const byLoadDay = !metric && tab === 'done';
  const loadTime = (r: QuoteRequest) => metricTime('done', flows.get(r.id)!);
  const dayCount = new Map<string, number>();
  if (byLoadDay) {
    list.sort((a, b) => loadTime(b) - loadTime(a));
    for (const r of list) { const k = dayTitle(loadTime(r)); dayCount.set(k, (dayCount.get(k) || 0) + 1); }
  }
  const detail = detailId ? requests.find(r => r.id === detailId) || null : null;
  const hhmm = (t: number) => new Date(t).toLocaleString('tr-TR', period === 'today' || period === 'yesterday' ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const STEP: Partial<Record<Metric, string>> = { done: 'Yüklendi', approved: 'Onay', ordered: 'Sipariş', cancel: 'İptal' };

  const tabLabel = (text: string, hit: (r: QuoteRequest) => boolean) => {
    const n = requests.filter(r => news.has(r.id) && hit(r)).length;
    return n ? <span className="inline-flex items-center gap-1.5">{text}<span aria-label={`${n} yeni`} className="w-2 h-2 rounded-full bg-rose-500" /></span> : text;
  };

  return (
    <div className={`${listCard} p-3 sm:p-5 space-y-3`}>
      <div className="flex gap-2 items-center">
        <SearchBox value={q} onChange={setQ} placeholder="Firma ya da talepte ara…" className="flex-1" />
        {canEdit && <NewButton label="Talep gir" onClick={() => setFormOpen(true)} />}
      </div>
      <RequestsStats rows={rows} ready={ready} poReady={poReady} names={names} period={period} onPeriod={setPeriod} metric={metric} onMetric={setMetric} person={person} onPerson={setPerson} />
      {metric || person !== null ? (
        <div className="flex items-center gap-2 flex-wrap rounded-xl bg-[#EAF5FC] px-3 py-2 text-xs text-[#173F73]">
          <b className="text-sm">{metric ? METRIC_LABEL[metric] : 'Talepler'}</b>
          {metric && !NOW_METRICS.includes(metric) && <span>· {PERIODS.find(p => p.key === period)!.label}</span>}
          {person !== null && <span>· {person ? names.get(person) || '—' : 'Atanmadı'}</span>}
          <span className="font-bold">({list.length})</span>
          <span className="flex-1" />
          <button onClick={() => { setMetric(null); setPerson(null); }} className="px-2.5 py-1 rounded-lg bg-white border border-[#cfe3f3] font-bold inline-flex items-center gap-1"><X className="w-3 h-3" /> Süzgeci kaldır</button>
        </div>
      ) : null}
      {!metric && (
        <UnderlineTabs<Tab> value={tab} onChange={setTab} items={[
          { key: 'open', label: tabLabel(`Açık${num(counts.open)}`, isOpen) },
          { key: 'mine', label: tabLabel(`Bana atanan${num(counts.mine)}`, r => isOpen(r) && r.assignedTo === meId) },
          ...(counts.check || tab === 'check' ? [{ key: 'check' as Tab, label: tabLabel(`Kontrol / revize (${counts.check})`, isHeld) }] : []),
          { key: 'done', label: tabLabel(`Teklifi yüklenen${num(counts.done)}`, r => r.status === 'yuklendi') },
          { key: 'cancel', label: `İptal${num(counts.cancel)}` },
        ]} />
      )}
      {!list.length && !ready && <ListWait />}
      {!!list.length && !ready && <OfflineNote />}
      {!list.length && ready && (
        <div className="py-10 text-center text-sm text-slate-500">
          <Inbox className="w-8 h-8 mx-auto mb-2 text-slate-300" />
          {metric ? 'Bu dönemde kayıt yok.' : tab === 'open' ? 'Açık talep yok.' : 'Bu bölümde talep yok.'}
          {canEdit && !metric && tab === 'open' && <div className="mt-3"><button onClick={() => setFormOpen(true)} className="px-4 py-2 rounded-xl bg-brand-600 text-white text-sm font-bold">Talep gir</button></div>}
        </div>
      )}
      <div className="divide-y divide-slate-100">
        {list.map((r, i) => {
          const f = flows.get(r.id)!;
          const day = byLoadDay ? dayTitle(loadTime(r)) : '';
          const head = day && (i === 0 || dayTitle(loadTime(list[i - 1])) !== day);
          return (
            <React.Fragment key={r.id}>
            {head && <div className="px-1 sm:px-2 pt-3 pb-1.5 text-xs font-bold text-[#173F73]">{day} ({dayCount.get(day)})</div>}
            <button onClick={() => setDetailId(r.id)} className="w-full text-left py-2.5 px-1 sm:px-2 flex items-start gap-2.5 hover:bg-brand-50/40 rounded-xl">
              <span className="relative w-8 h-8 rounded-xl bg-[#EAF5FC] text-[#006DBB] flex items-center justify-center shrink-0">
                {news.has(r.id) && <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-rose-500 ring-2 ring-white" />}
                {r.files.some(f => f.type.startsWith('image/')) ? <ImageIcon className="w-4 h-4" /> : r.files.length ? <FileSpreadsheet className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
              </span>
              <span className="flex-1 min-w-0">
                <span className="flex items-center gap-2 flex-wrap">
                  <span title={r.customerName} className="text-sm font-black text-slate-900 leading-snug">{twoWords(r.customerName)}</span>
                  {news.has(r.id) && <span className="text-[11px] px-2 py-0.5 rounded-full font-bold whitespace-nowrap bg-rose-500 text-white">{news.get(r.id)!.label}</span>}
                  {!(news.has(r.id) && r.checkState === 'revize' && isHeld(r)) && pill(r)}
                  <ChatTag job={{ requestId: r.id, quoteId: r.quoteId, src: 'talep' }} />
                </span>
                {r.status === 'iptal' && r.cancelReason && <span className="block text-[11px] font-bold text-slate-600 line-clamp-1">İptal: {r.cancelReason}</span>}
                {(r.note || r.rawText) && <span className="block text-[11px] text-slate-600 line-clamp-1">{r.note || r.rawText}</span>}
                <span className="block text-[10px] text-slate-500 mt-0.5">
                  {ago(r.createdAt)} · {names.get(r.createdBy || '') || 'Ekip'}{r.assignedTo ? ` → ${names.get(r.assignedTo) || '—'}` : ''}
                  {r.files.length ? ` · ${r.files.length} dosya` : ''}
                  {metric && STEP[metric] ? ` · ${STEP[metric]} ${hhmm(metricTime(metric, f))}` : ''}
                  {byLoadDay ? ` · Yüklendi ${new Date(loadTime(r)).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}` : ''}
                </span>
                <FlowBar r={r} f={f} />
              </span>
              {f.quote && (
                <span className="text-right shrink-0 max-w-[45%]">
                  {f.quote.quoteNumber && f.quote.quoteNumber !== '-' && <span className="block text-[10px] font-bold text-slate-500">No {quoteNo(f.quote)}</span>}
                  {f.quote.totalAmount > 0 && <span className="block text-[13px] font-black text-slate-900 tabular-nums leading-tight whitespace-nowrap">{formatTl(quoteTry(f.quote, rates))}</span>}
                </span>
              )}
            </button>
            </React.Fragment>
          );
        })}
      </div>

      {formOpen && (
        <RequestForm customers={customers} assignees={assignees} meId={meId} shared={shared || null}
          onClose={() => { setFormOpen(false); onSharedUsed?.(); }}
          onSaved={r => { setFormOpen(false); onSharedUsed?.(); onSaved(r, { created: true }); setDetailId(r.id); }} />
      )}
      {detail && (
        <RequestDetail req={detail} flow={flows.get(detail.id)!} meId={meId} isAdmin={!!isAdmin} onEditQuote={onEditQuote} onApproved={onApproved} onReviseApproved={onReviseApproved} customers={customers} assignees={assignees} names={names} canEdit={canEdit} canDelete={!!canDelete}
          onSaved={r => onSaved(r)} onDraft={d => { setDetailId(null); onDraft(d, detail); }} onOpenQuote={onOpenQuote}
          onExcelQuote={(f, a, c) => onExcelQuote(detail, f, a, c)}
          onClose={() => setDetailId(null)} />
      )}
    </div>
  );
};

/** Talep penceresi tek başına (Teklifler'de "Talep" rozetine dokununca; sayfa değişmez, kapatınca liste yerinde kalır) */
export const RequestOverlay: React.FC<{
  req: QuoteRequest; quotes: Quote[]; purchases?: PurchaseOrder[]; customers: Customer[]; meId: string; assignees: Assignee[];
  canEdit: boolean; canDelete: boolean; isAdmin: boolean;
  onEditQuote?: (id: string) => void; onApproved?: (id: string) => void; onReviseApproved?: (q: Quote, note: string) => Promise<void>;
  onSaved: (r: QuoteRequest) => void; onDraft: (d: Partial<Quote>, req: QuoteRequest) => void; onOpenQuote: (id: string) => void;
  onExcelQuote: (req: QuoteRequest, file: File, amount: number, currency: 'TRY' | 'USD' | 'EUR') => Promise<void>;
  onClose: () => void;
  /** Geniş pencere (bildirimden açılınca) */
  wide?: boolean;
}> = ({ req, quotes, purchases = [], customers, meId, assignees: given, canEdit, canDelete, isAdmin, onEditQuote, onApproved, onReviseApproved, onSaved, onDraft, onOpenQuote, onExcelQuote, onClose, wide }) => {
  const [fetched, setFetched] = useState<Assignee[] | null>(null);
  const assignees = fetched && fetched.length > given.length ? fetched : given;
  const need = !assignees.some(a => a.id !== meId);
  useEffect(() => { if (need) fetchAssignees().then(setFetched, () => undefined); }, [need]);
  const names = useMemo(() => new Map(assignees.map(a => [a.id, a.fullName])), [assignees]);
  const flow = useMemo(() => {
    const po = new Map<string, number[]>();
    for (const o of purchases) if (o.quoteId && o.quoteId === req.quoteId && o.status !== 'iptal') po.set(o.quoteId, [...(po.get(o.quoteId) || []), Date.parse(o.createdAt)]);
    return buildFlow(req, new Map(quotes.filter(x => x.id === req.quoteId).map(x => [x.id, x])), po);
  }, [req, quotes, purchases]);
  return (
    <RequestDetail req={req} flow={flow} meId={meId} isAdmin={isAdmin} onEditQuote={onEditQuote} onApproved={onApproved} onReviseApproved={onReviseApproved} customers={customers} assignees={assignees} names={names} canEdit={canEdit} canDelete={canDelete}
      onSaved={onSaved} onDraft={d => { onClose(); onDraft(d, req); }} onOpenQuote={onOpenQuote}
      onExcelQuote={(f, a, c) => onExcelQuote(req, f, a, c)} onClose={onClose} wide={wide} />
  );
};

/** Pencere kabuğu (koyu lacivert başlık bandı) */
const Modal: React.FC<{ title: string; sub?: string; onClose: () => void; children: React.ReactNode; wide?: boolean; job?: JobRef }> = ({ title, sub, onClose, children, wide, job }) => {
  const chat = !!useJobChat() && !!job;
  return (
  /* Telefonda tam ekran (müşteri kartı gibi): dosyalar yüklendikçe pencere uzayıp yukarı büyümesin */
  <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-stretch sm:items-center justify-center sm:p-4" onClick={onClose}>
    <div onClick={e => e.stopPropagation()} className={`bg-white w-full ${wide ? 'sm:max-w-4xl' : 'sm:max-w-2xl'} sm:rounded-3xl shadow-2xl h-full sm:h-auto sm:max-h-[92vh] flex flex-col overflow-hidden`}>
      <div className="shrink-0 bg-gradient-to-r from-[#0B2343] to-[#006DBB] text-white px-4 sm:px-5 py-3.5 pt-safe-3 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-black text-lg break-words leading-snug">{title}</h3>
          {sub && <p className="text-xs text-sky-200/80 truncate">{sub}</p>}
        </div>
        <button onClick={onClose} aria-label="Kapat" className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0"><X className="w-4 h-4" /></button>
      </div>
      {chat ? <ChatSplit job={job!} className="p-4 sm:p-5 space-y-4 text-sm">{children}</ChatSplit>
        : <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4 text-sm pb-safe">{children}</div>}
    </div>
  </div>
  );
};

/** "12.500,50" / "12500.5" → sayı; boşsa 0 */
const parseNum = (s: string) => {
  const t = s.trim().replace(/\s|tl|₺/gi, '');
  if (!t) return 0;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const label = 'block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5';
const input = 'w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-200';

/** Talep gir / düzenle (`edit` verilirse dolu açılır): müşteri, WhatsApp yazısı / fotoğraf / Excel, kime */
const RequestForm: React.FC<{
  customers: Customer[]; assignees: Assignee[]; meId: string; shared: SharedRequestInput | null; edit?: QuoteRequest; wide?: boolean;
  onClose: () => void; onSaved: (r: QuoteRequest) => void;
}> = ({ customers, assignees, meId, shared, edit, wide, onClose, onSaved }) => {
  const others = assignees.filter(a => a.id !== meId);
  const [customer, setCustomer] = useState(edit?.customerName || '');
  const [text, setText] = useState(edit?.rawText || shared?.text || '');
  const [note, setNote] = useState(edit?.note || '');
  // Düzenlemede kayıtlı dosyalar (× ile çıkarılır)
  const [removed, setRemoved] = useState<string[]>([]);
  const kept = (edit?.files || []).filter(f => !removed.includes(f.path));
  // Açıldığı andaki hâl: yalnız burada değişen alan yazılır (form açıkken gelen canlı değişiklik geri alınmaz)
  const [base] = useState(edit);
  const [files, setFiles] = useState<File[]>(shared?.file ? [shared.file] : []);
  const [to, setTo] = useState<string>(edit ? edit.assignedTo || '' : others[0]?.id || meId);
  // Kişiler sonradan yüklenirse varsayılanı ilk kişiye çevir (kullanıcı seçim yapmadıysa)
  const picked = useRef(!!edit);
  useEffect(() => { if (!picked.current && others[0] && to === meId) setTo(others[0].id); }, [others, to, meId]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const match = findCustomer(customers, customer);
  // Teklif formundaki gibi: yazdıkça carilerden öneri (kelimelerin hepsi geçen, baştan eşleşen önce), Enter / Tab ile seçilir
  const suggestions = useMemo(() => {
    const q = foldTr(customer.trim());
    if (!q || customers.some(c => foldTr(c.name) === q)) return [];
    const toks = q.split(/\s+/);
    return customers
      .map(c => ({ c, f: foldTr(c.name) }))
      .filter(x => toks.every(t => x.f.includes(t)))
      .sort((a, b) => Number(b.f.startsWith(q)) - Number(a.f.startsWith(q)) || a.f.localeCompare(b.f, 'tr'))
      .slice(0, 8)
      .map(x => x.c);
  }, [customers, customer]);
  // Seçilen dosyalar hemen diziye alınır (input sıfırlanınca liste boşalmasın)
  const add = (l: FileList | null) => { const picked = l ? Array.from(l) : []; if (picked.length) setFiles(f => [...f, ...picked].slice(0, Math.max(0, 6 - kept.length))); };

  const save = async () => {
    if (!customer.trim()) { setErr('Müşteriyi seçin.'); return; }
    if (!text.trim() && !files.length && !kept.length) { setErr('Talep yazısı ya da dosya ekleyin.'); return; }
    setErr(''); setBusy(files.length ? 'Dosyalar yükleniyor…' : 'Kaydediliyor…');
    try {
      const r = base
        ? await editRequest(base, { customerName: match?.name || customer, note, rawText: text, assignedTo: to || null, addFiles: files, removePaths: removed })
        : await createRequest({ customerName: match?.name || customer, note, rawText: text, files, assignedTo: to, status: 'yeni' });
      onSaved(r);
    } catch (e) {
      setErr((e as Error)?.message || 'Kaydedilemedi'); setBusy('');
    }
  };

  return (
    <Modal title={edit ? 'Talebi düzenle' : 'Talep gir'} sub={edit ? 'Hazırlayacak kişi değişirse yeni kişiye bildirim gider.' : 'Müşterinin talebini yükleyin; atanan kişiye bildirim gider.'} onClose={onClose} wide={wide}>
      <div>
        <label className={label}>Müşteri</label>
        {/* Teklifi yüklenmiş talepte müşteri değişmez (teklifle uyuşmaz) */}
        {edit?.quoteId ? <p className="font-semibold text-slate-800 break-words">{edit.customerName}<span className="block text-[11px] font-normal text-slate-500">Teklifi girildiği için müşteri değiştirilemez.</span></p> : <SuggestInput<Customer>
          value={customer}
          placeholder="Yazın, Enter / Tab ile seçin"
          onChange={setCustomer}
          onPick={c => setCustomer(c.name)}
          suggestions={suggestions}
          getKey={c => c.id}
          inputClassName={input}
          autoFocus={!edit}
          dataAttrs={{ 'data-req-customer': '1' }}
          renderItem={c => (
            <span className="flex items-center justify-between gap-2 text-sm">
              <span className="font-semibold text-slate-800 break-words leading-snug">{c.name}</span>
              <span className="text-xs text-slate-500 shrink-0">{c.city}</span>
            </span>
          )}
        />}
        {match && match.status && match.status !== 'aktif' && (
          <p className={`mt-1 text-[11px] font-bold rounded-md px-2 py-1 ${match.status === 'kara_liste' ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-600'}`}>
            {match.status === 'kara_liste' ? '⚠ Bu firma kara listede' : 'Bu firma pasif'}{match.statusNote ? `: ${match.statusNote}` : ''}
          </p>
        )}
        {customer.trim() && !match && !suggestions.length && <p className="text-[11px] text-amber-700 mt-1">Carilerde bu ad yok; doğru yazıldığından emin olun.</p>}
      </div>
      <div>
        <label className={label}>Talep (WhatsApp yazısı)</label>
        <textarea value={text} onChange={e => setText(e.target.value)} rows={5} placeholder={'Müşterinin mesajını yapıştırın (her satıra bir ürün)\nÖr. 10 adet 2" küresel vana\n2 adet 500 lt genleşme tankı'} className={`${input} resize-y`} />
      </div>
      <div>
        <label className={label}>Dosyalar</label>
        <div className="flex flex-wrap gap-2">
          <label className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer hover:bg-slate-50">
            <Camera className="w-4 h-4" /> Fotoğraf çek / seç
            <input type="file" accept="image/*" multiple className="hidden" onChange={e => { add(e.target.files); e.target.value = ''; }} />
          </label>
          <label className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer hover:bg-slate-50">
            <Paperclip className="w-4 h-4" /> Excel / PDF
            <input type="file" accept=".xlsx,.xls,.pdf,application/pdf" multiple className="hidden" onChange={e => { add(e.target.files); e.target.value = ''; }} />
          </label>
        </div>
        {kept.length + files.length > 0 && (
          <ul className="mt-2 space-y-1">
            {kept.map(f => (
              <li key={f.path} className="flex items-center gap-2 text-xs bg-slate-50 rounded-lg px-2.5 py-1.5">
                {f.type.startsWith('image/') ? <ImageIcon className="w-3.5 h-3.5 text-sky-600" /> : <FileSpreadsheet className="w-3.5 h-3.5 text-[#008F79]" />}
                <span className="flex-1 min-w-0 truncate">{f.name}</span>
                <button onClick={() => setRemoved([...removed, f.path])} aria-label="Kaldır" className="p-0.5 text-slate-500 hover:text-rose-600"><X className="w-3.5 h-3.5" /></button>
              </li>
            ))}
            {files.map((f, i) => (
              <li key={i} className="flex items-center gap-2 text-xs bg-slate-50 rounded-lg px-2.5 py-1.5">
                {f.type.startsWith('image/') ? <ImageIcon className="w-3.5 h-3.5 text-sky-600" /> : <FileSpreadsheet className="w-3.5 h-3.5 text-[#008F79]" />}
                <span className="flex-1 min-w-0 truncate">{f.name}</span>
                <span className="text-slate-500 tabular-nums">{Math.max(1, Math.round(f.size / 1024))} KB</span>
                <button onClick={() => setFiles(files.filter((_, k) => k !== i))} aria-label="Kaldır" className="p-0.5 text-slate-500 hover:text-rose-600"><X className="w-3.5 h-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <label className={label}>Not (isteğe bağlı)</label>
        <input value={note} onChange={e => setNote(e.target.value)} placeholder="Ör. acil, proje fiyatı, peşin" className={input} />
      </div>
      <div>
        <label className={label}>Kim hazırlasın?</label>
        <div className="flex flex-wrap gap-2">
          {others.map(a => (
            <button key={a.id} type="button" onClick={() => { picked.current = true; setTo(a.id); }}
              className={`px-3 py-2 rounded-xl border text-sm font-bold ${to === a.id ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-700 border-slate-200'}`}>{a.fullName}</button>
          ))}
          <button type="button" onClick={() => { picked.current = true; setTo(meId); }}
            className={`px-3 py-2 rounded-xl border text-sm font-bold ${to === meId ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-700 border-slate-200'}`}>Ben hazırlayacağım</button>
        </div>
      </div>
      {err && <div className="text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
      <button onClick={save} disabled={!!busy} className="w-full py-2.5 rounded-xl bg-brand-600 text-white font-bold flex items-center justify-center gap-2 disabled:opacity-50">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} {busy || (edit || to === meId ? 'Kaydet' : 'Kaydet ve gönder')}
      </button>
    </Modal>
  );
};

/** Talep detayı: dosyalar, not; "Teklif gir" ile müşteri dolu teklif formu açılır (PDF'ten / yazıdan doldurulabilir) */
const RequestDetail: React.FC<{
  req: QuoteRequest; flow: ReqFlow; meId: string; isAdmin: boolean; onEditQuote?: (id: string) => void; onApproved?: (id: string) => void; onReviseApproved?: (q: Quote, note: string) => Promise<void>; customers: Customer[]; assignees: Assignee[]; names: Map<string, string>; canEdit: boolean; canDelete: boolean;
  onSaved: (r: QuoteRequest) => void; onDraft: (d: Partial<Quote>) => void;
  onOpenQuote: (id: string) => void; onClose: () => void;
  onExcelQuote: (file: File, amount: number, currency: 'TRY' | 'USD' | 'EUR') => Promise<void>;
  wide?: boolean;
}> = ({ req, flow, meId, isAdmin, onEditQuote, onApproved, onReviseApproved, customers, assignees, names, canEdit, canDelete, onSaved, onDraft, onOpenQuote, onExcelQuote, onClose, wide }) => {
  // Talep açıldı (ya da açıkken değişti): kırmızı işaret söner
  useEffect(() => { markRequestSeen(req, meId, isAdmin); markQuoteSeen(flow.quote); }, [req, meId, isAdmin, flow.quote?.revisedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  // Excel teklif yükle: dosya + isteğe bağlı tutar
  const [xlsOpen, setXlsOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [xls, setXls] = useState<File | null>(null);
  const [amount, setAmount] = useState('');
  const [cur, setCur] = useState<'TRY' | 'USD' | 'EUR'>('TRY');
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  // Dosya bağlantıları yalnız detay açılınca alınır
  useEffect(() => {
    let off = false;
    Promise.all(req.files.map(async f => [f.path, await fileUrl(f.path).catch(() => '')] as const))
      .then(list => { if (!off) setUrls(Object.fromEntries(list)); });
    return () => { off = true; };
  }, [req.id, req.files.map(f => f.path).join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<void>, msg: string) => {
    setErr(''); setBusy(msg);
    try { await fn(); } catch (e) { setErr((e as Error)?.message || 'Olmadı'); } finally { setBusy(''); }
  };
  const patch = (p: Parameters<typeof patchRequest>[1], msg = 'Kaydediliyor…') => run(async () => onSaved(await patchRequest(req.id, p)), msg);
  const city = customers.find(c => c.name === req.customerName)?.city;
  // Müşteri + not dolu teklif formu (kaydedince talebe bağlanır)
  const manualQuote = () => {
    onDraft({ customerName: req.customerName, ...(city ? { city } : {}), ...(req.note ? { notes: `Talep notu: ${req.note}` } : {}) });
    if (req.status === 'yeni') patchRequest(req.id, { status: 'hazirlaniyor' }).then(r => onSaved(r), () => undefined);
  };
  const closed = req.status === 'yuklendi' || req.status === 'iptal';
  const held = isHeld(req) && !!req.quoteId;
  // Onaylayabilen: yönetici ya da talebi giren (teklifi kendisi hazırlamadıysa)
  const canApprove = isAdmin || (req.createdBy === meId && req.assignedTo !== meId);

  if (editOpen && canEdit && !closed) return (
    <RequestForm customers={customers} assignees={assignees} meId={meId} shared={null} edit={req} wide={wide}
      onClose={() => setEditOpen(false)} onSaved={r => { setEditOpen(false); onSaved(r); }} />
  );

  return (
    <Modal title={req.customerName} sub={`${names.get(req.createdBy || '') || 'Ekip'} · ${new Date(req.createdAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}`} onClose={onClose} wide={wide} job={{ requestId: req.id, quoteId: req.quoteId, src: 'talep' }}>
      <div className="flex items-center gap-2 flex-wrap">
        {pill(req)}
        {req.quoteId && <button onClick={() => onOpenQuote(req.quoteId!)} className="text-xs font-bold text-brand-700 inline-flex items-center gap-1 hover:underline">Teklifi aç <ExternalLink className="w-3 h-3" /></button>}
        <span className="flex-1" />
        {canEdit && !closed && (
          <button onClick={() => setEditOpen(true)} disabled={!!busy} className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-brand-700 inline-flex items-center gap-1"><PencilLine className="w-3.5 h-3.5" /> Düzenle</button>
        )}
      </div>
      {held && (
        <CheckBox isAdmin={isAdmin} req={req} flow={flow} names={names} canApprove={canApprove} canFix={canEdit && (req.assignedTo === meId || isAdmin)} busy={busy}
          onOpen={() => onOpenQuote(req.quoteId!)} onFix={onEditQuote ? () => onEditQuote(req.quoteId!) : undefined}
          onApprove={() => run(async () => { onSaved(await patchRequest(req.id, { status: 'yuklendi', checkState: 'onaylandi' })); onApproved?.(req.quoteId!); }, 'Kaydediliyor…')}
          onRevise={note => run(async () => onSaved(await patchRequest(req.id, { checkState: 'revize', checkNote: note })), 'Gönderiliyor…')}
          onResubmit={() => patch({ checkState: 'bekliyor' }, 'Gönderiliyor…')} />
      )}
      {onReviseApproved && req.status === 'yuklendi' && flow.quote?.status === 'onaylandi' && (
        <ReviseDone busy={busy} approved={flow.quote} onSend={note => run(() => onReviseApproved(flow.quote!, note), 'Gönderiliyor…')} />
      )}
      {canApprove && req.status === 'yuklendi' && req.quoteId && flow.quote && flow.quote.status !== 'onaylandi' && (
        <ReviseDone busy={busy} onSend={note => run(async () => onSaved(await patchRequest(req.id, { status: 'hazirlaniyor', checkState: 'revize', checkNote: note })), 'Gönderiliyor…')} />
      )}
      {req.checkState === 'onaylandi' && req.status === 'yuklendi' && (
        <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 inline-flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4" /> Teklif kontrol edildi{req.checkedBy ? ` · ${names.get(req.checkedBy) || ''}` : ''}{req.checkedAt ? ` · ${new Date(req.checkedAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
        </div>
      )}
      {req.status === 'iptal' && (req.cancelReason || req.cancelledAt) && (
        <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-sm text-slate-700">
          <b>İptal nedeni:</b> {req.cancelReason || 'Belirtilmemiş'}
          {(req.cancelledBy || req.cancelledAt) && <span className="block text-[11px] text-slate-500 mt-0.5">{[names.get(req.cancelledBy || ''), req.cancelledAt && new Date(req.cancelledAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })].filter(Boolean).join(' · ')}</span>}
        </div>
      )}
      <FlowTimeline r={req} f={flow} names={names} />
      {req.note && <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-amber-900"><b>Not:</b> {req.note}</div>}
      {req.rawText && (
        <div>
          <div className={label}>Talep yazısı</div>
          <pre className="whitespace-pre-wrap font-sans text-sm bg-slate-50 rounded-xl px-3 py-2 max-h-48 overflow-y-auto">{req.rawText}</pre>
        </div>
      )}
      <ReviseNotes req={req} quote={flow.quote} />
      {req.files.length > 0 && (
        <div>
          <div className={label}>Dosyalar</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {req.files.map(f => (
              <a key={f.path} href={urls[f.path] || undefined} target="_blank" rel="noopener noreferrer"
                className="block rounded-xl border border-slate-200 overflow-hidden hover:border-brand-300">
                {f.type.startsWith('image/')
                  ? (urls[f.path] ? <img src={urls[f.path]} alt={f.name} className="w-full h-32 object-cover" /> : <div className="h-32 flex items-center justify-center"><Loader2 className="w-4 h-4 animate-spin text-slate-400" /></div>)
                  : <div className="h-32 flex flex-col items-center justify-center gap-1 text-slate-600"><FileSpreadsheet className="w-7 h-7 text-[#008F79]" /><span className="text-[11px] px-2 truncate max-w-full">{f.name}</span></div>}
              </a>
            ))}
          </div>
        </div>
      )}

      {err && <div className="text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
      {canEdit && !closed && (
        <div className="space-y-2">
          {!held && <>
          <button onClick={manualQuote} disabled={!!busy}
            className="w-full py-2.5 rounded-xl bg-brand-600 text-white font-bold flex items-center justify-center gap-2 disabled:opacity-40">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            {busy || 'Teklif gir'}
          </button>
          <button onClick={() => setXlsOpen(o => !o)} disabled={!!busy}
            className="w-full py-2.5 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-800 font-bold flex items-center justify-center gap-2 disabled:opacity-40">
            <FileSpreadsheet className="w-4 h-4" /> Excel teklif yükle
          </button>
          {xlsOpen && (
            <div className="rounded-2xl border border-emerald-200 bg-white p-3 space-y-2.5">
              <label className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 w-fit">
                <Paperclip className="w-4 h-4" /> {xls ? 'Dosyayı değiştir' : 'Excel dosyasını seç'}
                <input type="file" accept=".xlsx,.xls,.csv,.pdf,application/pdf" className="hidden" onChange={e => { setXls(e.target.files?.[0] || null); e.target.value = ''; }} />
              </label>
              {xls && <div className="flex items-center gap-2 text-xs bg-slate-50 rounded-lg px-2.5 py-1.5"><FileSpreadsheet className="w-3.5 h-3.5 text-[#008F79]" /><span className="flex-1 min-w-0 truncate">{xls.name}</span></div>}
              <div>
                <div className="text-[11px] font-bold text-slate-600 mb-1">Teklif tutarı (isteğe bağlı, KDV dahil)</div>
                <div className="flex gap-2">
                  <input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" placeholder="Boş bırakılabilir" className={`${input} flex-1`} />
                  <select value={cur} onChange={e => setCur(e.target.value as 'TRY')} className="px-2 rounded-xl border border-slate-200 text-sm bg-white">
                    <option value="TRY">TL</option><option value="USD">USD</option><option value="EUR">EUR</option>
                  </select>
                </div>
              </div>
              <button disabled={!xls || !!busy} onClick={() => xls && run(async () => { await onExcelQuote(xls, parseNum(amount), cur); onClose(); }, 'Yükleniyor…')}
                className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-bold flex items-center justify-center gap-2 disabled:opacity-40">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />} {busy || 'Yükle ve talebi kapat'}
              </button>
              <p className="text-[11px] text-slate-500">Teklif no verilmez; teklif Teklifler'de görünür, Excel dosyası bu talepte saklanır.</p>
            </div>
          )}
          </>}
          <div className="flex gap-2 text-xs">
            {req.status === 'yeni' && <button onClick={() => patch({ status: 'hazirlaniyor' })} disabled={!!busy} className="px-3 py-1.5 rounded-lg border border-slate-200 font-bold">Hazırlıyorum</button>}
            {!cancelOpen && <button onClick={() => setCancelOpen(true)} disabled={!!busy} className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 font-bold">Talebi iptal et</button>}
          </div>
          {cancelOpen && <CancelForm busy={busy} onCancel={() => setCancelOpen(false)} onSend={reason => run(async () => { onSaved(await patchRequest(req.id, { status: 'iptal', cancelReason: reason })); setCancelOpen(false); }, 'İptal ediliyor…')} />}
          {!held && <p className="text-[11px] text-slate-500">Teklif gir: müşteri ve talep notu dolu teklif formu açılır. Formda "PDF'ten doldur" kullanılabilir. Kaydedince talep "Teklif yüklendi" olur. Teklifi müşteriye Excel olarak gönderdiyseniz "Excel teklif yükle" ile dosyayı yükleyin; teklif no'suz teklif açılır.{!isAdmin && ' Teklif kaydedilince önce kontrole gider; kontrol edilince Teklifler\'de görünür.'}</p>}
        </div>
      )}
      {(canEdit || canDelete) && (
        <div className="flex items-center justify-between gap-2">
          {canEdit && req.status === 'iptal' ? <button onClick={() => patch({ status: 'yeni' })} className="text-xs font-bold text-brand-700">Talebi yeniden aç</button>
            : canEdit && isWaSent(req) ? <button onClick={() => patch({ status: 'hazirlaniyor', note: (req.note || '').replace(` · ${WA_SENT}`, '').replace(WA_SENT, '') })} className="text-xs font-bold text-brand-700">Talebi yeniden aç</button> : <span />}
          {canDelete && <button onClick={() => { if (confirm(`"${req.customerName}" talebi silinsin mi?`)) run(async () => { onSaved(await removeRequest(req.id)); onClose(); }, 'Siliniyor…'); }}
            disabled={!!busy} className="text-xs font-bold text-rose-700 inline-flex items-center gap-1"><Trash2 className="w-3.5 h-3.5" /> Talebi sil</button>}
        </div>
      )}
    </Modal>
  );
};

/** Teklif kontrolü (iç kontrol; müşteri onayı değil): kontrol bekliyor → Kontrol ettim / Revize iste; revize istendi → Teklifi düzelt / Tekrar kontrole gönder */
const CheckBox: React.FC<{
  req: QuoteRequest; flow: ReqFlow; names: Map<string, string>; canApprove: boolean; canFix: boolean; isAdmin: boolean; busy: string;
  onOpen: () => void; onFix?: () => void; onApprove: () => void; onRevise: (note: string) => void; onResubmit: () => void;
}> = ({ req, flow, names, canApprove, canFix, isAdmin, busy, onOpen, onFix, onApprove, onRevise, onResubmit }) => {
  const [rev, setRev] = useState(false);
  const q = flow.quote;
  const waiting = req.checkState === 'bekliyor';
  // Fazla iskontolu teklifi yalnız yönetici kabul eder (sunucu da denetler); talebi giren revize isteyebilir
  const canAccept = canApprove && (isAdmin || !q?.discountNote);
  const when = (s?: string | null) => (s ? ` · ${new Date(s).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}` : '');
  return (
    <div className={`rounded-2xl border p-3 space-y-2.5 ${waiting ? 'border-indigo-200 bg-indigo-50/60' : 'border-rose-200 bg-rose-50/60'}`}>
      <div className="flex items-start gap-2">
        {waiting ? <ShieldCheck className="w-5 h-5 text-indigo-600 shrink-0" /> : <RotateCcw className="w-5 h-5 text-rose-600 shrink-0" />}
        <div className="flex-1 min-w-0">
          <div className={`font-black ${waiting ? 'text-indigo-900' : 'text-rose-800'}`}>{waiting ? (req.checkNote ? 'Revize yüklendi · kontrol bekliyor' : 'Teklif kontrol bekliyor') : 'Revize istendi'}</div>
          <div className="text-xs text-slate-600">
            {waiting
              ? (canApprove ? "Teklifi inceleyin; doğruysa \"Kontrol ettim\" deyin, yanlış ya da eksikse revize isteyin. Kontrol edilince Teklifler'de görünür." : "Kontrol edilince Teklifler'de görünür; müşteriye göndermeden önce kontrolü bekleyin.")
              : `${(req.checkedBy && names.get(req.checkedBy)) || 'Yönetici'}${when(req.checkedAt)}`}
          </div>
        </div>
        {q && (
          <button onClick={onOpen} className="text-right shrink-0 max-w-[45%]">
            {q.quoteNumber && q.quoteNumber !== '-' && <span className="block text-[11px] font-bold text-slate-500">No {quoteNo(q)}</span>}
            {q.totalAmount > 0 && <span className="block text-sm font-black text-slate-900 tabular-nums leading-tight">{quoteAmountParts(q).map((x, i) => <span key={i} className="block whitespace-nowrap">{x}</span>)}</span>}
          </button>
        )}
      </div>
      {req.checkNote && <div className={`rounded-xl bg-white border px-3 py-2 text-sm whitespace-pre-wrap ${waiting ? 'border-indigo-200 text-slate-700' : 'border-rose-200 text-rose-900'}`}><b>{waiting ? 'İstenen düzeltme:' : 'Düzeltilecek:'}</b> {req.checkNote}</div>}
      {q?.discountNote && <div className="rounded-xl border border-rose-200 bg-white px-3 py-2 text-sm text-rose-900 break-words"><b>Fazla iskonto sebebi:</b> {q.discountNote}{q.discountNoteBy ? ` · ${q.discountNoteBy}` : ''}{!canAccept && canApprove && <div className="text-[11px] text-rose-700">Yalnız yönetici kabul edebilir.</div>}</div>}
      <button onClick={onOpen} className="w-full py-2 rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-700 flex items-center justify-center gap-1.5"><ExternalLink className="w-4 h-4" /> Teklifi incele</button>
      {canApprove && waiting && !rev && (
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => setRev(true)} disabled={!!busy} className="py-2.5 rounded-xl border border-rose-300 bg-white text-rose-700 font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"><RotateCcw className="w-4 h-4" /> Revize iste</button>
          <button onClick={onApprove} disabled={!!busy || !canAccept} className="py-2.5 rounded-xl bg-emerald-600 text-white font-bold flex items-center justify-center gap-1.5 disabled:opacity-40">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} {busy || 'Kontrol ettim'}</button>
        </div>
      )}
      {canApprove && waiting && rev && <ReviseForm busy={busy} onCancel={() => setRev(false)} onSend={onRevise} />}
      {!waiting && canFix && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {onFix && <button onClick={onFix} disabled={!!busy} className="py-2.5 rounded-xl bg-brand-600 text-white font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"><PencilLine className="w-4 h-4" /> Teklifi düzelt</button>}
            <button onClick={onResubmit} disabled={!!busy} className={`py-2.5 rounded-xl border border-indigo-300 bg-white text-indigo-800 font-bold flex items-center justify-center gap-1.5 disabled:opacity-40 ${onFix ? '' : 'col-span-2'}`}><Send className="w-4 h-4" /> Tekrar kontrole gönder</button>
          </div>
          <p className="text-[11px] text-slate-500">Teklifi düzeltip kaydedince kendiliğinden yeniden kontrole gider.</p>
        </>
      )}
      {!waiting && canAccept && <button onClick={onApprove} disabled={!!busy} className="w-full py-2 rounded-xl border border-emerald-300 bg-white text-emerald-700 text-sm font-bold">Düzeltmeden kabul et</button>}
    </div>
  );
};

/** Talep iptali: neden yazılmadan iptal edilemez */
const CancelForm: React.FC<{ busy: string; onCancel: () => void; onSend: (reason: string) => void }> = ({ busy, onCancel, onSend }) => {
  const [text, setText] = useState('');
  const reason = text.trim();
  return (
    <div className="rounded-xl bg-white border border-rose-200 p-2.5 space-y-2">
      <div className="text-xs font-bold text-slate-700">İptal nedeni <span className="text-rose-600">(zorunlu)</span></div>
      <textarea value={text} onChange={e => setText(e.target.value)} rows={2} autoFocus placeholder="Ör. Yanlış talep, aynı talep iki kez girilmiş" className={`${input} resize-y`} />
      <div className="flex gap-2">
        <button onClick={onCancel} className="px-3 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-600">Vazgeç</button>
        <button onClick={() => onSend(reason)} disabled={!reason || !!busy} className="flex-1 py-2 rounded-xl bg-rose-600 text-white font-bold flex items-center justify-center gap-1.5 disabled:opacity-40">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />} {busy || 'Talebi iptal et'}</button>
      </div>
    </div>
  );
};

/**
 * Talep yazısının altında istenen revizeler: konuşmadaki "revize" kayıtları, teklifin aldığı numarayla (R1, R2…).
 * Numara, istek ile tamamlanması arasında kaydedilen düzeltmeden bulunur (istenmeden yapılan düzeltmeler de R sayısını artırır, sıra numarası tutmaz).
 */
const ReviseNotes: React.FC<{ req: QuoteRequest; quote?: Quote }> = ({ req, quote }) => {
  const chat = useJobChat();
  const job: JobRef = { requestId: req.id, quoteId: req.quoteId, src: 'talep' };
  const notes = (chat?.of(job) || []).filter(m => isRevise(m) && m.isQuestion);
  const [times, setTimes] = useState<{ rev: number; at: string }[]>([]);
  // Hiç revize istenmemiş talepte sorgu yok; eski istekler konuşmayla aynı sorgudan bir kez gelir
  const had = !!req.checkNote || notes.length > 0;
  const load = chat?.load;
  useEffect(() => { if (had && load) load(job).catch(() => undefined); }, [had, load, req.id, req.quoteId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!had || !req.quoteId) return;
    let off = false;
    fetchRevisionTimes(req.quoteId).then(t => { if (!off) setTimes(t); }, () => undefined);
    return () => { off = true; };
  }, [had, req.quoteId, quote?.rev, notes.filter(n => n.doneAt).length]);
  // Konuşma okunamadıysa en azından son istek görünür
  const rows = notes.length ? notes.map(m => {
    const from = Date.parse(m.createdAt), to = m.doneAt ? Date.parse(m.doneAt) + 60000 : 0;
    const rev = Math.max(0, ...times.filter(t => Date.parse(t.at) > from && Date.parse(t.at) <= to).map(t => t.rev));
    return { id: m.id, body: m.body, who: `${m.authorName} · ${new Date(m.createdAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}`, no: rev ? `R${revOf(quote?.quoteNumber) + rev}` : '', open: !m.doneAt };
  }) : req.checkNote ? [{ id: 'son', body: req.checkNote, who: '', no: '', open: req.checkState === 'revize' }] : [];
  if (!rows.length) return null;
  return (
    <div>
      <div className={label}>İstenen revizeler</div>
      <div className="rounded-xl bg-slate-50 divide-y divide-slate-200">
        {rows.map(r => (
          <div key={r.id} className="px-3 py-2">
            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              <span className={`rounded-full px-2 py-0.5 font-bold ${r.open ? 'bg-rose-100 text-rose-700' : 'bg-brand-100 text-brand-700'}`}>{r.no || (r.open ? 'Düzeltme bekleniyor' : 'Revize')}</span>
              <span className="min-w-0 truncate">{r.who}</span>
            </div>
            <div className="mt-1 text-sm whitespace-pre-wrap break-words">{r.body}</div>
          </div>
        ))}
      </div>
    </div>
  );
};

/** Yüklenmiş teklif için revize: talep yeniden hazırlanıyor + "Revize istendi" olur, teklif düzeltilip kontrol edilene dek Teklifler'de görünmez */
const ReviseDone: React.FC<{ busy: string; approved?: Quote; onSend: (note: string) => void }> = ({ busy, approved, onSend }) => {
  const [open, setOpen] = useState(false);
  return open ? (
    <div className="space-y-1.5">
      <ReviseForm busy={busy} onCancel={() => setOpen(false)} onSend={onSend} />
      {approved && <p className="text-[11px] font-semibold text-rose-700">{reviseApprovedHint(approved)}</p>}
      <p className="text-[11px] text-slate-500">Hazırlayana bildirim gider; teklif düzeltilip kontrol edilene dek Teklifler'de görünmez.</p>
    </div>
  ) : (
    <button onClick={() => setOpen(true)} disabled={!!busy} className="w-full py-2.5 rounded-xl border border-rose-300 bg-white text-rose-700 font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"><RotateCcw className="w-4 h-4" /> Revize iste</button>
  );
};
