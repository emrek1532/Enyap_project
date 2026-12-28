// Ana sayfa kartları (v1.47.0, Düzenle ile kapatılabilir): daha işe dönük ana sayfa kartları. Hepsi cihazdaki veriden (ek sorgu yok).
// Deneme: /preview3/app.html?p=home&cards=1
import React, { useMemo, useState } from 'react';
import { ClipboardList, Sparkles, CalendarRange, GitBranch, TrendingUp, Flag, HandCoins, AlertTriangle, PhoneCall, Timer, ChevronRight, X } from 'lucide-react';
import type { Collection, Customer, Quote, QuickNote } from '../types';
import type { PurchaseOrder } from '../lib/purchases';
import { isOpenPo, daysLeft, STAGES, stageOf } from '../lib/purchases';
import { REQUEST_STATUS, type QuoteRequest } from '../lib/requests';
import { isOrderWaiting, isPendingQuote, quoteNo } from '../lib/quoteRules';
import { workMs } from '../lib/workTime';
import { quoteTry, type Rates } from '../lib/rates';
import { estimatedBalance } from '../lib/mikroBalance';
import { dayOf } from '../lib/dates';
import { trNum } from '../lib/num';
import { card, Head, Row, Empty } from './HomeCardsDraft';

const lira = (v: number) => `₺ ${trNum(Math.round(v))}`;
const short = (v: number) => (v >= 1e6 ? `₺ ${trNum(v / 1e6, { maximumFractionDigits: 1 })} M` : lira(v));
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (n: number, from = new Date()) => { const d = new Date(from); d.setDate(d.getDate() + n); return ymd(d); };
const gap = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000);
const trDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const termDays = (t?: string) => { const m = /(\d+)\s*G[ÜU]N/i.exec(t || ''); return m ? Number(m[1]) : /pe[şs]in|kart/i.test(t || '') ? 0 : null; };

export type DraftData = { notes: QuickNote[]; meId: string; requests: QuoteRequest[]; purchases: PurchaseOrder[]; target: number; /** Talepler / siparişler indi mi */ reqReady?: boolean; poReady?: boolean; onDayReport?: () => void };
type Common = { quotes: Quote[]; collections: Collection[]; customers: Customer[]; rates: Rates; d: DraftData; onOpen: (where: string) => void };

/** Liste inmeden "yok" ya da 0 yazılmaz */
const WAIT = 'Yükleniyor…';

/** A. Bugün ne yapmalıyım: tüm modüllerden işler tek listede, önem sırasıyla (gecikmiş > bugün > para) */
export const SmartTodoCard: React.FC<Common> = ({ quotes, collections, rates, d, onOpen }) => {
  const today = ymd(new Date());
  const items = useMemo(() => {
    const out: { w: number; title: string; sub: string; chip: [string, 'red' | 'blue' | 'teal' | 'gray']; to: string }[] = [];
    for (const r of d.requests) if (r.assignedTo === d.meId && (r.status === 'yeni' || r.status === 'hazirlaniyor')) {
      const h = Math.round((Date.now() - new Date(r.createdAt).getTime()) / 3600000);
      out.push({ w: 90 + Math.min(h, 72) / 8, title: `Talebe teklif ver: ${r.customerName}`, sub: `${h} saattir bekliyor`, chip: ['Talep', h > 24 ? 'red' : 'blue'], to: 'requests' });
    }
    for (const q of quotes.filter(isOrderWaiting)) {
      const g = gap(dayOf(q.approvedAt), today);
      out.push({ w: 80 + g * 3, title: `Siparişe al: ${q.customerName}`, sub: `${quoteNo(q)} · ${lira(quoteTry(q, rates))} · ${g} gündür`, chip: ['Sipariş', g >= 2 ? 'red' : 'blue'], to: 'quotes' });
    }
    for (const p of d.purchases.filter(isOpenPo)) {
      const l = daysLeft(p.dueDate, today);
      if (l != null && l <= 0) out.push({ w: 85 - l * 2, title: `Tedarikçiyi ara: ${p.supplierName}`, sub: `${p.customerName ? `→ ${p.customerName} · ` : ''}${l < 0 ? `${-l} gün gecikti` : 'termin bugün'}`, chip: ['Satın Alma', 'red'], to: 'purchases' });
    }
    for (const c of collections) if (/çek|senet/i.test(c.method || '') && c.dueDate && c.dueDate >= today && c.dueDate <= addDays(2))
      out.push({ w: 70, title: `Çek vadesi: ${c.drawer || c.customerName}`, sub: `${lira(c.amount || 0)} · ${c.bankName || c.method}`, chip: [c.dueDate === today ? 'Bugün' : trDate(c.dueDate), 'teal'], to: 'collections' });
    for (const n of d.notes) if (!n.done && n.assignedTo === d.meId && n.remindAt && n.remindAt.slice(0, 10) <= today)
      out.push({ w: 65, title: n.content, sub: 'Görev', chip: ['Görev', n.remindAt.slice(0, 10) < today ? 'red' : 'gray'], to: 'notes' });
    return out.sort((a, b) => b.w - a.w);
  }, [quotes, collections, rates, d, today]);
  return (
    <section className={card}>
      <Head icon={Sparkles} title="Bugün ne yapmalıyım?" n={items.length} tone="red" />
      {items.length ? <ul className="px-2 sm:px-3 pb-2">{items.slice(0, 6).map((x, i) => <Row key={i} onClick={() => onOpen(x.to)} title={x.title} sub={x.sub} chip={x.chip} />)}</ul> : <Empty text={d.reqReady === false || d.poReady === false ? WAIT : 'Bugün için bekleyen iş yok.'} />}
      {items.length > 6 && <p className="px-5 pb-3 text-[12px] font-bold text-[#006DBB]">+{items.length - 6} iş daha</p>}
    </section>
  );
};

