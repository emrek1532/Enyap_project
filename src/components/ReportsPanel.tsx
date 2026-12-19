import { isIade } from '../lib/constants';
import { trNum, trMoney } from '../lib/num';
import { WideOnly, useWide, Pager, theadCls } from './ListUI';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, FileText, Clock, CheckCircle2, Wallet, Receipt, X, ChevronRight, Loader2, Eye, CalendarDays, Calendar, Download, PieChart, CircleHelp, ShoppingCart, Package, MapPin, Building2, Users, Search, ChevronDown } from 'lucide-react';
import { Collection, Customer, Expense, Quote } from '../types';
import { foldName } from '../lib/customerInsights';
import { estimatedBalance } from '../lib/mikroBalance';
import { isPassive, isPendingQuote, splitReason } from '../lib/quoteRules';
import { quoteTry, useRates } from '../lib/rates';
import { CURRENCY_LABEL, Currency, formatQuoteAmount } from '../lib/money';
import { PrintDoc, PrintSection, useReportSender, buildReportPdf, sendReportFile } from './ReportPrint';
import { DateInput } from './DateInput';
import { ForecastCard } from './ForecastCard';
import { SortHeader, SortState, nextSort, compareText, SortDir, MobileSortSelect } from './SortHeader';

interface ReportsPanelProps {
  quotes: Quote[];
  collections: Collection[];
  expenses: Expense[];
  customers?: Customer[];
  /** Listedeki teklife dokununca Teklifler'de detayını aç */
  onOpenQuote?: (q: Quote) => void;
  /** Cari bakiye yetkisi: PDF'e açık alacaklar bölümü eklenir */
  showBalances?: boolean;
  /** Müşteri performansında firmaya dokununca Müşteriler'de cari kartı */
  onOpenCustomer?: (name: string) => void;
}

type Period = 'month' | '3m' | 'year' | '12m' | 'all' | 'custom';

// Grafik renkleri (kurumsal mavi / yeşil, harcama turuncu) — renk körlüğü testinden geçirildi
const C_QUOTE = '#006DBB';
const C_APPROVED = '#00B49A';

/** Rapor kartı: beyaz, ince kenar, hafif gölge, 16px köşe */
const CARD = 'bg-white rounded-2xl border border-[#E2EAF3] shadow-[0_10px_28px_-22px_rgba(15,60,120,0.55)] min-w-0';

/** Kart başlığı: solda açık mavi simge kutusu, başlık + açıklama */
const CardHead: React.FC<{ icon: React.ElementType; title: string; subtitle?: React.ReactNode; right?: React.ReactNode; teal?: boolean }> = ({ icon: I, title, subtitle, right, teal }) => (
  <div className="flex items-start justify-between gap-2 mb-3">
    <div className="flex items-start gap-2.5 min-w-0">
      <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${teal ? 'bg-[#E6F7F4] text-[#008F79]' : 'bg-[#EAF5FC] text-[#006DBB]'}`}><I className="w-[18px] h-[18px]" /></span>
      <div className="min-w-0">
        <h3 className="font-extrabold text-[#0B2343] text-[15px] leading-tight">{title}</h3>
        {subtitle && <p className="text-xs text-[#5E7491] mt-0.5">{subtitle}</p>}
      </div>
    </div>
    {right}
  </div>
);

const MONTHS_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const CURRENCIES: Currency[] = ['TRY', 'USD', 'EUR'];

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const quoteDay = (q: Quote) => ymd(new Date(q.createdAt));
const monthLabel = (ym: string) => `${MONTHS_TR[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;

const tl = (v: number) => `${trMoney(v)} TL`;
const money = (v: number, c: Currency) =>
  `${v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${CURRENCY_LABEL[c]}`;
const pct = (a: number, b: number) => (b > 0 ? `%${((a / b) * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}` : '-');
/** Eksen için kısa tutar: 1,2 Mn / 350 B */
const compact = (v: number) => {
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} Mn`;
  if (Math.abs(v) >= 1e3) return `${(v / 1e3).toLocaleString('tr-TR', { maximumFractionDigits: 0 })} B`;
  return v.toLocaleString('tr-TR', { maximumFractionDigits: 0 });
};

const isApproved = (q: Quote) => q.status === 'onaylandi';
const isPending = (q: Quote) => isPendingQuote(q);

const sumByCurrency = (list: { amount: number; currency: Currency }[]) =>
  list.reduce<Record<Currency, number>>((acc, r) => {
    acc[r.currency || 'TRY'] += r.amount || 0;
    return acc;
  }, { TRY: 0, USD: 0, EUR: 0 });

const multiCurrency = (t: Record<Currency, number>) => {
  const parts = CURRENCIES.filter(c => Math.abs(t[c]) > 0.004).map(c => (c === 'TRY' ? tl(t[c]) : money(t[c], c)));
  return parts.length ? parts : [tl(0)];
};

/** Eksen için "yuvarlak" üst sınır ve aralıklar */
const niceTicks = (max: number, count = 4) => {
  if (max <= 0) return [0];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || raw;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.999; v += step) ticks.push(v);
  return ticks;
};

// ---------- Gruplu sütun grafiği (aylık) ----------
interface Series { key: string; label: string; color: string; values: number[] }

const ColumnChart: React.FC<{ title: string; subtitle: string; months: string[]; series: Series[]; className?: string }> = ({ title, subtitle, months, series, className = '' }) => {
  const [hover, setHover] = useState<number | null>(null);
  // Grafik kutunun genişliğine sığar (telefonda yana kaydırma olmasın)
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(640);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth || 640));
    ro.observe(el);
    return () => ro.disconnect();
  }, [months.length]);
  const H = 210, top = 12, bottom = 28, left = 44, right = 4;
  const groupW = Math.max(14, Math.min(90, (boxW - left - right) / Math.max(1, months.length)));
  const W = left + right + groupW * months.length;
  // Dar ekranda ay etiketleri seyreltilir
  const labelEvery = Math.max(1, Math.ceil(40 / groupW));
  const max = Math.max(0, ...series.flatMap(s => s.values));
  const ticks = niceTicks(max);
  const yMax = ticks[ticks.length - 1] || 1;
  const y = (v: number) => top + (H - top - bottom) * (1 - v / yMax);
  const barW = Math.max(3, Math.min(24, (groupW - Math.min(12, groupW * 0.3) - 2 * (series.length - 1)) / series.length));
  const r = 4;

  return (
    <div className={`${CARD} p-4 ${className}`}>
      <CardHead icon={BarChart3} title={title} subtitle={subtitle} right={
        <div className="hidden sm:flex items-center gap-3 text-xs text-[#5E7491] shrink-0">
          {series.map(s => (
            <span key={s.key} className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ background: s.color }} />{s.label}</span>
          ))}
        </div>} />
      <div className="sm:hidden flex items-center gap-3 text-xs text-[#5E7491] -mt-1 mb-2">
        {series.map(s => (
          <span key={s.key} className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ background: s.color }} />{s.label}</span>
        ))}
      </div>
      {months.length === 0 ? (
        <p className="text-xs text-slate-500 py-10 text-center">Bu dönemde veri yok.</p>
      ) : (
        <div ref={boxRef} className="relative overflow-x-auto">
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block" role="img" aria-label={title}>
            {ticks.map(t => (
              <g key={t}>
                <line x1={left} x2={W - right} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeWidth={1} />
                <text x={left - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="#64748b">{compact(t)}</text>
              </g>
            ))}
            {months.map((m, i) => {
              const gx = left + i * groupW;
              const inner = series.length * barW + (series.length - 1) * 2;
              const x0 = gx + (groupW - inner) / 2;
              return (
                <g key={m} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => setHover(h => (h === i ? null : i))}>
                  <rect x={gx} y={top} width={groupW} height={H - top - bottom} fill={hover === i ? '#EAF5FC' : 'transparent'} />
                  {series.map((s, si) => {
                    const v = s.values[i] || 0;
                    const yy = y(v), h = (H - bottom) - yy;
                    const x = x0 + si * (barW + 2);
                    if (h <= 0) return null;
                    const rr = Math.min(r, h, barW / 2);
                    return (
                      <path key={s.key} fill={s.color}
                        d={`M${x},${H - bottom} V${yy + rr} Q${x},${yy} ${x + rr},${yy} H${x + barW - rr} Q${x + barW},${yy} ${x + barW},${yy + rr} V${H - bottom} Z`} />
                    );
                  })}
                  {i % labelEvery === 0 && (
                    <text x={gx + groupW / 2} y={H - bottom + 16} textAnchor="middle" fontSize={10} fill="#64748b">{monthLabel(m)}</text>
                  )}
                </g>
              );
            })}
            <line x1={left} x2={W - right} y1={H - bottom} y2={H - bottom} stroke="#cbd5e1" strokeWidth={1} />
          </svg>
          {hover !== null && (
            <div className="absolute top-1 pointer-events-none bg-[#0B2343] text-white text-xs rounded-lg px-3 py-2 shadow-lg"
              style={{ left: Math.max(0, Math.min(left + hover * groupW + groupW, W - 180)) }}>
              <div className="font-bold mb-1">{monthLabel(months[hover])}</div>
              {series.map(s => (
                <div key={s.key} className="flex items-center gap-1.5 tabular-nums">
                  <span className="w-2 h-2 rounded-sm" style={{ background: s.color }} />
                  {s.label}: <b>{tl(s.values[hover] || 0)}</b>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ---------- Telefon için tablo yerine kart listesi ----------
interface MobileRow { key: string; title: React.ReactNode; aside?: React.ReactNode; fields: [string, React.ReactNode][] }
const MobileList: React.FC<{ rows: MobileRow[]; empty?: string; upTo?: 'md' | 'lg' }> = ({ rows, empty = 'Bu dönemde veri yok.', upTo = 'md' }) => useWide(upTo) ? null : (
  <div className={`${upTo === 'lg' ? 'lg:hidden' : 'md:hidden'} divide-y divide-slate-100 border-t border-slate-200`}>
    {rows.length === 0 && <p className="py-6 text-center text-xs text-slate-500">{empty}</p>}
    {rows.map(r => (
      <div key={r.key} className="p-3">
        <div className="flex items-baseline justify-between gap-2">
          <div className="font-bold text-slate-900 text-sm min-w-0">{r.title}</div>
          {r.aside && <div className="font-black text-slate-900 text-sm tabular-nums whitespace-nowrap">{r.aside}</div>}
        </div>
        <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-xs tabular-nums">
          {r.fields.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-2 min-w-0">
              <dt className="text-slate-500 truncate">{k}</dt>
              <dd className="font-semibold text-slate-800 whitespace-nowrap">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    ))}
  </div>
);

// ---------- Halka grafik ----------
const PALETTE = ['#006DBB', '#00B49A', '#173F73', '#5DA9D6', '#008F79', '#90BBD8', '#5E7491'];
const Donut: React.FC<{ title: string; subtitle: string; icon?: React.ElementType; parts: { label: string; value: number; color?: string; note?: string }[]; center?: React.ReactNode; centerSub?: string; className?: string }> = ({ title, subtitle, icon = PieChart, parts, center, centerSub = 'toplam', className = '' }) => {
  const [hover, setHover] = useState<number | null>(null);
  const items = parts.filter(p => p.value > 0);
  const total = items.reduce((t, p) => t + p.value, 0);
  const R = 52, r = 34, C = 64;
  let a0 = -Math.PI / 2;
  const arcs = items.map((p, i) => {
    const a1 = a0 + (p.value / total) * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const pt = (rad: number, a: number) => `${C + rad * Math.cos(a)},${C + rad * Math.sin(a)}`;
    const d = items.length === 1
      ? `M${C - R},${C} a${R},${R} 0 1,0 ${2 * R},0 a${R},${R} 0 1,0 ${-2 * R},0 M${C - r},${C} a${r},${r} 0 1,1 ${2 * r},0 a${r},${r} 0 1,1 ${-2 * r},0`
      : `M${pt(R, a0)} A${R},${R} 0 ${large},1 ${pt(R, a1)} L${pt(r, a1)} A${r},${r} 0 ${large},0 ${pt(r, a0)} Z`;
    a0 = a1;
    return { d, color: p.color || PALETTE[i % PALETTE.length], i };
  });
  const h = hover !== null ? items[hover] : null;
  return (
    <div className={`${CARD} p-4 @container ${className}`}>
      <CardHead icon={icon} title={title} subtitle={subtitle} teal />
      {total <= 0 ? <p className="text-xs text-slate-500 py-8 text-center">Bu dönemde veri yok.</p> : (
        <div className="flex flex-col @[21rem]:flex-row items-center gap-3 @[21rem]:gap-4">
          <svg viewBox="0 0 128 128" className="w-36 h-36 shrink-0" role="img" aria-label={title}>
            {arcs.map(a => (
              <path key={a.i} d={a.d} fill={a.color} fillRule="evenodd" opacity={hover === null || hover === a.i ? 1 : 0.35}
                onMouseEnter={() => setHover(a.i)} onMouseLeave={() => setHover(null)} onClick={() => setHover(x => (x === a.i ? null : a.i))} className="cursor-pointer transition-opacity" />
            ))}
            <text x={C} y={C - 2} textAnchor="middle" fontSize={h ? 14 : 13} fontWeight={800} fill="#0B2343">{h ? `%${Math.round((h.value / total) * 100)}` : center ?? compact(total)}</text>
            <text x={C} y={C + 12} textAnchor="middle" fontSize={8.5} fill="#5E7491">{h ? compact(h.value) : centerSub}</text>
          </svg>
          <ul className="min-w-0 w-full @[21rem]:flex-1 space-y-1.5 text-xs">
            {items.map((p, i) => (
              <li key={p.label} className={`flex items-center gap-2 rounded-md px-1.5 py-0.5 ${hover === i ? 'bg-[#EAF5FC]' : ''}`} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: p.color || PALETTE[i % PALETTE.length] }} />
                <span className="truncate text-[#17365D] flex-1">{p.label}</span>
                <span className="tabular-nums font-bold text-[#0B2343] whitespace-nowrap">{tl(p.value)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

// ---------- Yatay çubuklar (en iyi firmalar) ----------
/** İlk 5 satır görünür; "Tümünü gör" ile hepsi (ilk 10 ürün / 8 şehir / 8 firma) */
const HBars: React.FC<{ title: string; subtitle: string; icon: React.ElementType; rows: { label: string; value: number; sub?: string }[]; color: string; fmt?: (v: number) => string; teal?: boolean }> = ({ title, subtitle, icon, rows, color, fmt = tl, teal }) => {
  const [all, setAll] = useState(false);
  const max = Math.max(1, ...rows.map(r => r.value));
  const shown = all ? rows : rows.slice(0, 5);
  return (
    <div className={`${CARD} p-4 flex flex-col`}>
      <CardHead icon={icon} title={title} subtitle={subtitle} teal={teal} />
      {rows.length === 0 ? <p className="text-xs text-slate-500 py-8 text-center">Bu dönemde veri yok.</p> : (
        <div className="space-y-2.5 flex-1">
          {shown.map((r, i) => (
            <div key={r.label} className="text-xs" title={r.sub ? `${r.label} · ${r.sub}` : r.label}>
              <div className="flex justify-between gap-2 mb-1">
                <span className="font-semibold text-[#17365D] truncate"><span className="text-[#5E7491] mr-1 tabular-nums">{i + 1}.</span>{r.label}</span>
                <span className="tabular-nums font-extrabold text-[#0B2343] whitespace-nowrap">{fmt(r.value)}</span>
              </div>
              <div className="h-1.5 rounded-full bg-[#EEF3F9] overflow-hidden">
                <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.max(2, (r.value / max) * 100)}%`, background: color }} />
              </div>
              {r.sub && <div className="text-[11px] text-[#5E7491] mt-0.5 truncate">{r.sub}</div>}
            </div>
          ))}
        </div>
      )}
      {rows.length > 5 && (
        <button type="button" onClick={() => setAll(a => !a)} aria-expanded={all}
          className="mt-3 self-start flex items-center gap-1 text-xs font-bold text-[#006DBB] hover:text-[#173F73]">
          {all ? 'İlk 5\'i göster' : `Tümünü gör (${rows.length})`}<ChevronDown className={`w-3.5 h-3.5 transition-transform ${all ? 'rotate-180' : ''}`} />
        </button>
      )}
    </div>
  );
};

