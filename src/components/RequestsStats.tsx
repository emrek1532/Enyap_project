/**
 * Talepler özeti: dönem (Bugün / Dün / Bu hafta / Bu ay) seçilir; gelen, teklifi yüklenen, onaylanan,
 * siparişe alınan, iptal ve bekleyen talepler sayılır; kişi başına tablo. Ek sorgu yok: bellekteki
 * talepler + teklifler (+ satın alma siparişleri) kullanılır.
 */
import React from 'react';
import { CheckCircle2, ClipboardCheck, Clock3, FileUp, Inbox, PackageCheck, RotateCcw, ShieldCheck, XCircle } from 'lucide-react';
import type { Quote } from '../types';
import { isHeld, type QuoteRequest } from '../lib/requests';
import { ChipRow } from './ListUI';
import { quoteNo } from '../lib/quoteRules';
import { workDur, workMs } from '../lib/workTime';

export type Period = 'today' | 'yesterday' | 'week' | 'month';
export const PERIODS: { key: Period; label: string }[] = [
  { key: 'today', label: 'Bugün' }, { key: 'yesterday', label: 'Dün' }, { key: 'week', label: 'Bu hafta' }, { key: 'month', label: 'Bu ay' },
];
export const periodRange = (p: Period): [number, number] => {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const today = d.getTime();
  if (p === 'today') return [today, Infinity];
  if (p === 'yesterday') return [today - 86400000, today];
  if (p === 'week') return [today - ((d.getDay() + 6) % 7) * 86400000, Infinity];
  return [new Date(d.getFullYear(), d.getMonth(), 1).getTime(), Infinity];
};

export type Metric = 'in' | 'done' | 'approved' | 'ordered' | 'cancel' | 'open' | 'checking' | 'revise';
export const METRIC_LABEL: Record<Metric, string> = {
  in: 'Gelen talepler', done: 'Teklifi yüklenenler', approved: 'Müşterinin onayladıkları', ordered: 'Siparişe alınanlar', cancel: 'İptal edilenler', open: 'Bekleyen talepler', checking: 'Kontrol bekleyen teklifler', revise: 'Revize bekleyen teklifler',
};

/** Talebin aşama zamanları (ms; olmamışsa undefined) */
export interface ReqFlow { created: number; done?: number; /** Hazırlama süresi (ms): talepten teklifin hazırlanmasına; yalnız mesai saatleri, kontrol beklemesi sayılmaz */ prep?: number; approved?: number; ordered?: number; cancelled?: number; quote?: Quote; poCount: number }

export const buildFlow = (r: QuoteRequest, quotes: Map<string, Quote>, po: Map<string, number[]>): ReqFlow => {
  const created = Date.parse(r.createdAt);
  const quote = r.quoteId ? quotes.get(r.quoteId) : undefined;
  const t = (s?: string | null) => (s ? Math.max(created, Date.parse(s)) : undefined);
  // Teklifi yüklendikten sonra iptal olan talep de "yüklendi" sayılır (teklif iptali talebi de iptal eder)
  const done = r.status === 'yuklendi' || (r.status === 'iptal' && quote && r.checkState !== 'bekliyor' && r.checkState !== 'revize') ? t(r.loadedAt) ?? t(quote?.createdAt) ?? t(r.updatedAt) : undefined;
  const prep = done === undefined ? undefined : workMs(created, Math.min(done, t(quote?.createdAt) ?? done));
  const approved = quote?.status === 'onaylandi' || quote?.approvedAt ? t(quote?.approvedAt) ?? t(quote?.updatedAt) : undefined;
  const poTimes = (r.quoteId && po.get(r.quoteId)) || [];
  const ordered = t(quote?.processedAt) ?? (poTimes.length ? Math.max(created, Math.min(...poTimes)) : undefined);
  const cancelled = r.status === 'iptal' ? t(r.cancelledAt || r.updatedAt) : undefined;
  return { created, done, prep, approved, ordered, cancelled, quote, poCount: poTimes.length };
};