/** B. Bu hafta: 7 günlük şerit; her günde çek vadesi, sipariş termini, görev sayısı */
export const WeekStripCard: React.FC<Common> = ({ collections, d }) => {
  const days = Array.from({ length: 7 }, (_, i) => addDays(i));
  const by = (day: string) => ({
    cek: collections.filter(c => /çek|senet/i.test(c.method || '') && c.dueDate === day).reduce((a, c) => a + (c.amount || 0), 0),
    po: d.purchases.filter(p => isOpenPo(p) && p.dueDate === day).length,
    is: d.notes.filter(n => !n.done && n.assignedTo === d.meId && n.remindAt?.slice(0, 10) === day).length,
  });
  const GN = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
  return (
    <section className={card}>
      <Head icon={CalendarRange} title="Bu hafta" />
      <div className="grid grid-cols-7 gap-1 px-3 sm:px-4 pb-3">
        {days.map((day, i) => {
          const x = by(day);
          return (
            <div key={day} className={`rounded-2xl py-2 flex flex-col items-center gap-1 min-w-0 ${i === 0 ? 'bg-[#006DBB] text-white' : 'bg-[#F1F6FC] text-[#173F73]'}`}>
              <span className={`text-[11px] font-bold ${i === 0 ? 'text-white/80' : 'text-[#5E7491]'}`}>{GN[new Date(day).getDay()]}</span>
              <span className="text-[16px] font-black leading-none">{day.slice(8, 10)}</span>
              <span className="flex flex-col items-center gap-0.5 text-[11px] font-black leading-tight">
                {x.po > 0 && <span title="Sipariş termini">🚚 {x.po}</span>}
                {x.is > 0 && <span title="Görev">✓ {x.is}</span>}
                {x.cek > 0 && <span title="Çek vadesi" className={i === 0 ? '' : 'text-[#008F79]'}>{x.cek >= 1e6 ? `${trNum(x.cek / 1e6, { maximumFractionDigits: 1 })}M` : `${Math.round(x.cek / 1e3)}B`}</span>}
              </span>
            </div>
          );
        })}
      </div>
      <p className="px-5 pb-3 text-[11px] text-[#5E7491]">🚚 sipariş termini · ✓ görev · yeşil: çek/senet vadesi (TL)</p>
    </section>
  );
};