/** Neden bekliyor: nedenlere göre adet ve tutar payı; satıra dokununca o nedendeki teklifler ve en sık geçen kalem */
const WaitingReasons: React.FC<{ rows: [string, { n: number; amt: number; list: Quote[] }][]; total: number; totalAmt: number; amountOf: (q: Quote) => number; onOpen?: (q: Quote) => void }> = ({ rows, total, totalAmt, amountOf, onOpen }) => {
  const [open, setOpen] = useState<string | null>(null);
  const known = rows.filter(([k]) => k !== 'Neden girilmemiş');
  const top = known[0];
  // En çok tutar kaybettiren nedendeki tekliflerde en sık geçen kalem
  const topItem = useMemo(() => {
    if (!top) return null;
    const m = new Map<string, { name: string; n: number }>();
    top[1].list.forEach(q => new Set((q.items || []).map(it => it.productName.trim())).forEach(name => {
      if (!name) return; const k = name.toLocaleLowerCase('tr'); const g = m.get(k) || { name, n: 0 }; g.n++; m.set(k, g);
    }));
    return [...m.values()].sort((a, b) => b.n - a.n)[0] || null;
  }, [top]);
  return (
    <div className="space-y-1">
      {top && (
        <p className="mb-2 rounded-xl bg-[#EAF5FC] border border-[#D3E6F5] px-3 py-2 text-xs text-[#17365D]">
          En çok tutar <b>{top[0]}</b> nedeniyle bekliyor: {top[1].n} teklif, {pct(top[1].amt, totalAmt)} pay.
          {topItem && topItem.n > 1 && <> Bu tekliflerin {topItem.n} tanesinde <b>{topItem.name}</b> var.</>}
        </p>
      )}
      {rows.map(([k, v]) => {
        const isOpen = open === k;
        return (
          <div key={k} className="text-xs">
            <button type="button" onClick={() => setOpen(isOpen ? null : k)} aria-expanded={isOpen} className="w-full text-left rounded-lg px-1.5 py-1 hover:bg-[#F1F6FC]">
              <div className="flex justify-between gap-2 mb-0.5">
                <span className="font-semibold text-[#17365D] flex items-center gap-1 min-w-0"><ChevronRight className={`w-3.5 h-3.5 shrink-0 text-[#5E7491] transition-transform ${isOpen ? 'rotate-90' : ''}`} />{k}</span>
                <span className="tabular-nums text-[#5E7491] whitespace-nowrap"><b className="text-[#0B2343]">{pct(v.n, total)}</b> · {v.n} teklif · <b className="text-[#17365D]">{tl(v.amt)}</b></span>
              </div>
              <div className="h-1.5 rounded-full bg-[#EEF3F9] overflow-hidden"><div className={`h-full rounded-full ${k === 'Neden girilmemiş' ? 'bg-slate-300' : 'bg-[#006DBB]'}`} style={{ width: `${Math.max(2, (v.amt / Math.max(1, totalAmt)) * 100)}%` }} /></div>
            </button>
            {isOpen && (
              <ul className="mt-1 mb-2 ml-5 divide-y divide-slate-100 rounded-lg border border-slate-100">
                {[...v.list].sort((a, b) => amountOf(b) - amountOf(a)).slice(0, 10).map(q => {
                  const days = Math.max(0, Math.floor((Date.now() - Date.parse(q.createdAt)) / 864e5));
                  return (
                    <li key={q.id}>
                      <button type="button" disabled={!onOpen} onClick={() => onOpen?.(q)} className="w-full text-left flex justify-between gap-2 px-2 py-1.5 hover:bg-slate-50 disabled:hover:bg-transparent">
                        <span className="min-w-0 break-words leading-snug"><b className="text-slate-800">{q.customerName}</b> <span className="text-slate-500">{q.quoteNumber} · {days} gün{splitReason(q.lostReason).note ? ` · ${splitReason(q.lostReason).note}` : ''}</span></span>
                        <span className="tabular-nums font-bold text-slate-800 whitespace-nowrap">{tl(amountOf(q))}</span>
                      </button>
                    </li>
                  );
                })}
                {v.list.length > 10 && <li className="px-2 py-1.5 text-slate-500">+{v.list.length - 10} teklif daha</li>}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
};

/** Kutucuğa tıklayınca açılan liste (aynı tablo PDF'e de basılır) */
const DetailModal: React.FC<{ section: PrintSection; period: string; busy?: boolean; onPrint: () => void; onClose: () => void }> = ({ section, period, busy, onPrint, onClose }) => (
  <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
    <div onClick={e => e.stopPropagation()} className="bg-white w-full sm:max-w-5xl rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 sm:px-6 py-4 bg-gradient-to-r from-[#0B2343] to-[#006DBB] text-white">
        <div className="min-w-0">
          <h3 className="font-black text-lg tracking-tight truncate">{section.heading}</h3>
          <p className="text-xs text-sky-200/80">{period} · {section.rows.length.toLocaleString('tr-TR')} kayıt</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button onClick={onPrint} disabled={busy} className="flex items-center gap-1.5 h-9 px-3 rounded-xl bg-brand-500 hover:bg-brand-400 disabled:opacity-60 text-white text-xs font-bold">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />} PDF Gör
          </button>
          <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0" aria-label="Kapat"><X className="w-5 h-5" /></button>
        </div>
      </div>
      {section.foot && (
        <div className="px-4 py-2 bg-slate-50 border-b border-slate-100 text-xs font-bold text-slate-700 tabular-nums">
          Toplam: {section.foot.filter(Boolean).slice(1).join(' · ')}
        </div>
      )}
      <div className="overflow-y-auto">
        {section.rows.length === 0 && <p className="p-8 text-center text-sm text-slate-500">Bu dönemde kayıt yok.</p>}
        {/* Telefon: kart */}
        <div className="md:hidden divide-y divide-slate-100">
          {section.rows.map((r, i) => (
            <div key={i} className="p-3 text-xs">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-bold text-slate-900 text-sm min-w-0">{r[1]}</span>
                <span className="font-black text-slate-900 tabular-nums whitespace-nowrap">{r[r.length - 1]}</span>
              </div>
              <div className="text-slate-500 mt-0.5">{[r[0], ...r.slice(2, -1)].filter(x => x && x !== '-').join(' · ')}</div>
            </div>
          ))}
        </div>
        {/* Tablet / masaüstü: tablo */}
        {section.rows.length > 0 && (
          <table className="hidden md:table w-full text-sm tabular-nums">
            <thead className="bg-slate-50 text-xs text-slate-500 font-bold sticky top-0">
              <tr>{section.columns.map((c, i) => <th key={i} className={`py-2.5 px-3 ${c.align === 'right' ? 'text-right' : 'text-left'}`}>{c.label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {section.rows.map((r, i) => (
                <tr key={i} className="hover:bg-slate-50">
                  {r.map((cell, ci) => (
                    <td key={ci} className={`py-2 px-3 ${section.columns[ci]?.align === 'right' ? 'text-right whitespace-nowrap font-semibold' : 'text-slate-700'} ${ci === 1 ? 'font-semibold text-slate-900' : ''}`}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  </div>
);

// ---------- Özet kartı (simge, başlık, büyük tutar, alt satır, sağ altta aylık küçük çizgi) ----------
const KPI_TONE = {
  blue: { icon: 'bg-[#EAF5FC] text-[#006DBB]', line: '#006DBB' },
  teal: { icon: 'bg-[#E6F7F4] text-[#008F79]', line: '#00B49A' },
  sky: { icon: 'bg-[#E6F5FC] text-[#0089C4]', line: '#009FE3' },
  navy: { icon: 'bg-[#EDF1F7] text-[#173F73]', line: '#204D84' },
} as const;
type KpiTone = keyof typeof KPI_TONE;

/** Aylık değerlerden küçük çizgi (son 12 ay); 2'den az ay varsa çizilmez */
const Spark: React.FC<{ values: number[]; color: string }> = ({ values, color }) => {
  const v = values.slice(-12);
  if (v.length < 2) return null;
  const W = 96, H = 34, max = Math.max(...v), min = Math.min(0, ...v);
  const x = (i: number) => (i / (v.length - 1)) * W;
  const y = (n: number) => H - 2 - ((n - min) / Math.max(1e-9, max - min)) * (H - 6);
  const line = v.map((n, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(n).toFixed(1)}`).join(' ');
  return (
    <svg aria-hidden viewBox={`0 0 ${W} ${H}`} className="pointer-events-none absolute right-2 bottom-2 w-20 sm:w-24 h-8 opacity-90">
      <path d={`${line} L${W} ${H} L0 ${H} Z`} fill={color} opacity={0.1} />
      <path d={line} fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
};

const KpiCard: React.FC<{ icon: React.ElementType; tone: KpiTone; label: string; value: React.ReactNode; sub?: string; spark?: number[]; onClick?: () => void }> = ({ icon: I, tone, label, value, sub, spark, onClick }) => {
  const t = KPI_TONE[tone];
  return (
    <button type="button" onClick={onClick} title={sub}
      className={`${CARD} relative overflow-hidden text-left p-3 sm:p-3.5 2xl:p-3 flex items-start transition-all hover:-translate-y-0.5 hover:shadow-[0_14px_30px_-20px_rgba(15,60,120,0.55)] active:scale-[0.99]`}>
      <span className="relative min-w-0 flex-1 pb-6 sm:pb-7">
        <span className="flex items-center gap-2 text-[12px] sm:text-[13px] font-bold text-[#17365D] truncate">
          <span className={`w-6 h-6 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center shrink-0 ${t.icon}`}><I className="w-3.5 h-3.5 sm:w-4 sm:h-4" /></span>{label}
        </span>
        <span className="block mt-1.5 text-[15px] sm:text-lg 2xl:text-[17px] font-black tabular-nums tracking-tight leading-tight text-[#0B2343] whitespace-nowrap truncate">{value}</span>
        {sub && <span className="block mt-0.5 text-[11px] sm:text-xs text-[#5E7491] truncate">{sub}</span>}
      </span>
      {spark && <Spark values={spark} color={t.line} />}
    </button>
  );
};

type CustKey = 'name' | 'city' | 'total' | 'totalAmt' | 'approved' | 'approvedAmt' | 'rate' | 'collected';

export const ReportsPanel: React.FC<ReportsPanelProps> = ({ quotes, collections, expenses, customers, onOpenQuote, onOpenCustomer, showBalances }) => {
  const rates = useRates(quotes);
  const qTry = (q: Quote) => quoteTry(q, rates);
  const [period, setPeriod] = useState<Period>('year');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  const [from, to] = useMemo<[string, string]>(() => {
    const now = new Date();
    const end = ymd(now);
    switch (period) {
      case 'month': return [ymd(new Date(now.getFullYear(), now.getMonth(), 1)), end];
      case '3m': return [ymd(new Date(now.getFullYear(), now.getMonth() - 2, 1)), end];
      case 'year': return [`${now.getFullYear()}-01-01`, end];
      case '12m': return [ymd(new Date(now.getFullYear(), now.getMonth() - 11, 1)), end];
      case 'custom': return [customFrom || '0000-00-00', customTo || '9999-12-31'];
      default: return ['0000-00-00', '9999-12-31'];
    }
  }, [period, customFrom, customTo]);

  const inRange = (d: string) => d >= from && d <= to;
  const pQuotes = useMemo(() => quotes.filter(q => inRange(quoteDay(q))), [quotes, from, to]);
  const pCollections = useMemo(() => collections.filter(c => inRange(c.date) && !isIade(c)), [collections, from, to]);
  const pExpenses = useMemo(() => expenses.filter(e => inRange(e.date)), [expenses, from, to]);

  const stats = useMemo(() => {
    const amount = (list: Quote[]) => list.reduce((s, q) => s + qTry(q), 0);
    const approved = pQuotes.filter(isApproved);
    const pending = pQuotes.filter(isPending);
    const passive = pQuotes.filter(q => isPassive(q));
    const cancelled = pQuotes.filter(q => q.status === 'iptal');
    const firms = new Set(pQuotes.map(q => q.customerName.trim().toLocaleLowerCase('tr')));
    const approvedFirms = new Set(approved.map(q => q.customerName.trim().toLocaleLowerCase('tr')));
    return {
      firms: firms.size, approvedFirms: approvedFirms.size,
      total: pQuotes.length, totalAmt: amount(pQuotes),
      approved: approved.length, approvedAmt: amount(approved),
      pending: pending.length, pendingAmt: amount(pending),
      cancelled: cancelled.length, cancelledAmt: amount(cancelled),
      // Bekleyen teklifler neden bekliyor (teklif detayında seçilen neden)
      passive: passive.length, passiveAmt: amount(passive),
      // Neden: karar bekleyenler + pasifler (neden seçilip artık beklenmeyenler)
      waiting: Object.entries([...pending, ...passive].reduce<Record<string, { n: number; amt: number; list: Quote[] }>>((m, q) => {
        const k = splitReason(q.lostReason).reason || 'Neden girilmemiş';
        m[k] = m[k] || { n: 0, amt: 0, list: [] }; m[k].n++; m[k].amt += qTry(q); m[k].list.push(q); return m;
      }, {})).sort((a, b) => (a[0] === 'Neden girilmemiş' ? 1 : 0) - (b[0] === 'Neden girilmemiş' ? 1 : 0) || b[1].amt - a[1].amt),
      // Rakip notları: "Rakip daha ucuz · ABC Isı 45.000 TL"
      rivals: [...pending, ...passive].filter(q => splitReason(q.lostReason).reason === 'Rakip daha ucuz')
        .map(q => ({ q, note: splitReason(q.lostReason).note })),
    };
  }, [pQuotes, rates]);

  const colTotals = useMemo(() => sumByCurrency(pCollections), [pCollections]);
  const expTotals = useMemo(() => sumByCurrency(pExpenses), [pExpenses]);

  // Aylık kırılım
  const monthly = useMemo(() => {
    const map = new Map<string, { quoteCount: number; quoteAmt: number; apprCount: number; apprAmt: number; col: number; exp: number }>();
    const get = (ym: string) => {
      if (!map.has(ym)) map.set(ym, { quoteCount: 0, quoteAmt: 0, apprCount: 0, apprAmt: 0, col: 0, exp: 0 });
      return map.get(ym)!;
    };
    pQuotes.forEach(q => {
      const m = get(quoteDay(q).slice(0, 7));
      m.quoteCount++; m.quoteAmt += qTry(q);
      if (isApproved(q)) { m.apprCount++; m.apprAmt += qTry(q); }
    });
    pCollections.forEach(c => { const m = get(c.date.slice(0, 7)); if (c.currency === 'TRY') m.col += c.amount; });
    pExpenses.forEach(e => { const m = get(e.date.slice(0, 7)); if (e.currency === 'TRY') m.exp += e.amount; });
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [pQuotes, pCollections, pExpenses, rates]);
  const months = monthly.map(([m]) => m);
  // Özet kartlarındaki küçük çizgi için bekleyen tutarın aylık dağılımı (yalnız görsel)
  const pendingByMonth = useMemo(() => {
    const m = new Map<string, number>();
    pQuotes.filter(isPending).forEach(q => { const k = quoteDay(q).slice(0, 7); m.set(k, (m.get(k) || 0) + qTry(q)); });
    return months.map(k => m.get(k) || 0);
  }, [pQuotes, rates, monthly]); // eslint-disable-line react-hooks/exhaustive-deps

  // En çok onay alan müşteriler / şehirler / teklifi verenler
  const groupQuotes = (keyOf: (q: Quote) => string) => {
    // Büyük/küçük harf farkı aynı firma sayılır ("ABC Yapı" = "Abc Yapı"); ilk görülen yazılış gösterilir
    const map = new Map<string, { name: string; total: number; totalAmt: number; approved: number; approvedAmt: number; city: string }>();
    pQuotes.forEach(q => {
      const name = keyOf(q).trim() || 'Belirtilmemiş';
      const k = name.toLocaleLowerCase('tr');
      const g = map.get(k) || { name, total: 0, totalAmt: 0, approved: 0, approvedAmt: 0, city: q.city || '' };
      g.total++; g.totalAmt += qTry(q);
      if (isApproved(q)) { g.approved++; g.approvedAmt += qTry(q); }
      map.set(k, g);
    });
    return [...map.values()].map(({ name, ...g }) => [name, g] as [string, Omit<typeof g, never>])
      .sort((a, b) => b[1].approvedAmt - a[1].approvedAmt || b[1].total - a[1].total);
  };
  const byCustomer = useMemo(() => groupQuotes(q => q.customerName), [pQuotes, rates]);
  // Şehirlere göre satış (bölge performansı)
  const cityRows = useMemo(() => groupQuotes(q => q.city || '').filter(([, g]) => g.totalAmt > 0).slice(0, 8)
    .map(([name, g]) => ({ label: name, value: g.approvedAmt, sub: `${g.total} teklif · ${tl(g.totalAmt)} · satış oranı ${pct(g.approvedAmt, g.totalAmt)}` })), [pQuotes, rates]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ürün bazında satış: onaylanan tekliflerin kalemlerinden (KDV dahil TL ve adet)
  const productStats = useMemo(() => {
    const prod = new Map<string, { label: string; value: number; qty: number; unit: string; quotes: Set<string> }>();
    pQuotes.filter(isApproved).forEach(q => (q.items || []).forEach(it => {
      const cur = it.currency || q.currency || 'TRY';
      const r = cur === 'USD' ? rates.USD : cur === 'EUR' ? rates.EUR : 1;
      const v = (it.quantity || 0) * (it.unitPrice || 0) * (1 - (it.discount || 0) / 100) * (1 + (it.vatRate ?? 20) / 100) * r;
      if (!(v > 0)) return;
      const code = (it.code || '').trim().toUpperCase();
      const k = code || it.productName.trim().toLocaleLowerCase('tr');
      const p = prod.get(k) || { label: it.productName.trim(), value: 0, qty: 0, unit: it.unit || 'Adet', quotes: new Set<string>() };
      p.value += v; p.qty += it.quantity || 0; p.quotes.add(q.id); prod.set(k, p);
    }));
    const all = [...prod.values()];
    return {
      products: [...all].sort((a, b) => b.value - a.value).slice(0, 10)
        .map(p => ({ label: p.label, value: p.value, sub: `${p.qty.toLocaleString('tr-TR')} ${p.unit.toLocaleLowerCase('tr')} · ${p.quotes.size} teklif` })),
      byQty: [...all].sort((a, b) => b.qty - a.qty).slice(0, 10)
        .map(p => ({ label: p.label, value: p.qty, sub: `${p.unit.toLocaleLowerCase('tr')} · ${tl(p.value)} · ${p.quotes.size} teklif` })),
    };
  }, [pQuotes, rates]); // eslint-disable-line react-hooks/exhaustive-deps

  // Müşteri performans tablosu (başlığa tıklayarak sıralanır)
  const [custSort, setCustSort] = useState<SortState<CustKey>>({ key: 'approvedAmt', dir: 'desc' });
  const [custQ, setCustQ] = useState('');
  const [custPage, setCustPage] = useState(0);
  const CUST_PAGE = 25;
  const colByCustomerMap = useMemo(() => {
    const map = new Map<string, number>();
    pCollections.filter(c => c.currency === 'TRY').forEach(c => {
      const k = c.customerName.trim().toLocaleLowerCase('tr');
      map.set(k, (map.get(k) || 0) + c.amount);
    });
    return map;
  }, [pCollections]);
  const customerRows = useMemo(() => {
    // Kara listedeki firmalar müşteri sıralamalarında gösterilmez
    const blocked = new Set((customers || []).filter(c => c.status === 'kara_liste').map(c => foldName(c.name)));
    const rows = byCustomer.filter(([name]) => !blocked.has(foldName(name))).map(([name, g]) => ({
      name, ...g,
      rate: g.totalAmt > 0 ? g.approvedAmt / g.totalAmt : 0,
      collected: colByCustomerMap.get(name.trim().toLocaleLowerCase('tr')) || 0,
    }));
    const val = (r: typeof rows[number]) => {
      switch (custSort.key) {
        case 'name': return 0;
        case 'city': return 0;
        default: return r[custSort.key];
      }
    };
    return rows.sort((a, b) => {
      const r = custSort.key === 'name' ? compareText(a.name, b.name)
        : custSort.key === 'city' ? compareText(a.city, b.city)
        : (val(a) as number) - (val(b) as number);
      return (custSort.dir === 'asc' ? r : -r) || compareText(a.name, b.name);
    });
  }, [byCustomer, colByCustomerMap, custSort, customers]);
  const sortCust = (key: CustKey, first: SortDir) => setCustSort(s => nextSort(s, key, first));
  // Firma / şehir araması (yalnız tabloyu süzer; hesaplar aynı)
  const custShown = useMemo(() => {
    const q = foldName(custQ);
    return q ? customerRows.filter(r => foldName(r.name).includes(q) || foldName(r.city || '').includes(q)) : customerRows;
  }, [customerRows, custQ]);
  useEffect(() => { setCustPage(0); }, [custQ, custSort, from, to]);
  const custPageRows = custShown.slice(custPage * CUST_PAGE, (custPage + 1) * CUST_PAGE);

  const monthlyTotals = useMemo(() => monthly.reduce((t, [, v]) => ({
    quoteCount: t.quoteCount + v.quoteCount, quoteAmt: t.quoteAmt + v.quoteAmt,
    apprCount: t.apprCount + v.apprCount, apprAmt: t.apprAmt + v.apprAmt, col: t.col + v.col, exp: t.exp + v.exp,
  }), { quoteCount: 0, quoteAmt: 0, apprCount: 0, apprAmt: 0, col: 0, exp: 0 }), [monthly]);

  const expByCategory = useMemo(() => {
    const map = new Map<string, number>();
    pExpenses.filter(e => e.currency === 'TRY').forEach(e => map.set(e.category || 'Diğer', (map.get(e.category || 'Diğer') || 0) + e.amount));
    return [...map.entries()].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value }));
  }, [pExpenses]);
  // Seçilen dönemdeki tahsilatlar ödeme şekline göre (TL)
  const colByMethod = useMemo(() => {
    const map = new Map<string, { value: number; count: number }>();
    pCollections.filter(c => (c.currency || 'TRY') === 'TRY').forEach(c => {
      const k = c.method || 'Diğer';
      const g = map.get(k) || { value: 0, count: 0 };
      g.value += c.amount; g.count++; map.set(k, g);
    });
    return [...map.entries()].sort((a, b) => b[1].value - a[1].value).map(([label, g]) => ({ label, ...g }));
  }, [pCollections]);
  // ---- Dönem etiketi, kutucuk listeleri ve PDF ----
  const trD = (d: string) => d.split('-').reverse().join('.');
  const periodLabel = period === 'all' ? 'Tüm kayıtlar'
    : `${from.startsWith('0000') ? 'Başlangıç' : trD(from)} – ${to.startsWith('9999') ? 'Bugün' : trD(to)}`;
  const STATUS_TR: Record<string, string> = {
    gonderildi: 'Beklemede', onaylandi: 'Onaylandı', iptal: 'İptal',
  };
  const byDateDesc = <T,>(list: T[], d: (x: T) => string) => [...list].sort((a, b) => d(b).localeCompare(d(a)));
  const amountCol = { label: 'Tutar', align: 'right' as const };

  const quoteSection = (heading: string, list: Quote[]): PrintSection => ({
    heading, compact: true,
    note: 'Tutarlar KDV dahildir.',
    columns: [{ label: 'Tarih', width: 64, nowrap: true }, { label: 'Firma', width: 262, clip: true }, { label: 'Teklif No', width: 92, clip: true }, { label: 'Şehir', width: 84, clip: true }, { label: 'Durum', width: 86, clip: true }, { ...amountCol, width: 130 }],
    rows: byDateDesc(list, quoteDay).map(q => [trD(quoteDay(q)), q.customerName, q.quoteNumber, q.city || '-', STATUS_TR[q.status] || q.status, formatQuoteAmount(q)]),
    foot: ['Toplam', `${list.length} teklif`, '', '', '', tl(list.reduce((t, q) => t + qTry(q), 0))],
  });
  type DetailKey = 'quotes' | 'approved' | 'pending' | 'collections' | 'expenses';
  const sectionFor = (k: DetailKey): PrintSection => {
    switch (k) {
      case 'quotes': return quoteSection('Verilen Teklifler', pQuotes);
      case 'approved': return quoteSection('Onaylanan Teklifler', pQuotes.filter(isApproved));
      case 'pending': return quoteSection('Bekleyen Teklifler', pQuotes.filter(isPending));
      case 'collections': return {
        heading: 'Yapılan Tahsilatlar', compact: true,
        columns: [{ label: 'Tarih', width: 64, nowrap: true }, { label: 'Firma', width: 240, clip: true }, { label: 'Şekil', width: 66, clip: true }, { label: 'Banka / Şube', width: 160, clip: true }, { label: 'Vade', width: 64, nowrap: true }, { ...amountCol, width: 124 }],
        rows: byDateDesc(pCollections, c => c.date).map(c => [trD(c.date), c.customerName, c.method,
          [c.bankName, c.bankBranch].filter(Boolean).join(' / ') || '-', c.dueDate ? trD(c.dueDate) : '-', money(c.amount, c.currency)]),
        foot: ['Toplam', `${pCollections.length} kayıt`, '', '', '', multiCurrency(colTotals).join(' + ')],
      };
      case 'expenses': return {
        heading: 'Yapılan Harcamalar', compact: true,
        columns: [{ label: 'Tarih', width: 64, nowrap: true }, { label: 'Kategori', width: 72, clip: true }, { label: 'Bölge', width: 92, clip: true }, { label: 'Ödeme', width: 100, clip: true }, { label: 'Açıklama', width: 290, clip: true }, { ...amountCol, width: 100 }],
        rows: byDateDesc(pExpenses, e => e.date).map(e => [trD(e.date), e.category, e.region || '-', e.method, e.description || '-', money(e.amount, e.currency)]),
        foot: ['Toplam', `${pExpenses.length} kayıt`, '', '', '', multiCurrency(expTotals).join(' + ')],
      };
    }
  };

  const [detail, setDetail] = useState<DetailKey | null>(null);

  const summaryDoc = (): PrintDoc => {
    const e = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const DAY_MS = 864e5;
    const pendingList = pQuotes.filter(isPending).sort((a, b) => qTry(b) - qTry(a));
    const bestMonth = [...monthly].sort((a, b) => b[1].apprAmt - a[1].apprAmt)[0];
    const firmsByAppr = [...customerRows].sort((a, b) => b.approvedAmt - a.approvedAmt).filter(r => r.approvedAmt > 0);
    const cities = groupQuotes(q => q.city || '').filter(([, g]) => g.totalAmt > 0);
    const knownReasons = stats.waiting.filter(([k]) => k !== 'Neden girilmemiş');
    const colTry = colTotals.TRY || 0;
    const share = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
    const highlights: NonNullable<PrintDoc['highlights']> = [];
    if (stats.total) highlights.push({ tone: 'teal', text: `Satış oranı <b>${pct(stats.approvedAmt, stats.totalAmt)}</b>: ${stats.total} teklif verildi, ${stats.approved} onay alındı (onay veren firma: ${stats.approvedFirms}).` });
    if (bestMonth && bestMonth[1].apprAmt > 0) highlights.push({ tone: 'blue', text: `En yüksek onay <b>${monthLabel(bestMonth[0])}</b> ayında: ${tl(bestMonth[1].apprAmt)} (${bestMonth[1].apprCount} teklif).` });
    if (firmsByAppr[0]) highlights.push({ tone: 'navy', text: `En çok onay veren firma <b>${e(firmsByAppr[0].name)}</b>: ${tl(firmsByAppr[0].approvedAmt)} (onaylardaki payı %${share(firmsByAppr[0].approvedAmt, stats.approvedAmt)}).` });
    if (cities[0] && cities[0][1].approvedAmt > 0) highlights.push({ tone: 'sky', text: `En güçlü şehir <b>${e(cities[0][0])}</b>: ${tl(cities[0][1].approvedAmt)} onay, satış oranı ${pct(cities[0][1].approvedAmt, cities[0][1].totalAmt)}.` });
    if (stats.approvedAmt > 0 && colTry > 0) highlights.push({ tone: 'teal', text: `Tahsilat / onay oranı <b>%${share(colTry, stats.approvedAmt)}</b>: dönemde ${tl(colTry)} tahsil edildi.` });
    if (pendingList[0]) highlights.push({ tone: 'amber', text: `<b>${stats.pending}</b> teklif (${tl(stats.pendingAmt)}) karar bekliyor; en büyüğü ${e(pendingList[0].customerName)}: ${tl(qTry(pendingList[0]))}.` });
    if (knownReasons[0]) highlights.push({ tone: 'rose', text: `En sık bekleme nedeni <b>${e(knownReasons[0][0])}</b>: ${knownReasons[0][1].n} teklif, ${tl(knownReasons[0][1].amt)}.` });
    if (colByMethod[0] && colTry > 0) highlights.push({ tone: 'slate', text: `Tahsilatta en çok kullanılan ödeme şekli <b>${e(colByMethod[0].label)}</b> (payı %${share(colByMethod[0].value, colTry)}).` });

    // ---- Yönetim için: geçen yılın aynı dönemi, müşteri yoğunlaşması, çek portföyü, açık alacaklar ----
    const shiftY = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`.replace('-02-29', '-02-28');
    const hasPrev = !from.startsWith('0000') && !to.startsWith('9999');
    const pFrom = hasPrev ? shiftY(from) : '', pTo = hasPrev ? shiftY(to) : '';
    const inPrev = (d: string) => hasPrev && d >= pFrom && d <= pTo;
    const prevQ = quotes.filter(q => inPrev(quoteDay(q)));
    const sumQ = (l: Quote[]) => l.reduce((a, q) => a + qTry(q), 0);
    const firmsOf = (l: Quote[]) => new Set(l.map(q => foldName(q.customerName))).size;
    const trySum = (l: { amount: number; currency?: string }[]) => l.filter(x => (x.currency || 'TRY') === 'TRY').reduce((a, x) => a + (x.amount || 0), 0);
    const prevAppr = prevQ.filter(isApproved);
    const prev = {
      total: prevQ.length, totalAmt: sumQ(prevQ), approved: prevAppr.length, approvedAmt: sumQ(prevAppr),
      firms: firmsOf(prevQ), approvedFirms: firmsOf(prevAppr),
      col: trySum(collections.filter(c => inPrev(c.date) && !isIade(c))), exp: trySum(expenses.filter(x => inPrev(x.date))),
    };
    const curExp = trySum(pExpenses);
    const chg = (a: number, b: number) => (b > 0 ? `${a >= b ? '+' : '−'}%${Math.abs(Math.round(((a - b) / b) * 100))}` : '-');
    const ptsChg = (a: number, b: number) => `${a >= b ? '+' : '−'}${Math.abs(Math.round(a - b))} puan`;
    const rate = (a: number, b: number) => (b > 0 ? (a / b) * 100 : 0);
    const yoyOk = hasPrev && prev.total > 0;
    if (yoyOk) highlights.unshift({ tone: stats.approvedAmt >= prev.approvedAmt ? 'teal' : 'rose',
      text: `Geçen yılın aynı dönemine göre onaylanan satış <b>${chg(stats.approvedAmt, prev.approvedAmt)}</b> (${tl(prev.approvedAmt)} → ${tl(stats.approvedAmt)}); tahsilat ${chg(colTry, prev.col)}.` });
    // Müşteri yoğunlaşması: satışın ne kadarı birkaç firmaya bağlı
    if (firmsByAppr.length >= 10 && stats.approvedAmt > 0) {
      const top5 = firmsByAppr.slice(0, 5).reduce((a, r) => a + r.approvedAmt, 0), top10 = firmsByAppr.slice(0, 10).reduce((a, r) => a + r.approvedAmt, 0);
      highlights.push({ tone: share(top5, stats.approvedAmt) >= 50 ? 'amber' : 'slate', text: `Müşteri yoğunlaşması: ilk 5 firma onaylanan satışın <b>%${share(top5, stats.approvedAmt)}</b>, ilk 10 firma %${share(top10, stats.approvedAmt)} payında (${firmsByAppr.length} firma onay verdi).` });
    }
    // Çek/senet portföyü: bugün itibarıyla vadesi gelmemiş (dönemden bağımsız)
    const today = ymd(new Date());
    const portfolio = collections.filter(c => (c.method === 'Çek' || c.method === 'Senet') && c.dueDate && c.dueDate > today && (c.currency || 'TRY') === 'TRY');
    const portTotal = portfolio.reduce((a, c) => a + c.amount, 0);
    const portByMonth = [...portfolio.reduce((m, c) => { const k = c.dueDate!.slice(0, 7); const g = m.get(k) || { n: 0, amt: 0 }; g.n++; g.amt += c.amount; m.set(k, g); return m; }, new Map<string, { n: number; amt: number }>())]
      .sort((a, b) => a[0].localeCompare(b[0]));
    const periodChecks = pCollections.filter(c => (c.method === 'Çek' || c.method === 'Senet') && c.dueDate && c.dueDate >= c.date && (c.currency || 'TRY') === 'TRY');
    const checkW = periodChecks.reduce((a, c) => a + c.amount, 0);
    const avgTerm = checkW > 0 ? Math.round(periodChecks.reduce((a, c) => a + c.amount * ((new Date(c.dueDate!).getTime() - new Date(c.date).getTime()) / DAY_MS), 0) / checkW) : 0;
    if (portTotal > 0) highlights.push({ tone: 'navy', text: `Portföyde vadesi gelmemiş <b>${portfolio.length}</b> çek/senet: ${tl(portTotal)}${avgTerm ? `; dönemde alınan çeklerin ortalama vadesi <b>${avgTerm} gün</b>` : ''}.` });
    // Açık alacaklar: Mikro bakiyesinden sonra girilen tahsilatlar düşülmüş tahmini bakiye
    const receivables = showBalances ? (customers || []).map(c => ({ c, b: estimatedBalance(c, collections) }))
      .filter((x): x is { c: Customer; b: NonNullable<ReturnType<typeof estimatedBalance>> } => !!x.b && x.b.estimate > 0.5)
      .sort((a, b) => b.b.estimate - a.b.estimate) : [];
    const recTotal = receivables.reduce((a, x) => a + x.b.estimate, 0);
    if (recTotal > 0) highlights.push({ tone: 'amber', text: `Açık alacak (tahmini cari bakiye) <b>${tl(recTotal)}</b>, ${receivables.length} firma; en büyük 5 firma payı %${share(receivables.slice(0, 5).reduce((a, x) => a + x.b.estimate, 0), recTotal)}.` });

    // Öneriler: veriden çıkan, yapılabilir işler (en fazla 6)
    const suggestions: NonNullable<PrintDoc['suggestions']> = [];
    const ageDays = (q: Quote) => Math.floor((Date.now() - new Date(q.createdAt).getTime()) / DAY_MS);
    const names = (list: string[]) => [...new Set(list)].slice(0, 3).join(', ');
    const oldPending = pendingList.filter(q => ageDays(q) > 30);
    if (oldPending.length) suggestions.push({ title: 'Eski bekleyenleri sonuçlandırın',
      text: `30 günden uzun süredir bekleyen ${oldPending.length} teklif var (${tl(oldPending.reduce((a, q) => a + qTry(q), 0))}). Öncelik: ${names(oldPending.map(q => q.customerName))}.` });
    const priceWait = stats.waiting.filter(([k]) => k === 'Fiyat yüksek' || k === 'Rakip daha ucuz');
    const priceN = priceWait.reduce((a, [, g]) => a + g.n, 0);
    if (priceN) suggestions.push({ title: 'Fiyat nedeniyle bekleyenleri revize edin',
      text: `${priceN} teklif (${tl(priceWait.reduce((a, [, g]) => a + g.amt, 0))}) fiyat yüksek / rakip ucuz nedeniyle bekliyor. İskonto, alternatif marka ya da vade ile yeniden teklif verilebilir.` });
    const noReason = stats.waiting.find(([k]) => k === 'Neden girilmemiş');
    if (noReason) suggestions.push({ title: 'Bekleme nedenlerini girin',
      text: `${noReason[1].n} bekleyen teklifte neden girilmemiş (${tl(noReason[1].amt)}). Neden girilince kayıp sebepleri ve takip listesi netleşir.` });
    const weakFirms = customerRows.filter(r => r.total >= 5 && r.totalAmt > 0 && r.approvedAmt / r.totalAmt < 0.4).sort((a, b) => b.totalAmt - a.totalAmt);
    if (weakFirms.length) suggestions.push({ title: 'Düşük dönüşümlü firmalarla görüşün',
      text: weakFirms.slice(0, 3).map(r => `${r.name} (${r.total} teklif, ${pct(r.approvedAmt, r.totalAmt)})`).join(', ') + ': teklif çok, onay az; nedenini konuşun.' });
    if (stats.approvedAmt > 0 && colTry / stats.approvedAmt < 0.7) suggestions.push({ title: 'Tahsilatı hızlandırın',
      text: `Tahsilat / onay oranı %${share(colTry, stats.approvedAmt)}. Açık bakiyeleri ve vadesi gelen çekleri takip edin.` });
    // Önemli müşteri sessizleşti: dönemde onay veren, son 60 günde teklif istemeyen
    const lastQuote = new Map<string, number>();
    quotes.forEach(q => { const k = foldName(q.customerName); lastQuote.set(k, Math.max(lastQuote.get(k) || 0, new Date(q.createdAt).getTime())); });
    const quiet = firmsByAppr.slice(0, 15).filter(r => Date.now() - (lastQuote.get(foldName(r.name)) || 0) > 60 * DAY_MS);
    if (quiet.length) suggestions.push({ title: 'Sessizleşen önemli müşterileri arayın',
      text: `${names(quiet.map(r => r.name))} son 60 günde teklif istemedi; dönemde onay vermiş firmalar.` });

    // ---- Bölge analizi: teklif, onay, bekleme nedeni ve harcama birlikte ----
    const avgRate = stats.totalAmt > 0 ? stats.approvedAmt / stats.totalAmt : 0;
    const monthsN = Math.max(1, monthly.length);
    const expTry = pExpenses.filter(x => (x.currency || 'TRY') === 'TRY');
    const expTotal = expTry.reduce((a, x) => a + x.amount, 0);
    // Harcamadaki bölge yazımı şehirle eşleştirilir ("KONYA BÖLGE" → Konya, "AFYON" → Afyonkarahisar)
    const cityOf = (region: string) => {
      const fr = foldName(region), w = fr.split(/\s+/)[0] || fr;
      const hit = cities.find(([n]) => { const fc = foldName(n); return fr === fc || fr.includes(fc) || (w.length >= 4 && fc.startsWith(w)); });
      return hit ? hit[0] : region.trim();
    };
    const expByCity = new Map<string, { name: string; amt: number; n: number }>();
    expTry.forEach(x => {
      const name = x.region?.trim() ? cityOf(x.region) : ''; if (!name) return;
      const k = foldName(name); const g = expByCity.get(k) || { name, amt: 0, n: 0 };
      g.amt += x.amount; g.n++; expByCity.set(k, g);
    });
    const cityRate = (g: { approvedAmt: number; totalAmt: number }) => (g.totalAmt > 0 ? g.approvedAmt / g.totalAmt : 0);
    const topReasonIn = (city: string) => {
      const m = new Map<string, number>();
      pQuotes.filter(q => (isPending(q) || isPassive(q)) && foldName(q.city || '') === foldName(city)).forEach(q => {
        const r = splitReason(q.lostReason).reason; if (r) m.set(r, (m.get(r) || 0) + 1);
      });
      return [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    };
    const homeCities = new Set([...cities].sort((a, b) => b[1].total - a[1].total).slice(0, 3).map(([n]) => foldName(n)));
    const REGION_ACTION: Record<string, string> = {
      'Teslim süresi': 'bölgede stok/depo olmaması teslimi uzatıyor olabilir; konsinye stok, yerel bayi ya da haftalık sabit sevkiyat günü değerlendirilebilir',
      'Fiyat yüksek': 'uzaklık ve nakliye maliyeti fiyatı yükseltiyor olabilir; bölgeye özel iskonto, toplu sevkiyat ya da alternatif marka denenebilir',
      'Rakip daha ucuz': 'bölgede yerel rakip güçlü; rakip fiyatları not edilip hedef fiyatlı teklif verilebilir',
      'Proje ertelendi': 'projeler ertelenmiş; proje takvimine göre arama tarihi girilmeli',
      'Müşteri düşünüyor': 'karar süreci uzun; teklif sonrası 3-5 gün içinde aranmalı',
    };
    const weakRegions = cities.filter(([name, g]) => g.total >= 5 && !homeCities.has(foldName(name)) && cityRate(g) < avgRate - 0.1)
      .sort((a, b) => b[1].totalAmt - a[1].totalAmt).slice(0, 3);
    const overallEff = stats.approvedAmt > 0 ? expTotal / stats.approvedAmt : 0;
    const regionTips = weakRegions.map(([name, g]) => {
      const ex = expByCity.get(foldName(name));
      const r = topReasonIn(name);
      const action = (r && REGION_ACTION[r[0]]) || 'bölgede depo/stok ve düzenli ziyaret olmaması geri dönüşü düşürüyor olabilir; bekleme nedenleri girilirse asıl sebep netleşir. Yerel bayi ya da anlaşmalı tesisatçı ile çalışmak değerlendirilebilir';
      return { title: `${name}: geri dönüş düşük`,
        text: `${g.total} teklif, ${g.approved} onay (satış oranı ${pct(g.approvedAmt, g.totalAmt)}, genel ${pct(stats.approvedAmt, stats.totalAmt)})${ex ? `; bölgeye ${tl(ex.amt)} saha harcaması yapıldı${g.approvedAmt > 0 ? ` (her 100 TL satışa ${trMoney((ex.amt / g.approvedAmt) * 100)} TL, genelde ${trMoney(overallEff * 100)} TL)` : ''}` : ''}. ${r ? `Bekleyenlerde en sık neden "${r[0]}" (${r[1]} teklif): ` : ''}${action}.` };
    });
    // Harcama verimi: bölgeye yapılan harcama ile o bölgeden onaylanan satış
    const effRows = [...expByCity.values()].map(x => {
      const c = cities.find(([n]) => foldName(n) === foldName(x.name));
      return { ...x, appr: c ? c[1].approvedAmt : 0, approved: c ? c[1].approved : 0, total: c ? c[1].total : 0 };
    }).sort((a, b) => b.amt - a.amt);
    const weakSet = new Set(weakRegions.map(([n]) => foldName(n)));
    // Zayıf bölge önerisinde harcama zaten yazılı; aynı bölge ikinci kez önerilmez
    const wasteful = effRows.filter(x => !weakSet.has(foldName(x.name)) && x.amt >= 5000 && (x.appr <= 0 || x.amt / x.appr > overallEff * 3)).slice(0, 2);
    wasteful.forEach(x => suggestions.push({ title: `${x.name}: harcama yüksek, satış düşük`,
      text: `Bölgeye ${tl(x.amt)} harcama (${x.n} kayıt) yapıldı; karşılığında ${x.approved} onay${x.appr > 0 ? ` (${tl(x.appr)}, her 100 TL satışa ${trMoney((x.amt / x.appr) * 100)} TL harcama; genelde ${trMoney(overallEff * 100)} TL)` : ''}. Ziyaretler sonuca bağlanmalı; ilk görüşmeler telefon/görüntülü yapılıp sahaya yalnız sıcak işler için gidilebilir.` }));
    suggestions.unshift(...regionTips);

    // ---- Harcama · tasarruf önerileri (en büyük kalemlere göre) ----
    const costTips: NonNullable<PrintDoc['costTips']> = [];
    const byCatCity = (cat: string) => {
      const m = new Map<string, number>();
      expTry.filter(x => foldName(x.category || '') === foldName(cat) && x.region?.trim()).forEach(x => { const k = cityOf(x.region!); m.set(k, (m.get(k) || 0) + x.amount); });
      return [...m.entries()].sort((a, b) => b[1] - a[1]);
    };
    const catN = (cat: string) => expTry.filter(x => foldName(x.category || '') === foldName(cat)).length;
    if (expTotal > 0) costTips.push({ title: 'Genel tablo',
      text: `Dönemde ${tl(expTotal)} saha harcaması (aylık ortalama ${tl(expTotal / monthsN)}).${stats.approvedAmt > 0 ? ` Her 100 TL onaylanan satış için ${trMoney(overallEff * 100)} TL harcandı.` : ''}${effRows[0] ? ` En çok harcama ${effRows[0].name} bölgesinde: ${tl(effRows[0].amt)}.` : ''}` });
    expByCategory.slice(0, 3).forEach(c => {
      const f = foldName(c.label), n = catN(c.label), sh = share(c.value, expTotal);
      const top = byCatCity(c.label).slice(0, 2).map(([k, v]) => `${k} ${tl(v)}`).join(', ');
      let tip = 'Kalem aylık gözden geçirilip gereksiz olanlar ayıklanabilir.';
      if (f.includes('yakit') || f.includes('akaryakit')) tip = 'Aynı bölgedeki ziyaretleri tek güne toplayan haftalık rota planı; akaryakıt filo kartı / istasyon anlaşması (genelde %3-6 indirim); düşük dönüşlü uzak bölgelerde ilk görüşmeyi telefon/görüntülü yapıp yalnız sıcak işler için yola çıkmak; düzenli bakım, lastik basıncı ve sabit hızla tüketim %5-10 düşer.';
      else if (f.includes('konaklama') || f.includes('otel')) tip = 'Sık gidilen şehirlerde anlaşmalı otel / kurumsal fiyat; bölge ziyaretlerini aynı haftaya toplayıp gece sayısını azaltmak; 2-2,5 saatlik mesafelerde günübirlik dönüş; konaklamayı satış potansiyeli yüksek bölgelere ayırmak.';
      else if (f.includes('yemek')) tip = 'Günlük yemek limiti ya da yemek kartı; müşteri ziyaretlerinde ikram/yemek bütçesini satış potansiyeline göre planlamak.';
      else if (f.includes('otoyol') || f.includes('kopru') || f.includes('hgs')) tip = 'Güzergâh karşılaştırması (ücretsiz yol ile süre farkı) ve rota planıyla tekrar eden geçişleri azaltmak.';
      costTips.push({ title: c.label, text: `${tl(c.value)} (${n} kayıt, payı %${sh}${top ? `; en çok ${top}` : ''}). ${tip}` });
    });

    // ---- Ek öne çıkanlar ----
    const firstQuote = new Map<string, number>();
    quotes.forEach(q => { const k = foldName(q.customerName); const t = new Date(q.createdAt).getTime(); if (!firstQuote.has(k) || t < firstQuote.get(k)!) firstQuote.set(k, t); });
    const fromT = from.startsWith('0000') ? 0 : new Date(from).getTime();
    const newFirms = customerRows.filter(r => (firstQuote.get(foldName(r.name)) || 0) >= fromT);
    if (fromT && newFirms.length) highlights.push({ tone: 'teal', text: `Dönemde <b>${newFirms.length}</b> yeni firmaya ilk kez teklif verildi; bunlardan ${newFirms.filter(r => r.approved > 0).length} tanesi onay verdi (${tl(newFirms.reduce((a, r) => a + r.approvedAmt, 0))}).` });
    const mostAsked = [...customerRows].sort((a, b) => b.total - a.total)[0];
    if (mostAsked) highlights.push({ tone: 'blue', text: `En çok teklif istenen firma <b>${e(mostAsked.name)}</b>: ${mostAsked.total} teklif, ${mostAsked.approved} onay (${pct(mostAsked.approvedAmt, mostAsked.totalAmt)}).` });
    const curYm = ymd(new Date()).slice(0, 7);
    const full = monthly.filter(([m]) => m < curYm);
    if (full.length >= 2) {
      const [m1, v1] = full[full.length - 1], [, v0] = full[full.length - 2];
      const ch = v0.apprAmt > 0 ? Math.round(((v1.apprAmt - v0.apprAmt) / v0.apprAmt) * 100) : 0;
      highlights.push({ tone: ch >= 0 ? 'teal' : 'rose', text: `Son tamamlanan ay <b>${monthLabel(m1)}</b>: ${tl(v1.apprAmt)} onay, önceki aya göre <b>${ch >= 0 ? '+' : ''}%${Math.abs(ch)}</b>${ch < 0 ? ' düşüş' : ' artış'}.` });
    }
    const decided = pQuotes.filter(q => isApproved(q) && q.approvedAt);
    if (decided.length >= 5) {
      const days = decided.map(q => (new Date(q.approvedAt!).getTime() - new Date(q.createdAt).getTime()) / DAY_MS).filter(d => d >= 0).sort((a, b) => a - b);
      if (days.length) highlights.push({ tone: 'sky', text: `Teklif verildikten sonra onay ortalama <b>${Math.round(days[Math.floor(days.length / 2)])} gün</b> içinde geliyor (ortanca, ${days.length} teklif).` });
    }
    if (expTotal > 0 && stats.approvedAmt > 0) highlights.push({ tone: 'rose', text: `Saha harcaması ${tl(expTotal)}: her 100 TL onaylanan satış için <b>${trMoney(overallEff * 100)} TL</b>; en büyük kalem ${e(expByCategory[0]?.label || '-')} (payı %${share(expByCategory[0]?.value || 0, expTotal)}).` });
    const bestEff = effRows.filter(x => x.appr > 0 && x.amt >= 3000).sort((a, b) => a.amt / a.appr - b.amt / b.appr)[0];
    if (bestEff) highlights.push({ tone: 'navy', text: `Harcamasına göre en verimli bölge <b>${e(bestEff.name)}</b>: ${tl(bestEff.amt)} harcamayla ${tl(bestEff.appr)} onay.` });

    return {
      title: 'Satış ve Tahsilat Raporu',
      subtitle: 'Teklif, onay, tahsilat ve harcama özeti',
      period: periodLabel,
      fillGaps: true,
      fileName: `Enyap_Rapor_${from.startsWith('0000') ? 'tum' : from}_${to.startsWith('9999') ? ymd(new Date()) : to}`,
      summary: [
        { label: 'Verilen Teklif', value: tl(stats.totalAmt), sub: `${stats.total} teklif · ${stats.firms} firma`, tone: 'blue', spark: monthly.map(([, v]) => v.quoteAmt) },
        { label: 'Onaylanan', value: tl(stats.approvedAmt), sub: `${stats.approved} teklif · satış oranı ${pct(stats.approvedAmt, stats.totalAmt)}`, tone: 'teal', spark: monthly.map(([, v]) => v.apprAmt) },
        { label: 'Bekleyen', value: tl(stats.pendingAmt), sub: `${stats.pending} teklif karar bekliyor`, tone: 'amber', spark: pendingByMonth },
        { label: 'Yapılan Tahsilat', value: multiCurrency(colTotals).join(' + '), sub: `${pCollections.length} kayıt`, tone: 'navy', spark: monthly.map(([, v]) => v.col) },
        { label: 'Yapılan Harcama', value: multiCurrency(expTotals).join(' + '), sub: `${pExpenses.length} kayıt`, tone: 'rose', spark: monthly.map(([, v]) => v.exp) },
        { label: 'Ortalama Teklif', value: tl(stats.total ? stats.totalAmt / stats.total : 0), sub: `onaylananlarda ${tl(stats.approved ? stats.approvedAmt / stats.approved : 0)}`, tone: 'sky', spark: monthly.map(([, v]) => (v.quoteCount ? v.quoteAmt / v.quoteCount : 0)) },
      ],
      highlights,
      suggestions: suggestions.slice(0, 10),
      costTips,
      // Her veri tek yerde: tabloda ayrıntısı olanın grafiği yok (firma, şehir, bölge), grafikte tamamı görünenin tablosu yok
      charts: [
        { type: 'columns', wide: true, title: 'Aylık Teklif, Onay ve Tahsilat', subtitle: 'Tutarlar TL (KDV dahil); altta o ay verilen tekliflerin satış oranı', months: months.map(monthLabel), series: [
          { label: 'Verilen', color: C_QUOTE, values: monthly.map(([, v]) => v.quoteAmt) },
          { label: 'Onaylanan', color: C_APPROVED, values: monthly.map(([, v]) => v.apprAmt) },
          { label: 'Tahsilat', color: '#173F73', values: monthly.map(([, v]) => v.col) },
        ], rates: { label: 'Satış oranı', values: monthly.map(([, v]) => (v.quoteAmt > 0 ? (v.apprAmt / v.quoteAmt) * 100 : null)) } },
        { type: 'share', title: 'Teklif Durumu', subtitle: 'Verilen teklif tutarının dağılımı', center: pct(stats.approvedAmt, stats.totalAmt), centerSub: 'satış oranı', parts: [
          { label: `Onaylanan (${stats.approved})`, value: stats.approvedAmt, color: C_APPROVED },
          { label: `Bekleyen (${stats.pending})`, value: stats.pendingAmt, color: '#5DA9D6' },
          { label: `Pasif (${stats.passive})`, value: stats.passiveAmt, color: '#90BBD8' },
          { label: `İptal (${stats.cancelled})`, value: stats.cancelledAmt, color: '#E11D48' },
        ] },
        { type: 'share', title: 'Neden Bekliyor?', subtitle: 'Bekleyen ve pasif tekliflerin nedenleri (adet, tutar, pay)', center: String(stats.pending + stats.passive), centerSub: 'teklif',
          parts: stats.waiting.map(([k, g], i) => ({ label: `${k} (${g.n})`, value: g.amt, color: k === 'Neden girilmemiş' ? '#B8C7D9' : PALETTE[i % PALETTE.length] })) },
        { type: 'share', title: 'Tahsilat · Ödeme Şekli', subtitle: 'Dönemde yapılan tahsilatlar (TL)', center: String(pCollections.length), centerSub: 'tahsilat',
          parts: colByMethod.map((r, i) => ({ label: `${r.label} (${r.count})`, value: r.value, color: PALETTE[i % PALETTE.length] })) },
        ...(expTotal > 0 ? [
          { type: 'share' as const, title: 'Harcama · Kategori', subtitle: 'Dönemde yapılan saha harcamaları (TL)', center: String(pExpenses.length), centerSub: 'harcama',
            parts: expByCategory.map((r, i) => ({ label: r.label, value: r.value, color: PALETTE[i % PALETTE.length] })) },
        ] : []),
        ...(productStats.products.length ? [
          { type: 'bars' as const, title: 'En Çok Satan Ürünler', subtitle: 'Onaylanan tekliflerin kalemlerinden, tutara göre ilk 10 (KDV dahil TL) · miktar · teklif', color: C_APPROVED, rows: productStats.products },
        ] : []),
      ],
      sections: [
        ...(yoyOk ? [{
          heading: 'Geçen Yılla Karşılaştırma', note: `Aynı tarih aralığı: ${trD(pFrom)} – ${trD(pTo)} ile ${trD(from)} – ${trD(to)}. Tutarlar TL.`,
          columns: [{ label: 'Gösterge' }, { label: 'Geçen Yıl', align: 'right' as const }, { label: 'Bu Dönem', align: 'right' as const }, { label: 'Değişim', align: 'right' as const }],
          rows: [
            ['Verilen teklif (adet)', String(prev.total), String(stats.total), chg(stats.total, prev.total)],
            ['Verilen teklif tutarı', tl(prev.totalAmt), tl(stats.totalAmt), chg(stats.totalAmt, prev.totalAmt)],
            ['Onaylanan teklif (adet)', String(prev.approved), String(stats.approved), chg(stats.approved, prev.approved)],
            ['Onaylanan tutar', tl(prev.approvedAmt), tl(stats.approvedAmt), chg(stats.approvedAmt, prev.approvedAmt)],
            ['Satış oranı (tutar)', pct(prev.approvedAmt, prev.totalAmt), pct(stats.approvedAmt, stats.totalAmt), ptsChg(rate(stats.approvedAmt, stats.totalAmt), rate(prev.approvedAmt, prev.totalAmt))],
            ['Teklif verilen firma', String(prev.firms), String(stats.firms), chg(stats.firms, prev.firms)],
            ['Onay veren firma', String(prev.approvedFirms), String(stats.approvedFirms), chg(stats.approvedFirms, prev.approvedFirms)],
            ['Ortalama onaylı teklif', tl(prev.approved ? prev.approvedAmt / prev.approved : 0), tl(stats.approved ? stats.approvedAmt / stats.approved : 0),
              chg(stats.approved ? stats.approvedAmt / stats.approved : 0, prev.approved ? prev.approvedAmt / prev.approved : 0)],
            ['Tahsilat (TL)', tl(prev.col), tl(colTry), chg(colTry, prev.col)],
            ['Saha harcaması (TL)', tl(prev.exp), tl(curExp), chg(curExp, prev.exp)],
            ['100 TL satışa harcama', prev.approvedAmt ? `${trMoney((prev.exp / prev.approvedAmt) * 100)} TL` : '-', stats.approvedAmt ? `${trMoney((curExp / stats.approvedAmt) * 100)} TL` : '-', ''],
          ],
        }] : []),
        {
          heading: 'Aylık Özet', rateCols: [5],
          note: 'Tutarlar TL. Satış oranı = onaylanan tutar ÷ verilen teklif tutarı.',
          columns: [{ label: 'Ay' }, { label: 'Teklif', align: 'right' }, { label: 'Teklif Tutarı', align: 'right' }, { label: 'Onay', align: 'right' },
            { label: 'Onay Tutarı', align: 'right' }, { label: 'Satış Oranı', align: 'right' }, { label: 'Tahsilat', align: 'right' }, { label: 'Harcama', align: 'right' }],
          rows: monthly.map(([m, v]) => [monthLabel(m), String(v.quoteCount), tl(v.quoteAmt), String(v.apprCount), tl(v.apprAmt), pct(v.apprAmt, v.quoteAmt), tl(v.col), tl(v.exp)]),
          foot: ['Toplam', String(monthlyTotals.quoteCount), tl(monthlyTotals.quoteAmt), String(monthlyTotals.apprCount), tl(monthlyTotals.apprAmt),
            pct(monthlyTotals.apprAmt, monthlyTotals.quoteAmt), tl(monthlyTotals.col), tl(monthlyTotals.exp)],
        },
        {
          heading: 'Müşteri Performansı', note: 'Onaylanan tutara göre ilk 30 firma.', rank: true, rateCols: [6], compact: true,
          columns: [{ label: 'Firma', width: 196, clip: true }, { label: 'Şehir', width: 76, clip: true }, { label: 'Teklif', align: 'right', width: 40 }, { label: 'Teklif Tutarı', align: 'right', width: 94 },
            { label: 'Onay', align: 'right', width: 36 }, { label: 'Onay Tutarı', align: 'right', width: 94 }, { label: 'Satış Oranı', align: 'right', width: 62 }, { label: 'Tahsilat', align: 'right', width: 94 }],
          rows: [...customerRows].sort((a, b) => b.approvedAmt - a.approvedAmt || b.totalAmt - a.totalAmt).slice(0, 30)
            .map(r => [r.name, r.city || '-', String(r.total), tl(r.totalAmt), String(r.approved), tl(r.approvedAmt), pct(r.approvedAmt, r.totalAmt), r.collected ? tl(r.collected) : '-']),
        },
        {
          heading: 'Şehir Performansı', rank: true, rateCols: [5],
          columns: [{ label: 'Şehir' }, { label: 'Teklif', align: 'right' }, { label: 'Teklif Tutarı', align: 'right' }, { label: 'Onay', align: 'right' },
            { label: 'Onay Tutarı', align: 'right' }, { label: 'Satış Oranı', align: 'right' }],
          rows: cities.map(([name, g]) => [name, String(g.total), tl(g.totalAmt), String(g.approved), tl(g.approvedAmt), pct(g.approvedAmt, g.totalAmt)]),
        },
        {
          heading: 'En Büyük Bekleyen Teklifler', note: 'Karar bekleyen ilk 15 teklif (tutara göre; dövizliler güncel kurla TL, KDV dahil).', rank: true, compact: true,
          columns: [{ label: 'Tarih', width: 64, nowrap: true }, { label: 'Firma', width: 206, clip: true }, { label: 'Teklif No', width: 84, clip: true }, { label: 'Şehir', width: 76, clip: true }, { label: 'Gün', align: 'right', width: 36 }, { label: 'Neden', width: 100, clip: true }, { ...amountCol, width: 126 }],
          rows: pendingList.slice(0, 15).map(q => [trD(quoteDay(q)), q.customerName, q.quoteNumber || '-', q.city || '-',
            String(Math.max(0, Math.floor((Date.now() - new Date(q.createdAt).getTime()) / DAY_MS))), splitReason(q.lostReason).reason || '-', tl(qTry(q))]),
          foot: ['Toplam', `${stats.pending} bekleyen`, '', '', '', '', tl(stats.pendingAmt)],
        },
        ...(effRows.length ? [{
          heading: 'Harcama Verimi (Bölgeye Göre)', note: 'Bölgeye yapılan saha harcaması ile o şehirden gelen onaylar.',
          columns: [{ label: 'Bölge' }, { label: 'Harcama', align: 'right' as const }, { label: 'Kayıt', align: 'right' as const }, { label: 'Teklif', align: 'right' as const },
            { label: 'Onay', align: 'right' as const }, { label: 'Onay Tutarı', align: 'right' as const }, { label: '100 TL satışa harcama', align: 'right' as const }],
          rows: effRows.map(x => [x.name, tl(x.amt), String(x.n), String(x.total), String(x.approved), x.appr ? tl(x.appr) : '-', x.appr ? `${trMoney((x.amt / x.appr) * 100)} TL` : 'satış yok']),
          foot: ['Toplam', tl(expTotal), String(expTry.length), '', '', tl(stats.approvedAmt), stats.approvedAmt ? `${trMoney(overallEff * 100)} TL` : '-'],
        }] : []),
        ...(receivables.length ? [{
          heading: 'Açık Alacaklar (Cari Bakiye)', note: 'Mikro bakiyesinden, bakiye tarihinden sonra girilen tahsilatlar düşülerek; bugün itibarıyla en büyük 20 firma (TL).', rank: true, compact: true,
          columns: [{ label: 'Firma', width: 250, clip: true }, { label: 'Bakiye Tarihi', width: 78, nowrap: true }, { label: 'Mikro Bakiye', align: 'right' as const, width: 112 },
            { label: 'Sonra Tahsilat', align: 'right' as const, width: 112 }, { label: 'Tahmini Bakiye', align: 'right' as const, width: 120 }],
          rows: receivables.slice(0, 20).map(x => [x.c.name, trD(x.b.date), tl(x.b.balance), x.b.collectedAfter ? tl(x.b.collectedAfter) : '-', tl(x.b.estimate)]),
          foot: ['Toplam', `${receivables.length} firma`, '', '', tl(recTotal)],
        }] : []),
        ...(portByMonth.length ? [{
          heading: 'Çek / Senet Portföyü (Vade Ayına Göre)', note: 'Bugün itibarıyla vadesi gelmemiş TL çek ve senetler; beklenen nakit girişi.',
          columns: [{ label: 'Vade Ayı' }, { label: 'Adet', align: 'right' as const }, { label: 'Tutar (TL)', align: 'right' as const }, { label: 'Pay', align: 'right' as const }],
          rows: portByMonth.map(([m, g]) => [monthLabel(m), String(g.n), tl(g.amt), pct(g.amt, portTotal)]),
          foot: ['Toplam', String(portfolio.length), tl(portTotal), ''],
        }] : []),
      ],
    };
  };

  // Önce önizleme gösterilir, kullanıcı bakıp onaylayınca gönderilir (tüm raporlarda ortak)
  const report = useReportSender();
  const sending = report.busy, sendMsg = report.msg;
  const doPrint = (target: 'summary' | DetailKey) => report.open(target === 'summary' ? summaryDoc() : {
    title: sectionFor(target).heading, period: periodLabel,
    fileName: `Enyap_${sectionFor(target).heading.replace(/[^\p{L}\p{N}]+/gu, '_')}`, sections: [sectionFor(target)],
  });


  const PERIODS: [Period, string][] = [['month', 'Bu Ay'], ['3m', 'Son 3 Ay'], ['year', 'Bu Yıl'], ['12m', 'Son 12 Ay'], ['all', 'Tümü'], ['custom', 'Tarih Seç']];

  // Önizlemesiz doğrudan PDF indirme (aynı rapor)
  const [dlBusy, setDlBusy] = useState(false);
  const [dlMsg, setDlMsg] = useState('');
  const downloadSummary = async () => {
    if (dlBusy) return;
    setDlBusy(true); setDlMsg('');
    try { setDlMsg(await sendReportFile(await buildReportPdf(summaryDoc()), true)); }
    catch { setDlMsg('PDF hazırlanamadı, tekrar deneyin.'); }
    finally { setDlBusy(false); }
  };

  const topFirms = [...customerRows].sort((a, b) => b.approvedAmt - a.approvedAmt).filter(r => r.approvedAmt > 0).slice(0, 8)
    .map(r => ({ label: r.name, value: r.approvedAmt, sub: `${r.approved} onay · satış oranı ${pct(r.approvedAmt, r.totalAmt)}` }));
  const hasWaiting = stats.pending + stats.passive > 0;
  const firmBtn = (name: string, cls: string) => onOpenCustomer
    ? <button type="button" onClick={() => onOpenCustomer(name)} className={`${cls} text-left hover:text-[#006DBB] hover:underline underline-offset-2`}>{name}</button>
    : <span className={cls}>{name}</span>;

  return (
    <div className="space-y-3 lg:space-y-4">
      {/* Dönem seçimi + işlemler (tek satır; telefonda dönemler yana kayar) */}
      <div className={`${CARD} p-2.5 sm:p-3 flex flex-wrap items-center gap-2`}>
        <span className="hidden xl:flex items-center gap-2 font-bold text-[#0B2343] text-sm pr-1">
          <span className="w-8 h-8 rounded-lg bg-[#EAF5FC] text-[#006DBB] flex items-center justify-center"><CalendarDays className="w-4 h-4" /></span>Rapor Dönemi
        </span>
        <div className="w-full lg:w-auto lg:flex-1 min-w-0 flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1">
          {PERIODS.map(([p, label]) => (
            <button key={p} onClick={() => setPeriod(p)} aria-pressed={period === p}
              className={`shrink-0 flex items-center gap-1.5 h-9 px-3.5 rounded-xl text-[13px] font-bold border whitespace-nowrap transition-colors ${period === p ? 'bg-[#006DBB] text-white border-[#006DBB] shadow-[0_8px_18px_-10px_rgba(0,109,187,0.9)]' : 'bg-white text-[#17365D] border-[#E2EAF3] hover:bg-[#F1F6FC]'}`}>
              {p === 'custom' && <Calendar className="w-4 h-4" />}{label}
            </button>
          ))}
        </div>
        <div className="w-full lg:w-auto flex items-center gap-2">
          <button onClick={() => doPrint('summary')} disabled={sending}
            className="flex-1 lg:flex-none justify-center flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#006DBB] hover:bg-[#173F73] disabled:opacity-60 text-white text-[13px] font-bold shadow-[0_8px_18px_-10px_rgba(0,109,187,0.9)]">
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />} {sending ? 'Rapor hazırlanıyor…' : 'Raporu Gör ve Gönder'}
          </button>
          <button onClick={downloadSummary} disabled={dlBusy} title="Raporu PDF olarak indir" aria-label="Raporu PDF olarak indir"
            className="w-9 h-9 flex items-center justify-center rounded-xl border border-[#E2EAF3] bg-white text-[#006DBB] hover:bg-[#F1F6FC] disabled:opacity-60 shrink-0">
            {dlBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          </button>
        </div>
        {period === 'custom' && (
          <div className="w-full grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-xs text-slate-500 sm:w-auto sm:flex">
            <DateInput value={customFrom} onChange={setCustomFrom} className="w-full sm:w-36 p-2 border border-[#E2EAF3] rounded-lg text-sm" />
            <span>-</span>
            <DateInput value={customTo} onChange={setCustomTo} className="w-full sm:w-36 p-2 border border-[#E2EAF3] rounded-lg text-sm" />
          </div>
        )}
        {(sendMsg || dlMsg) && <p className="w-full text-xs text-slate-600">{sendMsg || dlMsg}</p>}
      </div>

      {/* Özet kartları — dokununca ilgili liste açılır */}
      <div className="grid grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-2.5 lg:gap-3">
        <KpiCard icon={FileText} tone="blue" label="Verilen Teklif" value={tl(stats.totalAmt)}
          sub={`${stats.total.toLocaleString('tr-TR')} teklif · ${stats.firms} firma`} spark={monthly.map(([, v]) => v.quoteAmt)} onClick={() => setDetail('quotes')} />
        <KpiCard icon={CheckCircle2} tone="teal" label="Onaylanan" value={tl(stats.approvedAmt)}
          sub={`${stats.approved.toLocaleString('tr-TR')} teklif · satış oranı ${pct(stats.approvedAmt, stats.totalAmt)}`} spark={monthly.map(([, v]) => v.apprAmt)} onClick={() => setDetail('approved')} />
        <KpiCard icon={Clock} tone="sky" label="Bekleyen" value={tl(stats.pendingAmt)}
          sub={`${stats.pending.toLocaleString('tr-TR')} teklif karar bekliyor`} spark={pendingByMonth} onClick={() => setDetail('pending')} />
        <KpiCard icon={Wallet} tone="teal" label="Yapılan Tahsilat"
          value={multiCurrency(colTotals).map(x => <span key={x} className="block truncate">{x}</span>)} sub={`${pCollections.length} kayıt`} spark={monthly.map(([, v]) => v.col)} onClick={() => setDetail('collections')} />
        <KpiCard icon={Receipt} tone="navy" label="Yapılan Harcama"
          value={multiCurrency(expTotals).map(x => <span key={x} className="block truncate">{x}</span>)} sub={`${pExpenses.length} kayıt`} spark={monthly.map(([, v]) => v.exp)} onClick={() => setDetail('expenses')} />
        <KpiCard icon={BarChart3} tone="blue" label="Ortalama Teklif"
          value={tl(stats.total ? stats.totalAmt / stats.total : 0)} sub={`onaylananlarda ort. ${tl(stats.approved ? stats.approvedAmt / stats.approved : 0)}`}
          spark={monthly.map(([, v]) => (v.quoteCount ? v.quoteAmt / v.quoteCount : 0))} onClick={() => setDetail('quotes')} />
      </div>

      {/* Analiz: aylık grafik + teklif durumu + ödeme şekli */}
      <div className="grid gap-3 lg:gap-4 md:grid-cols-2 xl:grid-cols-12">
        <ColumnChart className="md:col-span-2 xl:col-span-6" title="Aylık Teklif ve Onay" subtitle="Verilen teklif tutarı ile onaylanan tutar (TL)" months={months}
          series={[
            { key: 'q', label: 'Verilen Teklif', color: C_QUOTE, values: monthly.map(([, v]) => v.quoteAmt) },
            { key: 'a', label: 'Onaylanan', color: C_APPROVED, values: monthly.map(([, v]) => v.apprAmt) },
          ]} />
        <Donut className="xl:col-span-3" icon={CheckCircle2} title="Teklif Durumu" subtitle="Dönemde verilen tekliflerin tutara göre dağılımı"
          center={pct(stats.approvedAmt, stats.totalAmt)} centerSub="satış oranı"
          parts={[
            { label: 'Onaylanan', value: stats.approvedAmt, color: C_APPROVED },
            { label: 'Bekleyen', value: stats.pendingAmt, color: '#5DA9D6' },
            { label: 'Pasif', value: stats.passiveAmt, color: '#5E7491' },
            { label: 'İptal', value: stats.cancelledAmt, color: '#e11d48' },
          ]} />
        <Donut className="xl:col-span-3" icon={Wallet} title="Tahsilat · Ödeme Şekli" subtitle="Seçilen dönemdeki TL tahsilatlar"
          parts={colByMethod.map(r => ({ label: `${r.label} (${r.count})`, value: r.value }))} />
      </div>

      {/* Tahmini ciro + bekleyen/pasif nedenleri */}
      <div className={`grid gap-3 lg:gap-4 ${hasWaiting ? 'xl:grid-cols-2' : ''}`}>
        {/* Bu ay tahmini ciro (dönem seçiminden bağımsız) */}
        <ForecastCard quotes={quotes} amountOf={qTry} />

        {hasWaiting && (
          <div className={`${CARD} p-4`}>
            <CardHead icon={CircleHelp} title="Bekleyen ve Pasif Teklifler · Neden?"
              subtitle={<>{stats.pending} bekleyen · {stats.passive} pasif · <b className="text-[#17365D]">{tl(stats.pendingAmt + stats.passiveAmt)}</b><span className="hidden sm:inline"> · "Müşteri düşünüyor" dışındakiler pasif sayılır</span></>} />
            <WaitingReasons rows={stats.waiting} total={stats.pending + stats.passive} totalAmt={stats.pendingAmt + stats.passiveAmt} amountOf={qTry} onOpen={onOpenQuote} />
            {stats.rivals.length > 0 && (
              <details className="group mt-3 pt-3 border-t border-[#E2EAF3]">
                <summary className="flex items-center gap-1.5 cursor-pointer list-none text-xs font-extrabold text-[#173F73] select-none">
                  <ChevronRight className="w-3.5 h-3.5 text-[#5E7491] transition-transform group-open:rotate-90" />Rakip notları ({stats.rivals.length})
                </summary>
                <ul className="mt-2 space-y-0.5 text-xs max-h-60 overflow-y-auto">
                  {stats.rivals.map(({ q, note }) => (
                    <li key={q.id}>
                      <button type="button" disabled={!onOpenQuote} onClick={() => onOpenQuote?.(q)}
                        className="w-full text-left flex justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-[#F1F6FC] disabled:hover:bg-transparent">
                        <span className="min-w-0 break-words leading-snug"><b className="text-[#0B2343]">{q.customerName}</b> <span className="text-[#5E7491]">{q.quoteNumber}</span></span>
                        <span className="text-[#17365D] text-right">{note || '—'}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </div>

      {/* Satış performansı: 4 kart, ilk 5 + tümünü gör */}
      <div className="grid gap-3 lg:gap-4 lg:grid-cols-2 2xl:grid-cols-4">
        <HBars icon={ShoppingCart} title="En Çok Satan Ürünler · Tutar" subtitle="Onaylanan tekliflerin kalemleri, KDV dahil TL" color={C_APPROVED} rows={productStats.products} teal />
        <HBars icon={Package} title="En Çok Satan Ürünler · Adet" subtitle="Onaylanan tekliflerin kalemleri, satılan miktar" color={C_QUOTE}
          rows={productStats.byQty} fmt={v => v.toLocaleString('tr-TR')} />
        <HBars icon={MapPin} title="Şehirlere Göre Satış" subtitle="Onaylanan tutara göre (verilen teklif, satış oranı)" color={C_APPROVED} rows={cityRows} teal />
        <HBars icon={Building2} title="En Çok Onay Alan Firmalar" subtitle="Onaylanan teklif tutarına göre" color={C_QUOTE} rows={topFirms} />
      </div>

      {/* Müşteri performansı */}
      <div className={`${CARD} overflow-hidden`}>
        <div className="p-4 pb-3 flex flex-wrap items-start gap-3">
          <div className="flex-1 min-w-[12rem]">
            <CardHead icon={Users} title="Müşteri Performansı"
              subtitle={<><span className="hidden lg:inline">Sütun başlığına tıklayarak sıralayın · </span>{custQ ? `${custShown.length} / ` : ''}{customerRows.length} firma{onOpenCustomer ? ' · firmaya dokununca cari kartı' : ''}</>} />
          </div>
          <label className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-[#5E7491] absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={custQ} onChange={e => setCustQ(e.target.value)} placeholder="Firma veya şehir ara…" aria-label="Firma ara"
              className="w-full h-9 pl-9 pr-3 rounded-xl border border-[#E2EAF3] bg-[#F8FBFE] text-sm text-[#17365D] placeholder:text-[#5E7491] focus:outline-none focus:border-[#006DBB] focus:bg-white" />
          </label>
          <MobileSortSelect always className="w-full lg:hidden" sort={custSort} onChange={setCustSort} options={[
            { key: 'approvedAmt', dir: 'desc', label: 'Onay tutarı: yüksek' },
            { key: 'totalAmt', dir: 'desc', label: 'Teklif tutarı: yüksek' },
            { key: 'rate', dir: 'desc', label: 'Satış oranı: yüksek' },
            { key: 'rate', dir: 'asc', label: 'Satış oranı: düşük' },
            { key: 'collected', dir: 'desc', label: 'Tahsilat: yüksek' },
            { key: 'total', dir: 'desc', label: 'En çok teklif' },
            { key: 'name', dir: 'asc', label: 'Firma: A → Z' },
          ]} />
        </div>
        <MobileList upTo="lg" empty={custQ ? 'Aramaya uyan firma yok.' : 'Bu dönemde teklif yok.'} rows={custPageRows.map(r => ({
          key: r.name, title: <>{firmBtn(r.name, 'font-bold text-[#0B2343] break-words')}<span className="block text-[11px] font-normal text-slate-500">{r.city || '-'}</span></>, aside: pct(r.approvedAmt, r.totalAmt),
          fields: [
            ['Teklif', `${r.total} · ${tl(r.totalAmt)}`], ['Onay', `${r.approved} · ${tl(r.approvedAmt)}`],
            ['Tahsilat', r.collected ? tl(r.collected) : '-'],
          ] as [string, React.ReactNode][],
        }))} />
        <WideOnly from="lg"><div className="overflow-x-auto hidden lg:block">
          <table className="w-full text-right text-[13px] xl:text-sm tabular-nums">
            <thead className={`${theadCls} text-[12px] font-bold`}>
              <tr>
                <SortHeader label="Firma" className="text-left" active={custSort.key === 'name'} dir={custSort.dir} onClick={() => sortCust('name', 'asc')} />
                <SortHeader label="Şehir" className="text-left hidden xl:table-cell" active={custSort.key === 'city'} dir={custSort.dir} onClick={() => sortCust('city', 'asc')} />
                {/* Adet ve tutar tek sütunda (tutar üstte, adet altında): tablo tablette sağa taşmasın */}
                <SortHeader label="Teklif Tutarı" align="right" active={custSort.key === 'totalAmt' || custSort.key === 'total'} dir={custSort.dir} onClick={() => sortCust('totalAmt', 'desc')} />
                <SortHeader label="Onay Tutarı" align="right" active={custSort.key === 'approvedAmt' || custSort.key === 'approved'} dir={custSort.dir} onClick={() => sortCust('approvedAmt', 'desc')} />
                <SortHeader label="Satış Oranı" align="right" active={custSort.key === 'rate'} dir={custSort.dir} onClick={() => sortCust('rate', 'desc')} />
                <SortHeader label="Tahsilat" align="right" active={custSort.key === 'collected'} dir={custSort.dir} onClick={() => sortCust('collected', 'desc')} />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {custPageRows.map(r => (
                <tr key={r.name} className="hover:bg-[#F5F9FE]">
                  <td className="py-2 px-3 text-left max-w-[22rem]">{firmBtn(r.name, 'font-semibold text-[#0B2343] break-words')}<div className="xl:hidden text-xs font-normal text-slate-500">{r.city || '-'}</div></td>
                  <td className="hidden xl:table-cell py-2 px-3 text-left text-[#17365D]">{r.city || '-'}</td>
                  <td className="py-2 px-3 whitespace-nowrap">{tl(r.totalAmt)}<div className="text-xs font-normal text-slate-500">{r.total} teklif</div></td>
                  <td className="py-2 px-3 whitespace-nowrap font-semibold text-[#008F79]">{tl(r.approvedAmt)}<div className="text-xs font-normal text-slate-500">{r.approved} onay</div></td>
                  <td className="py-2 px-3 font-bold text-[#0B2343]">{pct(r.approvedAmt, r.totalAmt)}</td>
                  <td className="py-2 px-3 whitespace-nowrap">{r.collected ? tl(r.collected) : '-'}</td>
                </tr>
              ))}
              {custShown.length === 0 && (
                <tr><td colSpan={6} className="py-8 text-center text-slate-500">{custQ ? 'Aramaya uyan firma yok.' : 'Bu dönemde teklif yok.'}</td></tr>
              )}
            </tbody>
          </table>
        </div></WideOnly>
        {custShown.length > 0 && (
          <Pager page={custPage} total={custShown.length} size={CUST_PAGE} onPage={setCustPage}
            label={`${custPage * CUST_PAGE + 1}–${Math.min(custShown.length, (custPage + 1) * CUST_PAGE)} / ${custShown.length} firma`} />
        )}
      </div>
      {detail && (
        <DetailModal
          section={sectionFor(detail)}
          period={periodLabel}
          busy={sending}
          onPrint={() => doPrint(detail)}
          onClose={() => setDetail(null)}
        />
      )}
      {report.modal}
    </div>
  );
};
