import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Eye, Loader2, Search, X } from 'lucide-react';
import { Collection, Customer, Expense, Quote } from '../types';
import { foldName } from '../lib/customerInsights';
import { dayOf, localDay } from '../lib/dates';
import { CURRENCY_LABEL, formatQuoteAmount } from '../lib/money';
import { trMoney, trNum } from '../lib/num';
import { quoteNo, splitReason, viewStatus } from '../lib/quoteRules';
import { STATUS_LABEL } from '../lib/constants';
import { useRates } from '../lib/rates';
import { MONTHS, MonthRow, PDF_PARTS, PdfPart, ReportPeriod, SalesReport, buildSalesReport, compact, compareRows, deltaShort, pct, ratio, tl, trDate } from '../lib/salesReport';
import { Targets, useSetting } from '../lib/settings';
import type { CardRange } from './CustomerAccount';
import { DateInput } from './DateInput';
import { PREPARER, PrintSection, sendReportFile, useReportSender } from './ReportPrint';

interface ReportsPanelProps {
  quotes: Quote[];
  collections: Collection[];
  expenses: Expense[];
  customers?: Customer[];
  /** Listedeki teklife dokununca teklif penceresi */
  onOpenQuote?: (q: Quote) => void;
  /** Firmaya dokununca Müşteriler'de cari kartı */
  onOpenCustomer?: (name: string, range?: CardRange) => void;
}

const BLUE = '#006DBB', PALE = '#BFD3E6';
const store = {
  get: (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k: string, v: string) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* yer yok */ } },
};

/** Sayfa bölümü: ad + veriden çıkan sonucu söyleyen başlık (PDF ile aynı cümle) */
const Section: React.FC<{ name: string; title: string; note?: React.ReactNode; right?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ name, title, note, right, className = '', children }) => (
  <section className={`bg-white rounded-2xl border border-[#E2EAF3] p-4 sm:p-6 min-w-0 ${className}`}>
    <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
      <div className="min-w-0">
        <p className="text-xs font-bold text-[#006DBB]">{name}</p>
        <h3 className="mt-0.5 text-base sm:text-lg font-extrabold text-[#0B2343] leading-snug text-balance">{title}</h3>
        {note && <p className="mt-1 text-xs text-[#5E7491] leading-relaxed">{note}</p>}
      </div>
      {right}
    </div>
    {children}
  </section>
);

/** Sütun grafiği: kutunun genişliğine sığar, üstüne gelince / dokununca o ayın rakamları */
const Columns: React.FC<{ name: string; labels: string[]; series: { label: string; color: string; values: number[] }[]; goal?: number; tip: (i: number) => [string, string][]; tipTitle: (i: number) => string }> = ({ name, labels, series, goal, tip, tipTitle }) => {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 640));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => setHover(null), [labels.length]);
  const H = 240, T = 20, B = 26, Lx = 42;
  const max = Math.max(goal || 0, 1, ...series.flatMap(s => s.values));
  const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw)!;
  const ticks: number[] = []; for (let v = 0; v < max + step * 0.999; v += step) ticks.push(v);
  const top = ticks[ticks.length - 1], base = H - B, y = (v: number) => T + (base - T) * (1 - v / top);
  const gw = (W - Lx) / Math.max(1, labels.length), n = series.length;
  const bw = Math.max(2, Math.min(24, (gw * 0.7 - 2 * (n - 1)) / n)), every = Math.max(1, Math.ceil((labels.some(l => l.length > 4) ? 54 : 32) / gw));
  const tipW = 210;
  return (
    <div ref={box} className="relative" onMouseLeave={() => setHover(null)}>
      <svg width={W} height={H} className="block" role="img" aria-label={name}>
        {ticks.map(t => <g key={t}><line x1={Lx} x2={W} y1={y(t)} y2={y(t)} stroke={t ? '#E8EEF5' : '#B9C7D6'} /><text x={Lx - 6} y={y(t) + 3.5} textAnchor="end" fontSize={10.5} fill="#5E7491">{t ? compact(t) : '0'}</text></g>)}
        {labels.map((lb, i) => {
          const x0 = Lx + gw * i + (gw - (bw * n + 2 * (n - 1))) / 2;
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
              <rect x={Lx + gw * i} y={T - 14} width={gw} height={base - T + 34} fill={hover === i ? '#F1F6FC' : 'transparent'} />
              {series.map((s, si) => {
                const v = s.values[i] || 0; if (!(v > 0)) return null;
                const h = Math.max(1.5, base - y(v)), x = x0 + si * (bw + 2), r = Math.min(4, h, bw / 2);
                return <path key={si} fill={s.color} d={`M${x},${base} V${base - h + r} Q${x},${base - h} ${x + r},${base - h} H${x + bw - r} Q${x + bw},${base - h} ${x + bw},${base - h + r} V${base} Z`} />;
              })}
              {i % every === 0 && <text x={Lx + gw * i + gw / 2} y={base + 17} textAnchor="middle" fontSize={11} fill="#334E6E">{lb}</text>}
            </g>
          );
        })}
        {!!goal && <line x1={Lx} x2={W} y1={y(goal)} y2={y(goal)} stroke="#334E6E" strokeWidth={1.5} strokeDasharray="6 4" pointerEvents="none" />}
      </svg>
      {hover !== null && hover < labels.length && (
        <div className="absolute top-0 pointer-events-none bg-[#0B2343] text-white text-xs rounded-xl px-3 py-2 shadow-lg z-10" style={{ width: tipW, left: Math.max(0, Math.min(W - tipW, Lx + gw * (hover + 0.5) + (Lx + gw * (hover + 0.5) > W / 2 ? -tipW - gw / 2 : gw / 2))) }}>
          <div className="font-bold mb-1">{tipTitle(hover)}</div>
          {tip(hover).map(([a, b]) => <div key={a} className="flex justify-between gap-2"><span className="text-sky-100/80">{a}</span><b className="tabular-nums whitespace-nowrap">{b}</b></div>)}
        </div>
      )}
    </div>
  );
};

