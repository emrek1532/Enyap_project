/** Teklif kalem ve toplam hesabı: resmi teklif (PDF) ile teklif penceresi aynı rakamı göstersin diye tek yerde */
import type { Quote, QuoteItem } from '../types';

export type Cur = 'USD' | 'EUR' | 'TL';
export interface Totals { gross: number; discount: number; net: number; vat: number; grand: number }
export interface LineAmounts { qty: number; price: number; disc: number; netUnit: number; gross: number; discAmount: number; net: number; cur: Cur }

export const VAT_RATE = 0.2;

/** Kuruşa yuvarlama (0,795 → 0,80; kayan nokta hatası olmadan) */
export const round2 = (v: number) => Math.round(parseFloat((v * 100).toPrecision(12))) / 100;

export const curOf = (c?: Quote['currency']): Cur => (c === 'USD' ? 'USD' : c === 'EUR' ? 'EUR' : 'TL');

/** Kalemin KDV hariç tutarları (iskonto ve net ayrı ayrı kuruşa yuvarlanır) */
export const lineAmounts = (it: QuoteItem, q: Quote): LineAmounts => {
  const price = Number(it.unitPrice) || 0;
  const disc = Number(it.discount) || 0;
  const qty = Number(it.quantity) || 0;
  return {
    qty, price, disc,
    netUnit: price * (1 - disc / 100),
    gross: round2(qty * price),
    discAmount: round2(qty * price * disc / 100),
    net: round2(qty * price - qty * price * disc / 100),
    cur: curOf(it.currency || q.currency),
  };
};

const emptyTotals = (): Totals => ({ gross: 0, discount: 0, net: 0, vat: 0, grand: 0 });

/** Kalemlerden döviz cinsine göre ara toplam / iskonto / KDV / genel toplam */
export const sumLines = (lines: Pick<LineAmounts, 'cur' | 'gross' | 'discAmount' | 'net'>[]): Record<Cur, Totals> => {
  const t: Record<Cur, Totals> = { USD: emptyTotals(), EUR: emptyTotals(), TL: emptyTotals() };
  // Resmi teklifteki gibi: iskonto ve net tutar her kalemde ayrı kuruşa yuvarlanıp toplanır
  lines.forEach(l => {
    t[l.cur].gross += l.gross;
    t[l.cur].discount += l.discAmount;
    t[l.cur].net += l.net;
  });
  (Object.keys(t) as Cur[]).forEach(c => {
    t[c].gross = round2(t[c].gross);
    t[c].discount = round2(t[c].discount);
    t[c].net = round2(t[c].net);
    t[c].vat = round2(t[c].net * VAT_RATE);
    t[c].grand = round2(t[c].net + t[c].vat);
  });
  return t;
};