/** C. Satış hattı: talepten teslime her aşamada kaç iş var, nerede tıkanıyor. Aşamaya dokununca o işler geniş pencerede listelenir. */
type PipeStep = 'req' | 'pend' | 'wait' | 'po';
type PipePeriod = { kind: 'all' | 'week' | 'month' | 'custom'; from: string; to: string };
const PIPE_PERIODS: [PipePeriod['kind'], string][] = [['all', 'Hepsi'], ['week', 'Bu hafta'], ['month', 'Bu ay'], ['custom', 'Dönem']];
/** Seçili dönemin [başlangıç, bitiş] günü; 'Hepsi'de boş (süzme yok). Hafta pazartesi başlar. */
const pipeRange = (p: PipePeriod, today: string): [string, string] => {
  if (p.kind === 'week') { const wd = (new Date().getDay() + 6) % 7; return [addDays(-wd), today]; }
  if (p.kind === 'month') return [`${today.slice(0, 8)}01`, today];
  if (p.kind === 'custom' && (p.from || p.to)) return [p.from || '0000-01-01', p.to || '9999-12-31'];
  return ['', ''];
};
export type PipeOpeners = { onRequest?: (id: string) => void; onQuote?: (q: Quote) => void; onPurchase?: (id: string) => void };
export const PipelineCard: React.FC<Common & { open?: PipeOpeners }> = ({ quotes, rates, d, onOpen, open }) => {
  const [win, setWin] = useState<PipeStep | null>(null);
  const [per, setPerRaw] = useState<PipePeriod>(() => { try { return { kind: 'all', from: '', to: '', ...JSON.parse(localStorage.getItem('home-pipe-period') || '{}') }; } catch { return { kind: 'all', from: '', to: '' }; } });
  const setPer = (p: PipePeriod) => { setPerRaw(p); try { localStorage.setItem('home-pipe-period', JSON.stringify(p)); } catch { /* yok */ } };
  const today = ymd(new Date());
  const [from, to] = pipeRange(per, today);
  const inP = (v?: string | null) => !from || (!!v && dayOf(v) >= from && dayOf(v) <= to);
  // Dönem tarihi: talep = geliş, teklif = teklif tarihi, siparişe = onay tarihi, tedarik = sipariş tarihi
  const reqs = d.requests.filter(r => (r.status === 'yeni' || r.status === 'hazirlaniyor') && inP(r.createdAt));
  const pendQ = quotes.filter(q => isPendingQuote(q) && inP(q.createdAt));
  const waitQ = quotes.filter(q => isOrderWaiting(q) && inP(q.approvedAt));
  const po = d.purchases.filter(p => isOpenPo(p) && inP(p.orderDate || p.createdAt));
  const late = po.filter(p => (daysLeft(p.dueDate, today) ?? 1) < 0).length;
  const steps: [PipeStep, string, number, string, string?][] = [['req', 'Talep', reqs.length, 'requests'], ['pend', 'Teklif', pendQ.length, 'quotes'], ['wait', 'Siparişe', waitQ.length, 'quotes', waitQ.length ? 'red' : undefined], ['po', 'Tedarikte', po.length, 'purchases', late ? `${late} gecikti` : undefined]];
  return (
    <section className={card}>
      <Head icon={GitBranch} title="Satış hattı" />
      <div className="flex flex-wrap items-center gap-1.5 px-3 sm:px-4 pb-2">
        {PIPE_PERIODS.map(([k, l]) => (
          <button key={k} type="button" onClick={() => setPer({ ...per, kind: k, ...(k === 'custom' && !per.from ? { from: addDays(-30), to: today } : {}) })}
            className={`px-2.5 h-7 rounded-full text-[12px] font-bold ${per.kind === k ? 'bg-[#006DBB] text-white' : 'bg-[#F1F6FC] text-[#5E7491]'}`}>{l}</button>
        ))}
        {per.kind === 'custom' && (
          <span className="flex items-center gap-1 text-[12px] text-[#5E7491]">
            <input type="date" value={per.from} max={per.to || undefined} onChange={e => setPer({ ...per, from: e.target.value })} className="h-7 px-1.5 rounded-lg border border-[#DCEBF8] text-[12px] text-[#173F73]" aria-label="Başlangıç" />
            –
            <input type="date" value={per.to} min={per.from || undefined} onChange={e => setPer({ ...per, to: e.target.value })} className="h-7 px-1.5 rounded-lg border border-[#DCEBF8] text-[12px] text-[#173F73]" aria-label="Bitiş" />
          </span>
        )}
      </div>
      <div className="flex items-stretch gap-1 px-3 sm:px-4 pb-4">
        {steps.map(([k, l, n, to, warn], i) => (
          <React.Fragment key={l}>
            {i > 0 && <ChevronRight className="w-4 h-4 max-[400px]:w-3 max-[400px]:-mx-0.5 self-center text-[#9FB3CB] shrink-0" />}
            <button onClick={() => (n ? setWin(k) : onOpen(to))} className={`flex-1 min-w-0 rounded-2xl px-1.5 max-[400px]:px-0.5 py-2 text-center ${warn ? 'bg-[#FDECEC]' : 'bg-[#F1F6FC]'}`}>
              <span className={`block text-[20px] leading-6 font-black tabular-nums ${warn ? 'text-[#B42318]' : 'text-[#173F73]'}`}>{(k === 'req' && d.reqReady === false) || (k === 'po' && d.poReady === false) ? '…' : n}</span>
              <span className="block text-[11px] max-[400px]:text-[10px] font-bold text-[#5E7491] truncate">{l}</span>
              {warn && warn !== 'red' && <span className="block text-[11px] max-[400px]:text-[10px] font-black text-[#B42318] truncate">{warn}</span>}
            </button>
          </React.Fragment>
        ))}
      </div>
      {win && <PipelineModal step={win} reqs={reqs} pendQ={pendQ} waitQ={waitQ} po={po} rates={rates} today={today} open={open}
        onClose={() => setWin(null)} onAll={to => { setWin(null); onOpen(to); }} />}
    </section>
  );
};