export const isOpenReq = (r: QuoteRequest) => r.status === 'yeni' || r.status === 'hazirlaniyor';
const inR = (t: number | undefined, [a, b]: [number, number]) => t !== undefined && t >= a && t < b;
/** Talep bu dönemde bu ölçüye giriyor mu (bekleyen: dönemden bağımsız, şu an açık) */
/** Şu anki duruma göre (dönemden bağımsız) sayılan ölçüler */
export const NOW_METRICS: Metric[] = ['open', 'checking', 'revise'];
export const hitMetric = (m: Metric, r: QuoteRequest, f: ReqFlow, range: [number, number]) =>
  m === 'open' ? isOpenReq(r) : m === 'checking' ? isHeld(r) && r.checkState === 'bekliyor' : m === 'revise' ? isHeld(r) && r.checkState === 'revize' : inR(m === 'in' ? f.created : m === 'done' ? f.done : m === 'approved' ? f.approved : m === 'ordered' ? f.ordered : f.cancelled, range);
export const metricTime = (m: Metric, f: ReqFlow) =>
  (m === 'done' ? f.done : m === 'approved' ? f.approved : m === 'ordered' ? f.ordered : m === 'cancel' ? f.cancelled : f.created) ?? f.created;

/** 95 dk → "1 sa 35 dk", 3 gün → "3 gün" */
export const dur = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m} dk`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} sa ${m % 60} dk` : `${h} sa`;
  const d = Math.floor(h / 24);
  return h % 24 && d < 3 ? `${d} gün ${h % 24} sa` : `${d} gün`;
};
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

const CARDS: { m: Metric; icon: React.ElementType; cls: string }[] = [
  { m: 'in', icon: Inbox, cls: 'text-sky-700 bg-sky-50' },
  { m: 'done', icon: FileUp, cls: 'text-emerald-700 bg-emerald-50' },
  { m: 'approved', icon: CheckCircle2, cls: 'text-indigo-700 bg-indigo-50' },
  { m: 'ordered', icon: PackageCheck, cls: 'text-violet-700 bg-violet-50' },
  { m: 'open', icon: Clock3, cls: 'text-amber-700 bg-amber-50' },
  { m: 'checking', icon: ShieldCheck, cls: 'text-indigo-700 bg-indigo-50' },
  { m: 'revise', icon: RotateCcw, cls: 'text-rose-700 bg-rose-50' },
  { m: 'cancel', icon: XCircle, cls: 'text-slate-600 bg-slate-100' },
];
const SHORT: Record<Metric, string> = { in: 'Gelen', done: 'Teklifi yüklenen', approved: 'Müşteri onayladı', ordered: 'Siparişe alınan', open: 'Bekleyen', checking: 'Kontrol bekleyen', revise: 'Revize bekleyen', cancel: 'İptal' };