const Legend: React.FC<{ items: { label: string; color?: string }[] }> = ({ items }) => (
  <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2 text-xs text-[#334E6E]">
    {items.map(i => <span key={i.label} className="flex items-center gap-1.5">{i.color ? <i className="w-2.5 h-2.5 rounded-[3px]" style={{ background: i.color }} /> : <i className="w-4 border-t-2 border-dashed border-[#334E6E]" />}{i.label}</span>)}
  </div>
);

/** Sıralı çubuklar: ad ve tutar üstte, çubuk altta; ilk `first` satır, "Tümü" ile hepsi */
const Bars: React.FC<{ rows: { key?: string; label: React.ReactNode; value: number; right: string; sub?: string }[]; first?: number; full?: number }> = ({ rows, first = 6, full }) => {
  const [all, setAll] = useState(false);
  const max = full || Math.max(1, ...rows.map(r => r.value));
  if (!rows.length) return <p className="py-6 text-sm text-[#5E7491]">Bu dönemde kayıt yok.</p>;
  return (
    <div>
      <div className="space-y-3">
        {(all ? rows : rows.slice(0, first)).map((r, i) => (
          <div key={r.key || i} className="text-sm">
            <div className="flex justify-between items-baseline gap-3">
              <span className="min-w-0 break-words text-[#0B2343] font-semibold leading-snug">{r.label}</span>
              <span className="tabular-nums font-bold text-[#0B2343] whitespace-nowrap">{r.right}</span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-[#EDF3F9] overflow-hidden"><div className="h-full rounded-full bg-[#006DBB]" style={{ width: `${r.value > 0 ? Math.max(1, (r.value / max) * 100) : 0}%` }} /></div>
            {r.sub && <div className="mt-0.5 text-xs text-[#5E7491]">{r.sub}</div>}
          </div>
        ))}
      </div>
      {rows.length > first && <More open={all} n={rows.length} onClick={() => setAll(a => !a)} />}
    </div>
  );
};
const More: React.FC<{ open: boolean; n: number; onClick: () => void }> = ({ open, n, onClick }) => (
  <button type="button" onClick={onClick} aria-expanded={open} className="mt-3 h-9 flex items-center gap-1 text-sm font-bold text-[#006DBB] hover:text-[#173F73]">
    {open ? 'Daha az göster' : `Tümünü gör (${trNum(n)})`}<ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
  </button>
);

/** Kutuya dokununca açılan liste (aynı liste PDF'e de basılır) */
const DetailModal: React.FC<{ section: PrintSection; period: string; busy?: boolean; onPrint: () => void; onClose: () => void; onRow?: (i: number) => void }> = ({ section, period, busy, onPrint, onClose, onRow }) => {
  const [n, setN] = useState(150);
  const rows = section.rows.slice(0, n);
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-white w-full sm:max-w-5xl rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-4 sm:px-6 py-4 bg-[#0B2343] text-white">
          <div className="min-w-0"><h3 className="font-extrabold text-lg leading-tight">{section.heading}</h3><p className="text-xs text-sky-100/80">{period} · {trNum(section.rows.length)} kayıt · {section.foot?.[section.foot.length - 1]}</p></div>
          <div className="flex items-center gap-2 shrink-0">
            <button onClick={onPrint} disabled={busy} className="flex items-center gap-1.5 h-10 px-3 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-60 text-sm font-bold">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />} PDF</button>
            <button onClick={onClose} className="w-10 h-10 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20" aria-label="Kapat"><X className="w-5 h-5" /></button>
          </div>
        </div>
        <div className="overflow-y-auto pb-safe">
          {!rows.length && <p className="p-8 text-center text-sm text-[#5E7491]">Bu dönemde kayıt yok.</p>}
          <div className="divide-y divide-slate-100">
            {rows.map((r, i) => (
              <button key={i} type="button" disabled={!onRow} onClick={() => onRow?.(i)} className="w-full text-left px-4 sm:px-6 py-2.5 enabled:hover:bg-[#F4F8FC]">
                <span className="flex items-baseline justify-between gap-3"><span className="min-w-0 break-words text-sm font-semibold text-[#0B2343]">{r[1]}</span><span className="max-w-[55%] shrink-0 text-right text-sm font-bold text-[#0B2343] tabular-nums">{r[r.length - 1]}</span></span>
                <span className="block text-xs text-[#5E7491]">{[r[0], ...r.slice(2, -1)].filter(x => x && x !== '-').join(' · ')}</span>
              </button>
            ))}
          </div>
          {section.rows.length > n && <button type="button" onClick={() => setN(v => v + 300)} className="w-full py-3 text-sm font-bold text-[#006DBB]">Daha fazla göster ({trNum(section.rows.length - n)})</button>}
        </div>
      </div>
    </div>
  );
};

type ListKey = 'quotes' | 'approved' | 'pending' | 'collections' | 'expenses';
function listOf(r: SalesReport, k: ListKey): { section: PrintSection; quotes?: Quote[] } {
  const amount = { label: 'Tutar', align: 'right' as const };
  if (k === 'collections') {
    const l = [...r.lists.collections].sort((a, b) => b.date.localeCompare(a.date));
    return { section: { heading: 'Tahsilatlar', compact: true,
      columns: [{ label: 'Tarih', width: 64, nowrap: true }, { label: 'Firma', width: 240, clip: true }, { label: 'Şekil', width: 66, clip: true }, { label: 'Banka / Şube', width: 160, clip: true }, { label: 'Vade', width: 64, nowrap: true }, { ...amount, width: 124 }],
      rows: l.map(c => [trDate(c.date), c.customerName, c.method, [c.bankName, c.bankBranch].filter(Boolean).join(' / ') || '-', c.dueDate ? trDate(c.dueDate) : '-', `${trMoney(c.amount)} ${CURRENCY_LABEL[c.currency || 'TRY']}`]), foot: ['Toplam', `${l.length} kayıt`, '', '', '', tl(r.cur.col)] } };
  }
  if (k === 'expenses') {
    const l = [...r.lists.expenses].sort((a, b) => b.date.localeCompare(a.date));
    return { section: { heading: 'Saha Harcamaları', compact: true,
      columns: [{ label: 'Tarih', width: 64, nowrap: true }, { label: 'Kategori', width: 72, clip: true }, { label: 'Bölge', width: 92, clip: true }, { label: 'Ödeme', width: 100, clip: true }, { label: 'Açıklama', width: 290, clip: true }, { ...amount, width: 100 }],
      rows: l.map(e => [trDate(e.date), e.category, e.region || '-', e.method, e.description || '-', `${trMoney(e.amount)} ${CURRENCY_LABEL[e.currency || 'TRY']}`]), foot: ['Toplam', `${l.length} kayıt`, '', '', '', tl(r.cur.exp)] } };
  }
  const quotes = r.lists.quotes.filter(q => k === 'quotes' || viewStatus(q) === (k === 'approved' ? 'onaylandi' : 'gonderildi')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { quotes, section: { heading: k === 'quotes' ? 'Verilen Teklifler' : k === 'approved' ? 'Satışa Dönen Teklifler' : 'Karar Bekleyen Teklifler', compact: true, note: 'Tutarlar KDV dahildir.',
    columns: [{ label: 'Tarih', width: 64, nowrap: true }, { label: 'Firma', width: 222, clip: true }, { label: 'Teklif No', width: 92, clip: true }, { label: 'Şehir', width: 84, clip: true }, { label: 'Durum', width: 86, clip: true }, { ...amount, width: 170 }],
    rows: quotes.map(q => [trDate(dayOf(q.createdAt)), q.customerName, quoteNo(q), q.city || '-', STATUS_LABEL[viewStatus(q)].label, formatQuoteAmount(q)]),
    foot: ['Toplam', `${quotes.length} teklif`, '', '', '', tl(quotes.reduce((t, q) => t + r.amountOf(q), 0))] } };
}

const monthShort = (m: MonthRow, many: boolean) => (many ? `${m.ym.slice(5, 7)}.${m.ym.slice(2, 4)}` : MONTHS[Number(m.ym.slice(5, 7)) - 1].slice(0, 3));
const chip = (on: boolean) => `shrink-0 h-10 px-3.5 rounded-xl text-sm font-bold border whitespace-nowrap ${on ? 'bg-[#0B2343] text-white border-[#0B2343]' : 'bg-white text-[#17365D] border-[#DCE6F0] hover:bg-[#F1F6FC]'}`;

export const ReportsPanel: React.FC<ReportsPanelProps> = ({ quotes, collections, expenses, customers, onOpenQuote, onOpenCustomer }) => {
  const rates = useRates(quotes);
  const [targets] = useSetting<Targets>('targets', { sales: 0, collection: 0 });
  const thisYear = Number(localDay().slice(0, 4)), thisMonth = Number(localDay().slice(5, 7));
  const years = useMemo(() => {
    const min = quotes.reduce((m, q) => { const y = Number(dayOf(q.createdAt).slice(0, 4)); return y > 2000 && y < m ? y : m; }, thisYear);
    return Array.from({ length: thisYear - min + 1 }, (_, i) => thisYear - i);
  }, [quotes, thisYear]);

  const [period, setPeriod] = useState<ReportPeriod>({ kind: 'year', year: thisYear });
  const [year, setYear] = useState(thisYear);
  const pickYear = (y: number) => {
    setYear(y);
    setPeriod(p => (p.kind === 'quarter' || p.kind === 'month') && !(y === thisYear && (p.kind === 'month' ? p.m : p.q * 3 - 2) > thisMonth) ? { ...p, year: y } : { kind: 'year', year: y });
  };
  const inYear = period.kind === 'year' || period.kind === 'quarter' || period.kind === 'month';
  const r = useMemo(() => buildSalesReport({ quotes, collections, expenses, customers, rates, period, targets }), [quotes, collections, expenses, customers, rates, period, targets]);
  const { cur, prev, goal, open } = r;

  // PDF: hangi sayfalar girsin, patrona not (yalnız bu cihazda)
  const [parts, setParts] = useState<PdfPart[]>(() => { const s = store.get('enyap-report-off').split(','); return PDF_PARTS.map(p => p[0]).filter(p => !s.includes(p)); });
  const toggle = (p: PdfPart) => setParts(l => { const n = l.includes(p) ? l.filter(x => x !== p) : [...l, p]; store.set('enyap-report-off', PDF_PARTS.map(x => x[0]).filter(x => !n.includes(x)).join(',')); return n; });
  const noteKey = `enyap-report-note-${r.short}`;
  const [note, setNote] = useState('');
  useEffect(() => setNote(store.get(noteKey)), [noteKey]);
  const [setup, setSetup] = useState(false);
  const report = useReportSender();
  const [dl, setDl] = useState<{ busy: boolean; msg: string }>({ busy: false, msg: '' });
  const make = async (preview: boolean) => (await import('../lib/salesReportPdf')).buildSalesReportPdf(r, { parts, note, by: PREPARER }, preview);
  const download = async () => {
    if (dl.busy) return;
    setDl({ busy: true, msg: '' });
    try { const msg = await sendReportFile(await make(false), true); setDl({ busy: false, msg }); } catch { setDl({ busy: false, msg: 'PDF hazırlanamadı, tekrar deneyin.' }); }
  };

  const [list, setList] = useState<ListKey | null>(null);
  const detail = useMemo(() => (list ? listOf(r, list) : null), [list, r]);

  const [q, setQ] = useState('');
  const [allFirms, setAllFirms] = useState(false);
  // Müşteri kartı raporun dönemiyle açılır: onaylanan tutar iki yerde aynı çıkar
  const cardRange: CardRange | undefined = period.kind === 'all' ? undefined : { key: period.kind === 'year' ? String(period.year) : 'custom', from: r.from, to: r.to };
  const firms = useMemo(() => { const f = foldName(q); return f ? r.firms.filter(x => foldName(x.name).includes(f) || foldName(x.city).includes(f)) : r.firms; }, [r.firms, q]);
  const [byQty, setByQty] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const many = r.months.length > 14;
  const showQuotes = (l: Quote[]) => [...l].sort((a, b) => r.amountOf(b) - r.amountOf(a)).slice(0, 15);

  const facts: { label: string; value: string; sub: string; list: ListKey }[] = [
    { label: 'Verilen teklif', value: tl(cur.amt), sub: `${trNum(cur.n)} teklif, ${trNum(cur.firms)} firma`, list: 'quotes' },
    { label: 'Satışa dönen', value: trNum(cur.okN), sub: `teklif · satış oranı ${pct(r.winN)}`, list: 'approved' },
    { label: 'Tahsilat', value: tl(cur.col), sub: `${trNum(cur.colN)} kayıt`, list: 'collections' },
    { label: 'Karar bekleyen', value: tl(open.pendingAmt), sub: `${trNum(open.pendingN)} teklif`, list: 'pending' },
    { label: 'Saha harcaması', value: tl(cur.exp), sub: `${trNum(cur.expN)} kayıt`, list: 'expenses' },
  ];
  const status = [
    { label: 'Satışa döndü', n: cur.okN, v: cur.okAmt, c: BLUE }, { label: 'Karar bekliyor', n: open.pendingN, v: open.pendingAmt, c: '#6FB1E0' },
    { label: 'Beklenmiyor', n: open.passiveN, v: open.passiveAmt, c: '#C3CEDA' }, { label: 'İptal', n: open.cancelledN, v: open.cancelledAmt, c: '#C2410C' },
  ].filter(x => x.n);

  return (
    <div className="space-y-3 lg:space-y-4">
      {/* Dönem + PDF */}
      <div className="bg-white rounded-2xl border border-[#E2EAF3] p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {years.map(y => <button key={y} type="button" aria-pressed={inYear && year === y} onClick={() => pickYear(y)} className={chip(inYear && year === y)}>{y}</button>)}
          {years.length > 1 && <button type="button" aria-pressed={period.kind === 'all'} onClick={() => setPeriod({ kind: 'all' })} className={chip(period.kind === 'all')}>Tümü</button>}
          <button type="button" aria-pressed={period.kind === 'custom'} onClick={() => setPeriod({ kind: 'custom', from: r.from, to: r.to })} className={chip(period.kind === 'custom')}>Tarih seç</button>
          <div className="w-full lg:w-auto lg:ml-auto flex gap-2">
            <button type="button" onClick={() => setSetup(s => !s)} aria-expanded={setup} className="h-10 px-3 whitespace-nowrap rounded-xl border border-[#DCE6F0] text-sm font-bold text-[#17365D] hover:bg-[#F1F6FC] flex items-center gap-1">Raporu ayarla<ChevronDown className={`w-4 h-4 transition-transform ${setup ? 'rotate-180' : ''}`} /></button>
            <button type="button" onClick={() => report.openBuilt(() => make(true))} disabled={report.busy} className="flex-1 lg:flex-none h-10 px-3 sm:px-4 whitespace-nowrap rounded-xl bg-[#006DBB] hover:bg-[#005A9C] disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-1.5">
              {report.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}{report.busy ? 'Hazırlanıyor…' : 'PDF’i gör'}
            </button>
            <button type="button" onClick={download} disabled={dl.busy} aria-label="Raporu PDF olarak indir" title="Raporu PDF olarak indir" className="w-10 h-10 shrink-0 rounded-xl border border-[#DCE6F0] text-[#006DBB] hover:bg-[#F1F6FC] flex items-center justify-center disabled:opacity-60">{dl.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}</button>
          </div>
        </div>
        {inYear && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-pressed={period.kind === 'year'} onClick={() => setPeriod({ kind: 'year', year })} className={chip(period.kind === 'year')}>Tüm yıl</button>
            {[1, 2, 3, 4].filter(n => year < thisYear || n * 3 - 2 <= thisMonth).map(n => { const on = period.kind === 'quarter' && period.q === n; return <button key={n} type="button" aria-pressed={on} onClick={() => setPeriod({ kind: 'quarter', year, q: n })} className={chip(on)}>{n}. çeyrek</button>; })}
            <select aria-label="Ay seç" value={period.kind === 'month' ? period.m : ''} onChange={e => e.target.value && setPeriod({ kind: 'month', year, m: Number(e.target.value) })} className={`${chip(period.kind === 'month')} cursor-pointer`}>
              <option value="">Ay seç</option>
              {MONTHS.map((m, i) => (year < thisYear || i < thisMonth) && <option key={m} value={i + 1}>{m}</option>)}
            </select>
          </div>
        )}
        {period.kind === 'custom' && (
          <div className="grid grid-cols-[1fr_auto_1fr] sm:flex items-center gap-2 text-sm text-[#5E7491]">
            <DateInput value={period.from} onChange={v => setPeriod({ ...period, from: v })} className="w-full sm:w-36 p-2 border border-[#DCE6F0] rounded-lg text-sm" /><span>–</span>
            <DateInput value={period.to} onChange={v => setPeriod({ ...period, to: v })} className="w-full sm:w-36 p-2 border border-[#DCE6F0] rounded-lg text-sm" />
          </div>
        )}
        {setup && (
          <div className="pt-3 border-t border-[#E8EEF5] grid gap-4 lg:grid-cols-2">
            <div>
              <p className="text-sm font-bold text-[#0B2343] mb-2">PDF'e girecek sayfalar</p>
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                {PDF_PARTS.map(([id, label]) => <label key={id} className="h-9 flex items-center gap-2 text-sm text-[#17365D] cursor-pointer"><input type="checkbox" checked={parts.includes(id)} onChange={() => toggle(id)} className="w-4 h-4 accent-[#006DBB]" />{label}</label>)}
              </div>
            </div>
            <label className="block">
              <span className="text-sm font-bold text-[#0B2343]">Değerlendirmeniz (isteğe bağlı)</span>
              <textarea value={note} onChange={e => { setNote(e.target.value); store.set(noteKey, e.target.value); }} rows={4} maxLength={900} placeholder="Yılı kendi cümlelerinizle anlatın; özet sayfasında çıkar." className="mt-2 w-full p-3 rounded-xl border border-[#DCE6F0] text-sm text-[#0B2343] placeholder:text-[#5E7491] focus:outline-none focus:border-[#006DBB]" />
            </label>
          </div>
        )}
        {(report.msg || dl.msg) && <p className="text-xs text-[#334E6E]">{report.msg || dl.msg}</p>}
      </div>

      {/* Sonuç */}
      <section className="rounded-2xl bg-[#0B2343] text-white p-5 sm:p-7">
        <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr] lg:items-end">
          <div className="min-w-0">
            <p className="text-sm text-[#A9C6E2]">{r.title.replace(' Raporu', '')} · {r.text}</p>
            <button type="button" onClick={() => setList('approved')} className="block text-left mt-3">
              <span className="block text-sm font-semibold text-[#CFE3F5]">Onaylanan satış</span>
              <span className="block text-[clamp(1.6rem,7.5vw,3rem)] font-extrabold leading-tight tracking-tight whitespace-nowrap">{tl(cur.okAmt)}</span>
            </button>
            {prev && <p className="mt-1 text-sm text-[#CFE3F5]"><b className={prev.b.okAmt >= prev.a.okAmt ? 'text-[#5FE0C5]' : 'text-[#FFB38A]'}>{deltaShort(prev.b.okAmt, prev.a.okAmt)}</b> geçen yılın aynı {prev.full ? 'dönemine' : 'tarihlerine'} göre{prev.full ? '' : ` (${trDate(prev.curFrom).slice(0, 5)} – ${trDate(prev.curTo).slice(0, 5)})`}</p>}
          </div>
          {goal && (
            <div className="space-y-3">
              {([['Satış hedefi', cur.okAmt, goal.sales], ['Tahsilat hedefi', cur.col, goal.col]] as [string, number, number][]).filter(g => g[2] > 0).map(([label, v, g]) => (
                <div key={label}>
                  <div className="flex justify-between gap-2 text-sm"><span className="text-[#CFE3F5]">{label} <span className="text-[#A9C6E2]">{tl(g)}</span></span><b>{pct(ratio(v, g))}</b></div>
                  <div className="mt-1.5 h-2.5 rounded-full bg-white/15 overflow-hidden"><div className="h-full rounded-full bg-[#4DB2F0]" style={{ width: `${Math.min(100, ratio(v, g) * 100)}%` }} /></div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="mt-6 pt-5 border-t border-white/15 grid grid-cols-2 lg:grid-cols-5 gap-x-4 gap-y-5">
          {facts.map(f => (
            <button key={f.label} type="button" onClick={() => setList(f.list)} className="text-left min-w-0 rounded-lg hover:bg-white/5 -m-1.5 p-1.5">
              <span className="flex items-center gap-0.5 text-xs text-[#A9C6E2]">{f.label}<ChevronRight className="w-3.5 h-3.5" /></span>
              <span className="block mt-0.5 text-[clamp(0.85rem,3.9vw,1.05rem)] lg:text-[clamp(0.8rem,1.15vw,1.05rem)] font-bold whitespace-nowrap">{f.value}</span>
              <span className="block text-xs text-[#CFE3F5]">{f.sub}</span>
            </button>
          ))}
        </div>
      </section>

      {!cur.n && !cur.colN && !cur.expN ? <p className="bg-white rounded-2xl border border-[#E2EAF3] p-10 text-center text-sm text-[#5E7491]">Bu dönemde kayıt yok.</p> : <>
        <div className="grid gap-3 lg:gap-4 xl:grid-cols-5">
          <Section className="xl:col-span-3" name="Aylar" title={r.headline.months}>
            <Legend items={[{ label: 'Onaylanan satış', color: BLUE }, ...(goal?.monthly ? [{ label: `Aylık hedef ${compact(goal.monthly)}` }] : [])]} />
            <Columns name="Aylık onaylanan satış" labels={r.months.map(m => monthShort(m, many))} series={[{ label: 'Onaylanan satış', color: BLUE, values: r.months.map(m => m.okAmt) }]} goal={goal?.monthly} tipTitle={i => r.months[i].label}
              tip={i => { const m = r.months[i]; return [['Satış', tl(m.okAmt)], ['Teklif', tl(m.amt)], ['Satışa dönen', `${m.okN} / ${m.n}`], ['Tahsilat', tl(m.col)]]; }} />
          </Section>
          <Section className="xl:col-span-2" name="Özet" title={r.headline.summary}>
            <ul className="space-y-2.5 text-sm text-[#334E6E] leading-relaxed">{r.summary.map(s => <li key={s} className="flex gap-2.5"><i className="mt-[7px] w-1.5 h-1.5 rounded-sm bg-[#006DBB] shrink-0" /><span className="min-w-0">{s}</span></li>)}</ul>
          </Section>
        </div>

        {prev && (
          <Section name="Geçen yılla karşılaştırma" title={r.headline.compare} note={<>{trDate(prev.from)} – {trDate(prev.to)} ile {trDate(prev.curFrom)} – {trDate(prev.curTo)}.{!prev.full && ' Uygulamadaki ilk teklifin tarihinden başlar.'}</>}>
            <div className="grid gap-6 xl:grid-cols-2">
              <div className="min-w-0">
                <Legend items={[{ label: `${prev.from.slice(0, 4)} satış`, color: PALE }, { label: `${prev.curFrom.slice(0, 4)} satış`, color: BLUE }]} />
                <Columns name="Geçen yıl ve bu yıl aylık satış" labels={prev.months.map(m => m.label.slice(0, 3))} series={[{ label: 'Geçen yıl', color: PALE, values: prev.months.map(m => m.a.okAmt) }, { label: 'Bu yıl', color: BLUE, values: prev.months.map(m => m.b.okAmt) }]}
                  tipTitle={i => prev.months[i].label} tip={i => { const m = prev.months[i]; return [[prev.from.slice(0, 4), tl(m.a.okAmt)], [prev.curFrom.slice(0, 4), tl(m.b.okAmt)], ['Değişim', deltaShort(m.b.okAmt, m.a.okAmt)]]; }} />
              </div>
              <div className="divide-y divide-[#E8EEF5] tabular-nums self-center">
                {compareRows(prev).map(x => (
                  <div key={x.label} className="py-2 grid grid-cols-[1fr_auto] sm:grid-cols-[1.2fr_1fr_1fr_4.5rem] gap-x-3 items-baseline text-sm">
                    <span className="text-[#334E6E]">{x.label}</span>
                    <span className="hidden sm:block text-right text-[#5E7491] whitespace-nowrap">{x.a}</span>
                    <span className="hidden sm:block text-right font-bold text-[#0B2343] whitespace-nowrap">{x.b}</span>
                    <span className={`text-right font-bold whitespace-nowrap ${x.good === null ? 'text-[#5E7491]' : x.good ? 'text-[#00806C]' : 'text-[#C2410C]'}`}>{x.d}</span>
                    <span className="sm:hidden col-span-2 text-xs text-[#5E7491]">{x.a} → <b className="text-[#0B2343]">{x.b}</b></span>
                  </div>
                ))}
              </div>
            </div>
          </Section>
        )}

        <Section name="Müşteriler" title={r.headline.firms} note={`Onaylanan satışa göre sıralı.${r.hidden.n ? ` Listede olmayan diğer satışlar: ${tl(r.hidden.amt)}.` : ''}`}
          right={<label className="relative w-full sm:w-64"><Search className="w-4 h-4 text-[#5E7491] absolute left-3 top-1/2 -translate-y-1/2" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Firma ya da şehir ara" aria-label="Firma ya da şehir ara" className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#DCE6F0] text-sm placeholder:text-[#5E7491] focus:outline-none focus:border-[#006DBB]" /></label>}>
          <div className="divide-y divide-[#E8EEF5]">
            <div className="hidden lg:grid grid-cols-[2rem_minmax(0,1fr)_7rem_6rem_9rem_9rem_3.5rem] gap-3 pb-2 text-xs text-[#5E7491]"><span /><span>Firma</span><span>Şehir</span><span className="text-right">Teklif / satış</span><span className="text-right">Tahsilat</span><span className="text-right">Satış</span><span className="text-right">Pay</span></div>
            {(allFirms || q ? firms.slice(0, 300) : firms.slice(0, 10)).map(f => (
              <button key={f.name} type="button" disabled={!onOpenCustomer} onClick={() => onOpenCustomer?.(f.name, cardRange)} className="w-full text-left py-2.5 enabled:hover:bg-[#F4F8FC] text-sm tabular-nums">
                <span className="hidden lg:grid grid-cols-[2rem_minmax(0,1fr)_7rem_6rem_9rem_9rem_3.5rem] gap-3 items-center">
                  <span className="text-[#5E7491]">{r.firms.indexOf(f) + 1}</span>
                  <span className="min-w-0 break-words font-semibold text-[#0B2343]">{f.name}{f.isNew && <span className="ml-2 text-xs font-bold text-[#00806C]">Yeni</span>}</span>
                  <span className="text-[#334E6E] break-words">{f.city || '–'}</span><span className="text-right text-[#334E6E]">{f.n} / {f.okN}</span><span className="text-right text-[#334E6E] whitespace-nowrap">{f.col ? trMoney(f.col) : '–'}</span><span className="text-right font-bold text-[#0B2343] whitespace-nowrap">{trMoney(f.okAmt)}</span><span className="text-right text-[#334E6E]">{f.okAmt ? pct(ratio(f.okAmt, cur.okAmt)) : '–'}</span>
                </span>
                <span className="lg:hidden block">
                  <span className="flex justify-between gap-3"><span className="min-w-0 break-words font-semibold text-[#0B2343] leading-snug">{f.name}</span><b className="text-[#0B2343] whitespace-nowrap">{tl(f.okAmt)}</b></span>
                  <span className="flex justify-between gap-3 mt-0.5 text-xs text-[#5E7491]"><span>{[f.city, `${f.n} teklif, ${f.okN} satış`, f.isNew ? 'Yeni' : ''].filter(Boolean).join(' · ')}</span><span>{f.okAmt ? pct(ratio(f.okAmt, cur.okAmt)) : ''}</span></span>
                </span>
              </button>
            ))}
            {!firms.length && <p className="py-6 text-sm text-[#5E7491]">{q ? 'Aramaya uyan firma yok.' : 'Bu dönemde teklif yok.'}</p>}
          </div>
          {!q && firms.length > 10 && <More open={allFirms} n={firms.length} onClick={() => setAllFirms(a => !a)} />}
        </Section>

        <div className="grid gap-3 lg:gap-4 lg:grid-cols-2">
          <Section name="Şehirler" title={r.headline.cities}>
            <Bars rows={r.cities.map(c => ({ key: c.label, label: c.label, value: c.okAmt, right: tl(c.okAmt), sub: `${trNum(c.n)} teklif, ${trNum(c.okN)} satış, oran ${pct(ratio(c.okN, c.n))}` }))} />
          </Section>
          <Section name="Ürünler" title="En çok satan 10 ürün" right={
            <div className="flex rounded-xl border border-[#DCE6F0] p-0.5 text-sm font-bold">{[false, true].map(v => <button key={String(v)} type="button" aria-pressed={byQty === v} onClick={() => setByQty(v)} className={`h-9 px-3 rounded-[10px] ${byQty === v ? 'bg-[#0B2343] text-white' : 'text-[#17365D]'}`}>{v ? 'Adet' : 'Tutar'}</button>)}</div>}>
            <Bars key={String(byQty)} rows={(byQty ? r.products.byQty : r.products.byValue).map((p, i) => { const qty = `${trNum(p.qty, { maximumFractionDigits: 2 })} ${p.unit}`; return { key: p.label + i, label: p.label, value: byQty ? p.qty : p.value, right: byQty ? qty : tl(p.value), sub: `${byQty ? tl(p.value) : qty}, ${trNum(p.n)} teklif` }; })} />
          </Section>
        </div>

        <Section name="Satışa dönmeyen teklifler" title={r.headline.sizes}>
          <div className="grid gap-8 lg:grid-cols-2">
            <div className="min-w-0">
              <h4 className="mb-3 text-sm font-bold text-[#0B2343]">İş büyüklüğüne göre satış oranı</h4>
              <Bars full={1} rows={r.sizes.map(s => ({ key: s.label, label: s.label, value: ratio(s.okN, s.n), right: s.n ? pct(ratio(s.okN, s.n)) : '–', sub: `${trNum(s.n)} teklif, ${trNum(s.okN)} satış · ${tl(s.okAmt)}` }))} />
            </div>
            <div className="min-w-0">
              <h4 className="mb-3 text-sm font-bold text-[#0B2343]">Teklifler şu an ne durumda? <span className="font-normal text-[#5E7491]">(tutara göre)</span></h4>
              <div className="flex gap-0.5 h-7">{status.map(s => <i key={s.label} title={`${s.label}: ${tl(s.v)}`} className="rounded" style={{ background: s.c, flex: `${Math.max(0.004, ratio(s.v, cur.amt))} 1 0` }} />)}</div>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">{status.map(s => <div key={s.label}><dt className="flex items-center gap-1.5 text-xs text-[#334E6E]"><i className="w-2.5 h-2.5 rounded-[3px]" style={{ background: s.c }} />{s.label}</dt><dd className="font-bold text-[#0B2343] tabular-nums">{tl(s.v)}</dd><dd className="text-xs text-[#5E7491]">{trNum(s.n)} teklif, {pct(ratio(s.v, cur.amt))}</dd></div>)}</dl>
              {open.reasons.length > 0 && <>
                <h4 className="mt-6 mb-1 text-sm font-bold text-[#0B2343]">Artık beklenmeyen tekliflerin nedeni</h4>
                <div className="divide-y divide-[#E8EEF5]">
                  {open.reasons.map(g => (
                    <div key={g.label}>
                      <button type="button" aria-expanded={reason === g.label} onClick={() => setReason(x => (x === g.label ? null : g.label))} className="w-full min-h-10 py-2 flex items-center gap-2 text-sm text-left">
                        <ChevronRight className={`w-4 h-4 text-[#5E7491] shrink-0 transition-transform ${reason === g.label ? 'rotate-90' : ''}`} /><span className="flex-1 min-w-0 text-[#0B2343]">{g.label} <span className="text-xs text-[#5E7491]">{trNum(g.n)} teklif</span></span><b className="tabular-nums text-[#0B2343] whitespace-nowrap">{tl(g.value)}</b>
                      </button>
                      {reason === g.label && <ul className="pb-2 pl-6">{showQuotes(g.list).map(x => (
                        <li key={x.id}><button type="button" disabled={!onOpenQuote} onClick={() => onOpenQuote?.(x)} className="w-full py-1.5 text-left text-xs flex justify-between gap-3 enabled:hover:bg-[#F4F8FC]"><span className="min-w-0 break-words text-[#334E6E]"><b className="text-[#0B2343]">{x.customerName}</b> {quoteNo(x)}{splitReason(x.lostReason).note && ` · ${splitReason(x.lostReason).note}`}</span><b className="tabular-nums whitespace-nowrap">{tl(r.amountOf(x))}</b></button></li>
                      ))}{g.list.length > 15 && <li className="py-1 text-xs text-[#5E7491]">En büyük 15 teklif gösteriliyor.</li>}</ul>}
                    </div>
                  ))}
                </div>
              </>}
            </div>
          </div>
        </Section>

        <div className="grid gap-3 lg:gap-4 lg:grid-cols-2">
          <Section name="Tahsilat" title={r.headline.money}>
            {r.months.length > 1 && <div className="mb-5"><Columns name="Aylık tahsilat" labels={r.months.map(m => monthShort(m, many))} series={[{ label: 'Tahsilat', color: BLUE, values: r.months.map(m => m.col) }]} tipTitle={i => r.months[i].label} tip={i => [['Tahsilat', tl(r.months[i].col)]]} /></div>}
            <Bars rows={r.methods.map(m => ({ key: m.label, label: m.label, value: m.value, right: tl(m.value), sub: `${trNum(m.n)} kayıt, ${pct(ratio(m.value, cur.col))}` }))} />
          </Section>
          <Section name="Saha harcaması" title={r.headline.expense}>
            <Bars first={8} rows={r.categories.map(m => ({ key: m.label, label: m.label, value: m.value, right: tl(m.value), sub: `${trNum(m.n)} kayıt, ${pct(ratio(m.value, cur.exp))}` }))} />
          </Section>
        </div>

        {r.plan.length > 0 && (
          <Section name="Gelecek dönem" title={r.planTitle}>
            <ol className="grid gap-x-8 gap-y-5 md:grid-cols-2">{r.plan.map((p, i) => <li key={p.title} className="flex gap-3"><span className="text-2xl font-extrabold text-[#8FB4D6] leading-none w-6 shrink-0">{i + 1}</span><div className="min-w-0"><b className="text-sm text-[#0B2343]">{p.title}</b><p className="mt-0.5 text-sm text-[#334E6E] leading-relaxed">{p.text}</p></div></li>)}</ol>
          </Section>
        )}
        <details className="bg-white rounded-2xl border border-[#E2EAF3] px-4 sm:px-6 py-3 text-sm text-[#334E6E]"><summary className="cursor-pointer font-bold text-[#0B2343]">Rakamlar nasıl hesaplandı?</summary><ul className="mt-2 space-y-1.5 text-xs leading-relaxed">{r.notes.map(n => <li key={n}>{n}</li>)}</ul></details>
      </>}

      {detail && <DetailModal section={detail.section} period={r.short} busy={report.busy} onClose={() => setList(null)} onRow={detail.quotes && onOpenQuote ? i => onOpenQuote(detail.quotes![i]) : undefined}
        onPrint={() => report.open({ title: detail.section.heading, period: r.text, fileName: `Enyap ${detail.section.heading} ${r.short}`, sections: [detail.section] })} />}
      {report.modal}
    </div>
  );
};