const PIPE_TITLE: Record<PipeStep, [string, string, string]> = {
  req: ['Açık talepler', 'Teklif bekleyen müşteri talepleri', 'requests'],
  pend: ['Bekleyen teklifler', 'Müşteriden cevap beklenen teklifler', 'quotes'],
  wait: ['Siparişe alınacaklar', 'Onaylanmış, siparişe alınmamış teklifler', 'quotes'],
  po: ['Tedarikteki siparişler', 'Açık satın alma siparişleri, termine göre', 'purchases'],
};
const PAGE_NAME: Record<string, string> = { requests: 'Talepler', quotes: 'Teklifler', purchases: 'Satın Alma' };

const PipelineModal: React.FC<{ step: PipeStep; reqs: QuoteRequest[]; pendQ: Quote[]; waitQ: Quote[]; po: PurchaseOrder[]; rates: Rates; today: string;
  open?: PipeOpeners; onClose: () => void; onAll: (to: string) => void }> = ({ step, reqs, pendQ, waitQ, po, rates, today, open, onClose, onAll }) => {
  const [title, hint, to] = PIPE_TITLE[step];
  const dt = (v?: string | null) => (v ? dayOf(v).split('-').reverse().join('.') : '—');
  const money = (v: number) => `${trNum(v, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
  const ago = (v: string) => { const g = gap(dayOf(v), today); return g <= 0 ? 'bugün' : `${g} gün`; };
  const rowCls = 'w-full text-left px-3 sm:px-4 py-3 flex items-center gap-3 hover:bg-[#F5FAFE]';
  // Talep/sipariş başka sayfada açılır: pencere kapanır; teklif pencerenin üstünde açılır, liste kalır
  const go = (fn?: () => void) => () => { if (!fn) return; if (step === 'req' || step === 'po') onClose(); fn(); };
  const quoteRows = (list: Quote[], by: 'created' | 'approved') => [...list]
    .sort((a, b) => by === 'approved' ? (a.approvedAt || '').localeCompare(b.approvedAt || '') : (b.createdAt || '').localeCompare(a.createdAt || ''))
    .map(q => (
      <button key={q.id} type="button" onClick={go(open?.onQuote && (() => open.onQuote!(q)))} className={rowCls}>
        <span className="w-20 shrink-0">
          <b className="block text-sm text-[#0F2D57] tabular-nums">{quoteNo(q)}</b>
          <span className="block text-[11px] text-slate-500 tabular-nums">{dt(q.createdAt)}</span>
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-bold text-[#17365D] break-words">{q.customerName}</span>
          <span className="block text-[11px] text-slate-500">
            {by === 'approved' ? <span className="text-[#008A4E] font-semibold">Onay: {dt(q.approvedAt)} · {ago(q.approvedAt || q.createdAt)}</span> : <>{ago(q.createdAt)}{q.lostReason ? ` · ${q.lostReason}` : ''}</>}
            {q.city ? ` · ${q.city}` : ''}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <b className="block text-sm text-[#0F2D57] tabular-nums">{money(quoteTry(q, rates))}</b>
          {q.paymentTerm && <span className="block text-[11px] text-slate-500">{q.paymentTerm}</span>}
        </span>
      </button>
    ));
  const rows = step === 'req'
    ? [...reqs].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(r => (
      <button key={r.id} type="button" onClick={go(open?.onRequest && (() => open.onRequest!(r.id)))} className={rowCls}>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-bold text-[#17365D] break-words">{r.customerName}</span>
          {r.note && <span className="block text-[12px] text-slate-500 break-words line-clamp-2">{r.note}</span>}
        </span>
        <span className="shrink-0 text-right">
          <span className={`inline-block px-2 py-0.5 rounded-full border text-[11px] font-bold ${REQUEST_STATUS[r.status]?.cls || ''}`}>{REQUEST_STATUS[r.status]?.label || r.status}</span>
          <span className="block text-[11px] text-slate-500 tabular-nums mt-0.5">{dt(r.createdAt)} · {ago(r.createdAt)}</span>
        </span>
      </button>
    ))
    : step === 'pend' ? quoteRows(pendQ, 'created')
    : step === 'wait' ? quoteRows(waitQ, 'approved')
    : [...po].sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999')).map(p => {
      const l = daysLeft(p.dueDate, today);
      const st = stageOf(p);
      return (
        <button key={p.id} type="button" onClick={go(open?.onPurchase && (() => open.onPurchase!(p.id)))} className={rowCls}>
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-bold text-[#17365D] break-words">{p.supplierName}</span>
            <span className="block text-[12px] text-slate-500 break-words">{p.customerName ? `→ ${p.customerName}` : 'Stok için'} · {p.items.length} kalem</span>
          </span>
          <span className="shrink-0 text-right">
            <b className={`block text-[12px] tabular-nums ${l != null && l < 0 ? 'text-[#B42318]' : 'text-[#0F2D57]'}`}>
              {l == null ? 'Termin yok' : l < 0 ? `${-l} gün gecikti` : l === 0 ? 'Termin bugün' : `${l} gün kaldı`}
            </b>
            <span className="block text-[11px] text-slate-500">{STAGES.find(s => s.key === st)?.label || ''}{p.dueDate ? ` · ${dt(p.dueDate)}` : ''}</span>
          </span>
        </button>
      );
    });
  const total = step === 'pend' ? pendQ.reduce((t, q) => t + quoteTry(q, rates), 0) : step === 'wait' ? waitQ.reduce((t, q) => t + quoteTry(q, rates), 0) : null;
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-[#F1F6FC] w-full sm:max-w-4xl rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-4 sm:px-6 py-4 pt-safe-4 sm:pt-4 bg-gradient-to-br from-[#173F73] to-[#204D84] text-white flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <h3 className="font-black text-lg tracking-tight">{title}</h3>
            <p className="text-xs text-sky-200/80">{hint} · {rows.length}{total != null ? ` · ${money(total)} KDV dahil` : ''}</p>
          </div>
          <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0" aria-label="Kapat"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-3 sm:p-5">
          <div className="bg-white rounded-2xl border border-[#DCEBF8] divide-y divide-slate-100 overflow-hidden">{rows}</div>
        </div>
        <div className="px-3 sm:px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-[#DCEBF8] bg-white flex justify-end">
          <button type="button" onClick={() => onAll(to)} className="inline-flex items-center gap-1.5 px-4 h-10 rounded-xl bg-[#006DBB] text-white text-sm font-bold">
            {PAGE_NAME[to]}'de aç <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

/** D. Kazanılması muhtemel bekleyenler: tutar × firmanın son 12 aydaki onay oranı (beklenen ciro) */
export const LikelyWinsCard: React.FC<Common> = ({ quotes, rates, onOpen }) => {
  const list = useMemo(() => {
    const yearAgo = addDays(-365);
    const rate = new Map<string, [number, number]>();
    for (const q of quotes) if (dayOf(q.createdAt) >= yearAgo && q.status !== 'gonderildi') {
      const r = rate.get(q.customerName) || [0, 0]; r[1]++; if (q.status === 'onaylandi') r[0]++; rate.set(q.customerName, r);
    }
    return quotes.filter(isPendingQuote).map(q => {
      const r = rate.get(q.customerName); const p = r && r[1] >= 2 ? r[0] / r[1] : 0.3;
      return { q, p, v: quoteTry(q, rates), e: quoteTry(q, rates) * p };
    }).sort((a, b) => b.e - a.e);
  }, [quotes, rates]);
  const total = list.reduce((a, x) => a + x.e, 0);
  return (
    <section className={card}>
      <Head icon={TrendingUp} title="Kazanılması muhtemel" tone="teal" />
      <p className="px-5 -mt-1 pb-2 text-[12px] text-[#5E7491]">Bekleyenlerden beklenen ciro <b className="text-[#008F79]">{short(total)}</b></p>
      <ul className="px-2 sm:px-3 pb-2">{list.slice(0, 4).map(({ q, p, v }) => (
        <Row key={q.id} onClick={() => onOpen('quotes')} title={q.customerName} sub={`${quoteNo(q)} · ${lira(v)}`} chip={[`%${Math.round(p * 100)}`, p >= 0.6 ? 'teal' : p >= 0.4 ? 'blue' : 'gray']} />
      ))}</ul>
      <p className="px-5 pb-3 text-[11px] text-[#5E7491]">Yüzde: firmanın son 12 ayda onaylanan teklif oranı</p>
    </section>
  );
};

/** E. Hedef koçu (ay = teklif tarihi; Aylık Hedef kartı ve raporla aynı kural): hedefe kalan, iş günü başına gereken, bekleyenlerden karşılayabilecek olanlar */
export const TargetCoachCard: React.FC<Common> = ({ quotes, rates, d }) => {
  const now = new Date();
  const ym = ymd(now).slice(0, 7);
  const done = quotes.filter(q => q.status === 'onaylandi' && dayOf(q.createdAt).startsWith(ym)).reduce((a, q) => a + quoteTry(q, rates), 0);
  const left = Math.max(0, d.target - done);
  let work = 0; for (let x = new Date(now); x.getMonth() === now.getMonth(); x.setDate(x.getDate() + 1)) if (x.getDay() !== 0) work++;
  const pend = quotes.filter(isPendingQuote).map(q => quoteTry(q, rates)).sort((a, b) => b - a);
  let n = 0, s = 0; while (s < left && n < pend.length) s += pend[n++];
  const p = d.target ? Math.min(100, Math.round((done / d.target) * 100)) : 0;
  return (
    <section className={card}>
      <Head icon={Flag} title="Hedef koçu" />
      <div className="px-5 pb-4">
        <div className="h-2.5 rounded-full bg-[#E6F7F4] overflow-hidden"><div className="h-full rounded-full bg-gradient-to-r from-[#006DBB] to-[#00B49A]" style={{ width: `${p}%` }} /></div>
        <p className="mt-2 text-[13px] text-[#17365D] leading-snug">
          {!d.target
            ? <>Bu ay için satış hedefi girilmemiş. Aylık Hedef kartından girince burada günlük gereken tutar çıkar.</>
            : left > 0
            ? <>Hedefe <b>{lira(left)}</b> kaldı. Kalan <b>{work} iş gününde</b> günde <b className="text-[#006DBB]">{lira(left / Math.max(1, work))}</b> onay gerekiyor. {n > 0 && s >= left ? <>Bekleyenlerden en büyük <b>{n} teklif</b> onaylanırsa hedef tamam.</> : 'Bekleyen teklifler yetmiyor, yeni teklif lazım.'}</>
            : <>Bu ayın hedefi tamamlandı (<b>%{p}</b>). 🎉</>}
        </p>
      </div>
    </section>
  );
};

/** F. Vadesi gelen satışlar: onaylı tekliflerin ödeme vadesine (60 GÜN vb.) göre beklenen tahsilat */
export const ExpectedPaymentsCard: React.FC<Common> = ({ quotes, rates, onOpen }) => {
  const today = ymd(new Date()), end = addDays(14), back = addDays(-30);
  const list = quotes.filter(q => q.status === 'onaylandi' && termDays(q.paymentTerm) != null).map(q => ({ q, due: addDays(termDays(q.paymentTerm)!, new Date(dayOf(q.approvedAt || q.createdAt))) }))
    .filter(x => x.due >= back && x.due <= end).sort((a, b) => a.due.localeCompare(b.due));
  const sum = list.reduce((a, x) => a + quoteTry(x.q, rates), 0);
  return (
    <section className={card}>
      <Head icon={HandCoins} title="Vadesi gelen satışlar" tone="teal" onAll={() => onOpen('collections')} />
      <p className="px-5 -mt-1 pb-2 text-[12px] text-[#5E7491]">Önümüzdeki 14 gün beklenen <b className="text-[#008F79]">{short(sum)}</b></p>
      {list.length ? <ul className="px-2 sm:px-3 pb-2">{list.slice(0, 4).map(({ q, due }) => (
        <Row key={q.id} onClick={() => onOpen('customers')} title={q.customerName} sub={`${quoteNo(q)} · ${q.paymentTerm}`} right={lira(quoteTry(q, rates))} chip={[due < today ? 'Vadesi geçti' : due === today ? 'Bugün' : trDate(due), due < today ? 'red' : 'blue']} />
      ))}</ul> : <Empty text="14 gün içinde vadesi gelen satış yok." />}
    </section>
  );
};

/** G. Ödemesi geciken alacaklar: Mikro bakiyesi yüksek, uzun süredir tahsilat yapılmayan firmalar */
export const OverdueDebtorsCard: React.FC<Common> = ({ customers, collections, onOpen }) => {
  const today = ymd(new Date());
  const list = useMemo(() => customers.map(c => {
    const b = estimatedBalance(c, collections); if (!b || b.estimate <= 0) return null;
    const last = collections.filter(x => x.customerName === c.name).reduce((m, x) => (x.date > m ? x.date : m), '');
    return { name: c.name, amt: b.estimate, days: last ? gap(last, today) : 999 };
  }).filter((x): x is { name: string; amt: number; days: number } => !!x && x.days >= 45).sort((a, b) => b.amt - a.amt).slice(0, 4), [customers, collections, today]);
  return (
    <section className={card}>
      <Head icon={PhoneCall} title="Tahsilat için aranacaklar" n={list.length} tone="red" onAll={() => onOpen('customers')} />
      {list.length ? <ul className="px-2 sm:px-3 pb-2">{list.map(x => (
        <Row key={x.name} onClick={() => onOpen('customers')} title={x.name} sub={x.days >= 999 ? 'Hiç tahsilat yok' : `Son tahsilat ${x.days} gün önce`} right={lira(x.amt)} chip={[x.days >= 999 ? 'Yok' : `${x.days} gün`, x.days >= 90 ? 'red' : 'gray']} />
      ))}</ul> : <Empty text="45 günü geçen alacak yok." />}
      <p className="px-5 pb-3 text-[11px] text-[#5E7491]">Mikro bakiyesi − sonraki tahsilatlar; 45+ gündür ödeme yok</p>
    </section>
  );
};

/** H. Müşteriye haber verilecek gecikmeler: termini geçen tedarikçi siparişleri, müşteri adıyla */
export const LateForCustomerCard: React.FC<Common> = ({ d, onOpen }) => {
  const today = ymd(new Date());
  const list = d.purchases.filter(p => isOpenPo(p) && p.customerName && (daysLeft(p.dueDate, today) ?? 1) < 0)
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '')).slice(0, 4);
  return (
    <section className={card}>
      <Head icon={AlertTriangle} title="Müşteriye haber ver" n={list.length} tone="red" />
      {list.length ? <ul className="px-2 sm:px-3 pb-2">{list.map(p => (
        <Row key={p.id} onClick={() => onOpen('purchases')} title={p.customerName!} sub={`${p.supplierName} · ${p.items.length} kalem`} chip={[`${-(daysLeft(p.dueDate, today) || 0)} gün gecikti`, 'red']} />
      ))}</ul> : <Empty text={d.poReady === false ? WAIT : 'Müşteriyi bekleten gecikme yok.'} />}
      <p className="px-5 pb-3 text-[11px] text-[#5E7491]">Tedarikçi termini geçti; müşteriyi aramadan önce yeni tarihi öğren</p>
    </section>
  );
};

/** I. Talep hızı: talepten teklife ortalama süre ve en uzun bekleyen açık talepler */
export const RequestSpeedCard: React.FC<Common> = ({ quotes, d, onOpen }) => {
  const done = d.requests.filter(r => r.quoteId).map(r => { const q = quotes.find(x => x.id === r.quoteId); const a = Date.parse(r.createdAt), b = q ? Date.parse(q.createdAt) : NaN; return b >= a ? workMs(a, b) / 3600000 : null; }).filter((h): h is number => h != null && h >= 0);
  const avg = done.length ? done.reduce((a, b) => a + b, 0) / done.length : null;
  const open = d.requests.filter(r => r.status === 'yeni' || r.status === 'hazirlaniyor').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const hrs = (iso: string) => Math.round((Date.now() - new Date(iso).getTime()) / 3600000);
  return (
    <section className={card}>
      <Head icon={Timer} title="Talep hızı" onAll={() => onOpen('requests')} />
      <div className="grid grid-cols-2 gap-2 px-4 sm:px-5 pb-2">
        <div className="rounded-2xl bg-[#F1F6FC] px-3 py-2"><span className="block text-[11px] font-bold text-[#5E7491]">Teklife dönüş (ort.)</span><span className="block text-[18px] font-black text-[#173F73]">{avg == null ? '—' : avg < 24 ? `${Math.round(avg)} saat` : `${trNum(avg / 24, { maximumFractionDigits: 1 })} gün`}</span></div>
        <div className={`rounded-2xl px-3 py-2 ${open.some(r => hrs(r.createdAt) > 24) ? 'bg-[#FDECEC] text-[#B42318]' : 'bg-[#E6F7F4] text-[#008F79]'}`}><span className="block text-[11px] font-bold">Açık talep</span><span className="block text-[18px] font-black">{d.reqReady === false ? '…' : open.length}</span></div>
      </div>
      <ul className="px-2 sm:px-3 pb-2">{open.slice(0, 3).map(r => <Row key={r.id} onClick={() => onOpen('requests')} title={r.customerName} sub={r.note || undefined} chip={[`${hrs(r.createdAt)} saat`, hrs(r.createdAt) > 24 ? 'red' : 'blue']} />)}</ul>
    </section>
  );
};

/** Gün sonu raporu (yalnız yönetici): bugünün sayıları cihaz verisinden; dokununca rapor (kim ne yaptı, kime verildi) açılır */
export const DayReportCard: React.FC<Common> = ({ quotes, collections, rates, d }) => {
  const today = ymd(new Date());
  const on = (iso?: string | null) => !!iso && dayOf(iso) === today;
  const reqs = d.requests.filter(r => on(r.createdAt));
  const tiles: [string, number | string][] = [
    ['Talep', d.reqReady === false ? '…' : reqs.length],
    ['Teklif', quotes.filter(q => on(q.createdAt)).length],
    ['Onay', quotes.filter(q => on(q.approvedAt)).length],
    ['Siparişe alındı', quotes.filter(q => on(q.processedAt)).length],
    ['Satın alma', d.poReady === false ? '…' : d.purchases.filter(p => on(p.createdAt)).length],
    ['Tahsilat', collections.filter(c => on(c.createdAt)).length],
  ];
  const tl = collections.filter(c => on(c.createdAt) && !/iade/i.test(c.method || '')).reduce((a, c) => a + quoteTry({ totalAmount: c.amount || 0, currency: (c.currency || 'TRY') as Quote['currency'] } as Quote, rates), 0);
  const open = () => d.onDayReport?.();
  return (
    <section className={`${card} cursor-pointer`} onClick={open}>
      <Head icon={ClipboardList} title="Gün sonu raporu" />
      <div className="grid grid-cols-3 gap-2 px-4 sm:px-5 pb-2">
        {tiles.map(([l, n]) => (
          <div key={l} className="rounded-2xl bg-[#F1F6FC] px-3 py-2">
            <span className="block text-[18px] font-black text-[#173F73] tabular-nums">{n}</span>
            <span className="block text-[11px] font-bold text-[#5E7491]">{l}</span>
          </div>
        ))}
      </div>
      <div className="px-5 pb-3 flex items-center gap-2 text-[12px] font-bold text-[#006DBB]">
        <span className="flex-1">{tl > 0 ? `Bugün tahsilat ${lira(tl)}` : 'Bugün kim ne yaptı, kime ne verildi'}</span>
        <span className="flex items-center">Raporu aç <ChevronRight className="w-4 h-4" /></span>
      </div>
    </section>
  );
};
