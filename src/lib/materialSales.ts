/** Malzemenin satış geçmişi: cihazdaki teklif kalemlerinden (ek sorgu yok). Kod, kalemde kod yoksa ad eşleşir. */
import { Quote } from '../types';
import { dayOf } from './dates';

const C = (s?: string) => (s || '').trim().toUpperCase();
const N = (s?: string) => (s || '').trim().toLocaleLowerCase('tr');
export type SaleRow = { q: Quote; it: NonNullable<Quote['items']>[number]; cur: string; net: number };

export function saleRows(quotes: Quote[], ref: { code?: string | null; names: (string | undefined)[] }): SaleRow[] {
  const code = C(ref.code || ''), names = new Set(ref.names.map(N).filter(Boolean));
  return quotes.flatMap(q => (q.items || [])
    .filter(it => (code && C(it.code) === code) || ((!it.code || !code) && names.has(N(it.productName))))
    .map(it => ({ q, it, cur: it.currency || q.currency || 'TRY', net: (it.unitPrice || 0) * (1 - (it.discount || 0) / 100) })))
    .sort((a, b) => (b.q.createdAt || '').localeCompare(a.q.createdAt || ''));
}

export interface SoldInfo { qty: number; last: string; firm: string }
/** Bütün malzemelerin satılan adedi ve son satışı (liste sütunları) */
export function soldIndex(quotes: Quote[]) {
  const m = new Map<string, SoldInfo>();
  for (const q of quotes) {
    if (q.status !== 'onaylandi') continue;
    const day = dayOf(q.createdAt);
    for (const it of q.items || []) {
      const k = it.code ? `c:${C(it.code)}` : `n:${N(it.productName)}`;
      const r = m.get(k) || { qty: 0, last: '', firm: '' };
      r.qty += it.quantity || 0;
      if (day >= r.last) { r.last = day; r.firm = q.customerName; }
      m.set(k, r);
    }
  }
  return (code: string, name: string): SoldInfo | null => {
    const a = m.get(`c:${C(code)}`), b = m.get(`n:${N(name)}`);
    if (!a || !b) return a || b || null;
    const l = a.last >= b.last ? a : b;
    return { qty: a.qty + b.qty, last: l.last, firm: l.firm };
  };
}
