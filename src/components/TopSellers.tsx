import React, { useMemo, useState } from 'react';
import { Building2, ChevronDown, TrendingUp } from 'lucide-react';
import { Quote } from '../types';
import { trMoney, trNum } from '../lib/num';
import { quoteTry, ratesOf, useRates } from '../lib/rates';
import { dayOf, localDay } from '../lib/dates';
import { foldTr } from '../lib/materials';
import { listCard, SearchBox } from './ListUI';

type Period = '3m' | '12m' | 'year' | 'all';
type By = 'amount' | 'qty';

const PERIODS: [Period, string][] = [['3m', 'Son 3 ay'], ['12m', 'Son 12 ay'], ['year', 'Bu yıl'], ['all', 'Tümü']];
const tl = (v: number) => `${trMoney(v)} TL`;
const dmy = (s: string) => dayOf(s).split('-').reverse().join('.');

interface Firm { name: string; qty: number; amount: number; quotes: Quote[]; last: string }
interface Row { name: string; code?: string; unit: string; qty: number; amount: number; quoteCount: number; firms: Firm[]; last: string }

function since(p: Period): string {
  const d = new Date();
  if (p === 'all') return '';
  if (p === 'year') return `${d.getFullYear()}-01-01`;
  d.setMonth(d.getMonth() - (p === '3m' ? 3 : 12));
  return localDay(d);
}

/**
 * En çok satılan malzemeler: onaylanan tekliflerin kalemleri, aynı malzeme (kod, yoksa ad) + birim tek satırda.
 * Tutar = kalem toplamının TL karşılığı (KDV dahil, teklif toplamlarıyla aynı). Kalemsiz teklifler (Excel'den yalnız toplamı gelen) sayılamaz; adedi ve tutarı ayrıca yazılır. Satıra dokununca hangi firmalara ne kadar satıldığı açılır.
 * Cihazdaki tekliflerden hesaplanır; sunucuya ek istek yok.
 */