export const RequestsStats: React.FC<{
  rows: { r: QuoteRequest; f: ReqFlow }[];
  period: Period; onPeriod: (p: Period) => void;
  metric: Metric | null; onMetric: (m: Metric | null) => void;
  person: string | null; onPerson: (id: string | null) => void;
  names: Map<string, string>;
  /** Talepler / siparişler indi mi */
  ready?: boolean; poReady?: boolean;
}> = ({ rows, ready = true, poReady = true, period, onPeriod, metric, onMetric, person, onPerson, names }) => {
  const range = periodRange(period);
  const scoped = person ? rows.filter(x => (x.r.assignedTo || '') === person) : rows;
  const count = (m: Metric, list = scoped) => list.filter(x => hitMetric(m, x.r, x.f, range)).length;
  const doneRows = scoped.filter(x => hitMetric('done', x.r, x.f, range));
  const prep = avg(doneRows.map(x => x.f.prep!));
  const came = count('in');
  const cameDone = scoped.filter(x => inR(x.f.created, range) && x.f.done).length;
  const oldOpen = scoped.filter(x => isOpenReq(x.r) && Date.now() - x.f.created > 86400000).length;

  // Kişi başına (atanan kişi)
  const people = [...new Set(rows.map(x => x.r.assignedTo || ''))].map(id => {
    const list = rows.filter(x => (x.r.assignedTo || '') === id);
    const d = list.filter(x => hitMetric('done', x.r, x.f, range));
    return {
      id, name: id ? names.get(id) || '—' : 'Atanmadı',
      in: count('in', list), done: d.length, approved: count('approved', list), ordered: count('ordered', list), open: count('open', list),
      prep: avg(d.map(x => x.f.prep!)),
    };
  }).filter(p => p.in + p.done + p.approved + p.ordered + p.open > 0).sort((a, b) => b.in + b.open - (a.in + a.open) || a.name.localeCompare(b.name, 'tr'));

  return (
    <div className="space-y-3">
      <ChipRow<Period> items={PERIODS} value={period} onChange={onPeriod} />
      <div className="grid grid-cols-3 sm:grid-cols-4 xl:grid-cols-8 gap-1.5 sm:gap-2">
        {CARDS.map(({ m, icon: Icon, cls }) => {
          const on = metric === m;
          return (
            <button key={m} type="button" onClick={() => onMetric(on ? null : m)} aria-pressed={on}
              className={`text-left rounded-2xl border px-2.5 sm:px-3 py-2 sm:py-2.5 min-w-0 ${on ? 'border-[#006DBB] ring-2 ring-[#006DBB]/20 bg-[#F4FAFE]' : 'border-slate-200 bg-white hover:border-[#006DBB]/40'}`}>
              <span className="flex items-center gap-2">
                <span className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg sm:rounded-xl flex items-center justify-center shrink-0 ${cls}`}><Icon className="w-4 h-4" /></span>
                <span className="text-xl sm:text-2xl font-black text-slate-900 tabular-nums leading-none">{ready && (m !== 'ordered' || poReady) ? count(m) : '…'}</span>
              </span>
              <span className="block text-[11px] font-bold text-slate-600 mt-1.5 leading-tight">{SHORT[m]}</span>
              <span className="block text-[10px] text-slate-500 leading-tight">
                {m === 'done' ? (doneRows.length ? `ort. ${workDur(prep)}` : '—')
                  : m === 'in' ? (came ? `%${Math.round((cameDone / came) * 100)} teklife döndü` : '—')
                  : m === 'open' ? (oldOpen ? `${oldOpen} tanesi 1 günden eski` : 'şu an açık')
                  : m === 'checking' ? 'içeride kontrol edilecek'
                  : m === 'revise' ? 'düzeltilecek'
                  : PERIODS.find(p => p.key === period)!.label.toLocaleLowerCase('tr')}
              </span>
            </button>
          );
        })}
      </div>

      {people.length > 0 && (
        <div className="rounded-2xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#f2f6fc] text-[#173F73]">
              <tr className="[&_th]:px-2 sm:[&_th]:px-2.5 [&_th]:py-2 [&_th]:font-bold [&_th]:text-right [&_th:first-child]:text-left">
                <th><span className="inline-flex items-center gap-1"><ClipboardCheck className="w-3.5 h-3.5" /> Kişi</span></th>
                <th>Gelen</th><th>Teklif</th><th>Onay</th><th>Sipariş</th><th>Açık</th><th className="whitespace-nowrap">Ort. süre</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {people.map(p => {
                const on = person === p.id;
                return (
                  <tr key={p.id || '-'} onClick={() => onPerson(on ? null : p.id)}
                    className={`cursor-pointer [&_td]:px-2 sm:[&_td]:px-2.5 [&_td]:py-2 [&_td]:text-right [&_td]:tabular-nums ${on ? 'bg-[#EAF5FC]' : 'hover:bg-brand-50/40'}`}>
                    <td className="!text-left font-bold text-slate-800 whitespace-nowrap">{p.name}</td>
                    <td>{p.in || '·'}</td>
                    <td className="text-emerald-700 font-bold">{p.done || '·'}</td>
                    <td className="text-indigo-700">{p.approved || '·'}</td>
                    <td className="text-violet-700">{p.ordered || '·'}</td>
                    <td className={p.open ? 'text-amber-700 font-bold' : ''}>{p.open || '·'}</td>
                    <td className="whitespace-nowrap text-slate-600">{p.done ? workDur(p.prep) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

/** Satırdaki aşama çubuğu: Talep → Teklif → Onay → Sipariş */
export const FlowBar: React.FC<{ r: QuoteRequest; f: ReqFlow }> = ({ r, f }) => {
  const steps: { label: string; on: boolean; cls: string }[] = [
    { label: 'Talep', on: true, cls: 'bg-sky-500' },
    { label: f.done ? `Teklif · ${workDur(f.prep!)}` : r.checkState === 'bekliyor' ? 'Kontrolde' : r.checkState === 'revize' ? 'Revize' : r.status === 'hazirlaniyor' ? 'Hazırlanıyor' : 'Teklif', on: !!f.done, cls: 'bg-emerald-500' },
    { label: 'Onay', on: !!f.approved, cls: 'bg-indigo-500' },
    { label: 'Sipariş', on: !!f.ordered, cls: 'bg-violet-500' },
  ];
  if (r.status === 'iptal') return null;
  return (
    <span className="mt-1.5 grid grid-cols-[1fr_1.4fr_1fr_1fr] sm:grid-cols-4 gap-1 max-w-md">
      {steps.map((s, i) => (
        <span key={i} className="min-w-0">
          <span className={`block h-1.5 rounded-full ${s.on ? s.cls : i === 1 && r.status === 'hazirlaniyor' ? (r.checkState === 'bekliyor' ? 'bg-indigo-300' : r.checkState === 'revize' ? 'bg-rose-300' : 'bg-amber-300') : 'bg-slate-200'}`} />
          <span className={`block text-[10px] mt-0.5 truncate ${s.on ? 'text-slate-700 font-bold' : 'text-slate-400'}`}>{s.label}</span>
        </span>
      ))}
    </span>
  );
};

const fmt = (t: number) => new Date(t).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Detaydaki süreç: her aşamanın zamanı ve kimin yaptığı */
export const FlowTimeline: React.FC<{ r: QuoteRequest; f: ReqFlow; names: Map<string, string> }> = ({ r, f, names }) => {
  const q = f.quote;
  const who = (id?: string | null) => (id ? names.get(id) : undefined);
  const items: { label: string; t?: number; sub?: string; dot: string }[] = [
    { label: 'Talep girildi', t: f.created, sub: who(r.createdBy), dot: 'bg-sky-500' },
    { label: 'Teklif yüklendi', t: f.done, sub: [q?.quoteNumber && q.quoteNumber !== '-' ? `No ${quoteNo(q)}` : '', f.done ? `${workDur(f.prep!)} içinde hazırlandı` : '', who(r.assignedTo)].filter(Boolean).join(' · '), dot: 'bg-emerald-500' },
    { label: 'Müşteri onayladı', t: f.approved, sub: f.approved && f.done ? `tekliften ${dur(f.approved - f.done)} sonra${who(q?.approvedBy) ? ` · ${who(q?.approvedBy)}` : ''}` : undefined, dot: 'bg-indigo-500' },
    { label: 'Siparişe alındı', t: f.ordered, sub: [who(q?.processedBy), f.poCount ? `${f.poCount} satın alma siparişi` : ''].filter(Boolean).join(' · ') || undefined, dot: 'bg-violet-500' },
  ];
  // İptalde yalnız gerçekten olan aşamalar + iptal
  if (r.status === 'iptal') items.splice(1, 3, ...items.slice(1).filter(i => i.t), { label: 'İptal edildi', t: f.cancelled, dot: 'bg-slate-400' });
  return (
    <div className="rounded-2xl border border-slate-200 px-3 py-2.5">
      <div className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">Süreç</div>
      <ol className="space-y-2">
        {items.map((it, i) => (
          <li key={i} className="flex items-start gap-2.5">
            <span className={`mt-1 w-2.5 h-2.5 rounded-full shrink-0 ${it.t ? it.dot : 'bg-slate-200'}`} />
            <span className="flex-1 min-w-0">
              <span className={`flex justify-between gap-2 text-sm ${it.t ? 'font-bold text-slate-800' : 'text-slate-400'}`}>
                <span>{it.label}</span>
                <span className="tabular-nums text-xs font-medium text-slate-500 shrink-0">{it.t ? fmt(it.t) : 'bekliyor'}</span>
              </span>
              {it.t && it.sub && <span className="block text-[11px] text-slate-500">{it.sub}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
};
