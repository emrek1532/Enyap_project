/** Malzemenin satış geçmişi: cihazdaki teklif kalemlerinden (ek sorgu yok). Kod, kalemde kod yoksa ad eşleşir. */
import { Quote } from '../types';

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