export const TopSellers: React.FC<{ quotes: Quote[]; onOpenQuote?: (q: Quote) => void }> = ({ quotes, onOpenQuote }) => {
  const rates = useRates(quotes);
  const [period, setPeriod] = useState<Period>('12m');
  const [by, setBy] = useState<By>('amount');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(30);

  const { rows, missing } = useMemo(() => {
    const from = since(period);
    const missing = { n: 0, amount: 0 };
    const m = new Map<string, Row & { firmMap: Map<string, Firm>; quoteIds: Set<string> }>();
    for (const quote of quotes) {
      if (quote.status !== 'onaylandi') continue;
      const day = dayOf(quote.createdAt);
      if (from && day < from) continue;
      const firmName = (quote.customerName || '').trim() || '—';
      const fk = foldTr(firmName);
      if (!(quote.items || []).some(it => (it.productName || '').trim())) { missing.n++; missing.amount += quoteTry(quote, rates); continue; }
      for (const it of quote.items || []) {
        const name = (it.productName || '').trim();
        if (!name) continue;
        const key = `${foldTr(it.code?.trim() || name)}|${it.unit || ''}`;
        const cur = it.currency || quote.currency || 'TRY';
        const net = (it.unitPrice || 0) * (1 - (it.discount || 0) / 100);
        const amount = (it.totalPrice || (it.quantity || 0) * net) * (cur === 'USD' ? ratesOf(quote, rates).USD : cur === 'EUR' ? ratesOf(quote, rates).EUR : 1);
        const qty = it.quantity || 0;
        let r = m.get(key);
        if (!r) { r = { name, code: it.code?.trim() || undefined, unit: it.unit, qty: 0, amount: 0, quoteCount: 0, firms: [], last: '', firmMap: new Map(), quoteIds: new Set() }; m.set(key, r); }
        r.qty += qty; r.amount += amount; r.quoteIds.add(quote.id);
        if (day > r.last) r.last = day;
        let f = r.firmMap.get(fk);
        if (!f) { f = { name: firmName, qty: 0, amount: 0, quotes: [], last: '' }; r.firmMap.set(fk, f); }
        f.qty += qty; f.amount += amount;
        if (!f.quotes.includes(quote)) f.quotes.push(quote);
        if (day > f.last) f.last = day;
      }
    }
    const rows = [...m.entries()].map(([key, r]) => ({
      key, name: r.name, code: r.code, unit: r.unit, qty: r.qty, amount: r.amount, last: r.last,
      quoteCount: r.quoteIds.size, firms: [...r.firmMap.values()],
    }));
    return { rows, missing };
  }, [quotes, rates, period]);

  const nq = foldTr(q.trim());
  const shown = useMemo(() => {
    const cmp = (a: { amount: number; qty: number }, b: { amount: number; qty: number }) =>
      (by === 'amount' ? b.amount - a.amount : b.qty - a.qty) || b.amount - a.amount;
    return rows
      .filter(r => !nq || foldTr(`${r.name} ${r.code || ''} ${r.firms.map(f => f.name).join(' ')}`).includes(nq))
      .sort(cmp)
      .map(r => ({ ...r, firms: [...r.firms].sort(cmp) }));
  }, [rows, by, nq]);

  const max = shown.length ? (by === 'amount' ? shown[0].amount : shown[0].qty) || 1 : 1;
  const total = shown.reduce((t, r) => t + r.amount, 0);
  const chip = (on: boolean) => `px-3 py-1.5 rounded-full border text-xs font-bold whitespace-nowrap ${on ? 'bg-[#006DBB] border-[#006DBB] text-white' : 'bg-white border-[#E2EAF3] text-[#5E7491] hover:text-[#17365D]'}`;

  return (
    <div className="space-y-3 lg:space-y-4">
      <div className={`${listCard} !rounded-2xl !border-[#E2EAF3]`}>
        <div className="p-2.5 sm:p-4 space-y-2.5">
          <SearchBox value={q} onChange={v => { setQ(v); setLimit(30); }} placeholder="Malzeme, kod ya da firma ara" className="[&_input]:h-9 [&_input]:!text-sm [&_input]:!border-[#E2EAF3]" />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex gap-1 overflow-x-auto">
              {PERIODS.map(([k, label]) => <button key={k} onClick={() => { setPeriod(k); setLimit(30); setOpen(null); }} className={chip(period === k)}>{label}</button>)}
            </div>
            <div className="inline-flex p-0.5 rounded-xl bg-[#F1F6FC] border border-[#E2EAF3]">
              {([['amount', 'Tutara göre'], ['qty', 'Adede göre']] as const).map(([k, label]) => (
                <button key={k} onClick={() => setBy(k)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold ${by === k ? 'bg-white text-[#006DBB] shadow-sm' : 'text-[#5E7491] hover:text-[#17365D]'}`}>{label}</button>
              ))}
            </div>
          </div>
          <div className="text-xs text-[#5E7491] space-y-1">
            <div>Onaylanan tekliflerin kalemlerinden · {shown.length} malzeme · toplam <b className="text-[#17365D] tabular-nums">{tl(total)}</b> <span className="text-slate-500">(KDV dahil, döviz TL'ye çevrili)</span></div>
            {missing.n > 0 && !nq && (
              <div className="rounded-lg bg-[#F1F6FC] border border-[#E2EAF3] px-2.5 py-1.5 text-[#204D84]">
                Kalemi olmayan <b>{trNum(missing.n)} onaylı teklif</b> (<b className="tabular-nums">{tl(missing.amount)}</b>) bu listede yok: Excel'den yalnız toplam tutarıyla aktarıldıkları için hangi malzeme olduğu bilinmiyor.
                {' '}Dönemin tüm satışı: <b className="tabular-nums">{tl(rows.reduce((t, r) => t + r.amount, 0) + missing.amount)}</b>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className={`${listCard} !rounded-2xl !border-[#E2EAF3] overflow-hidden divide-y divide-[#EEF3F9]`}>
        {shown.length === 0 && (
          <div className="py-10 flex flex-col items-center gap-2 text-center">
            <span className="w-12 h-12 rounded-2xl bg-[#F1F6FC] text-[#006DBB] flex items-center justify-center"><TrendingUp className="w-6 h-6" /></span>
            <div className="text-sm font-bold text-[#17365D]">Bu dönemde satılan malzeme yok</div>
            <div className="text-xs text-[#5E7491]">Dönemi genişletin ya da aramayı temizleyin. Kalemsiz (yalnız toplam tutarlı) teklifler burada sayılmaz.</div>
          </div>
        )}
        {shown.slice(0, limit).map((r, i) => {
          const val = by === 'amount' ? r.amount : r.qty;
          const isOpen = open === r.key;
          const fMax = r.firms.length ? (by === 'amount' ? r.firms[0].amount : r.firms[0].qty) || 1 : 1;
          return (
            <div key={r.key}>
              <button type="button" onClick={() => setOpen(isOpen ? null : r.key)} className={`w-full text-left flex items-start gap-3 px-3 sm:px-4 py-3 hover:bg-[#F7FAFD] ${isOpen ? 'bg-[#F7FAFD]' : ''}`}>
                <span className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-xs font-black tabular-nums ${i < 3 ? 'bg-[#006DBB] text-white' : 'bg-[#F1F6FC] text-[#5E7491]'}`}>{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-[#17365D] leading-snug break-words">{r.name}</div>
                  <div className="sm:hidden mt-0.5 text-sm tabular-nums"><b className="text-[#17365D]">{by === 'amount' ? tl(r.amount) : `${trNum(r.qty)} ${r.unit.toLocaleLowerCase('tr')}`}</b> <span className="text-[11px] text-[#5E7491]">· {by === 'amount' ? `${trNum(r.qty)} ${r.unit.toLocaleLowerCase('tr')}` : tl(r.amount)}</span></div>
                  <div className="text-[11px] text-[#5E7491] leading-snug">
                    {r.code ? <span className="tabular-nums">{r.code} · </span> : ''}<b className="text-[#173F73]">{r.firms.length} firma</b> · {r.quoteCount} teklif · son {dmy(r.last)}
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-[#EEF3F9] overflow-hidden">
                    <div className="h-full rounded-full bg-[#006DBB]" style={{ width: `${Math.max(3, (val / max) * 100)}%` }} />
                  </div>
                </div>
                <div className="hidden sm:block text-right shrink-0">
                  <div className={`text-sm tabular-nums whitespace-nowrap ${by === 'amount' ? 'font-black text-[#17365D]' : 'font-bold text-[#5E7491]'}`}>{tl(r.amount)}</div>
                  <div className={`tabular-nums whitespace-nowrap ${by === 'qty' ? 'text-sm font-black text-[#17365D]' : 'text-[11px] text-[#5E7491]'}`}>{trNum(r.qty)} {r.unit.toLocaleLowerCase('tr')}</div>
                </div>
                <ChevronDown className={`w-4 h-4 mt-1.5 shrink-0 text-[#5E7491] transition-transform ${isOpen ? 'rotate-180' : ''}`} />
              </button>
              {isOpen && (
                <div className="bg-[#F7FAFD] px-3 sm:px-4 pb-3">
                  <div className="text-[11px] font-black uppercase tracking-wide text-[#204D84] mb-1.5 pl-10">Satıldığı firmalar</div>
                  <div className="sm:ml-10 rounded-xl bg-white border border-[#E2EAF3] divide-y divide-[#EEF3F9] overflow-hidden">
                    {r.firms.map(f => {
                      const fv = by === 'amount' ? f.amount : f.qty;
                      const latest = [...f.quotes].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))[0];
                      return (
                        <button key={f.name} type="button" disabled={!onOpenQuote} onClick={() => latest && onOpenQuote?.(latest)}
                          title={onOpenQuote ? 'Son teklifi aç' : undefined}
                          className="w-full text-left flex items-center gap-2.5 px-3 py-2 hover:bg-[#F1F6FC] disabled:hover:bg-transparent">
                          <Building2 className="w-4 h-4 text-[#006DBB] shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-bold text-[#17365D] truncate">{f.name}</div>
                            <div className="text-[11px] text-[#5E7491]">{f.quotes.length} teklif · son {dmy(f.last)} · pay %{Math.round((r.amount ? f.amount / r.amount : 0) * 100)}</div>
                            <div className="mt-1 h-1 rounded-full bg-[#EEF3F9] overflow-hidden">
                              <div className="h-full rounded-full bg-[#5FB7E8]" style={{ width: `${Math.max(3, (fv / fMax) * 100)}%` }} />
                            </div>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <div className={`text-[13px] whitespace-nowrap ${by === 'amount' ? 'font-black text-[#17365D]' : 'font-semibold text-[#5E7491]'}`}>{tl(f.amount)}</div>
                            <div className={`whitespace-nowrap ${by === 'qty' ? 'text-[13px] font-black text-[#17365D]' : 'text-[11px] text-[#5E7491]'}`}>{trNum(f.qty)} {r.unit.toLocaleLowerCase('tr')}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {shown.length > limit && (
          <button onClick={() => setLimit(l => l + 30)} className="w-full py-3 text-sm font-bold text-[#006DBB] hover:bg-[#F7FAFD]">Daha fazla göster ({shown.length - limit})</button>
        )}
      </div>
    </div>
  );
};
