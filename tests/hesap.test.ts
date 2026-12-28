// Para, KDV, teklif ve termin kuralları: yanlışlıkla bozulursa yayına çıkmadan yakalansın
import { describe, expect, it } from 'vitest';
import { trMoney } from '../src/lib/num';
import { lineAmounts, round2, sumLines } from '../src/lib/quoteTotals';
import { isPassive, isPendingQuote, nextQuoteNumber, nextRev, quoteNo, revBase, revOf, supersededMap } from '../src/lib/quoteRules';
import { quoteTry } from '../src/lib/rates';
import { buildSalesReport, winRate } from '../src/lib/salesReport';
import { dayOf } from '../src/lib/dates';
import { workDur, workMs } from '../src/lib/workTime';
import { fileFirm } from '../src/lib/fileFirm';
import { plainName } from '../src/lib/shareName';
import type { Quote, QuoteItem } from '../src/types';

const item = (p: Partial<QuoteItem>) => ({ id: 'a', productName: 'Vana', quantity: 1, unit: 'Adet', unitPrice: 0, discount: 0, vatRate: 20, totalPrice: 0, ...p }) as QuoteItem;
const quote = (p: Partial<Quote>) => ({ id: 'q', quoteNumber: '70000', status: 'gonderildi', items: [], totalAmount: 0, currency: 'TRY', createdAt: '2026-01-01T10:00:00Z', ...p }) as Quote;

describe('para ve KDV', () => {
  it('para iki hane ve Türkçe yazılır', () => { expect(trMoney(439345.15)).toBe('439.345,15'); expect(trMoney(0)).toBe('0,00'); });
  it('kuruş yuvarlaması kayan nokta hatası yapmaz', () => { expect(round2(0.795)).toBe(0.8); expect(round2(1.005)).toBe(1.01); });
  it('iskonto, net, KDV ve genel toplam', () => {
    const l = lineAmounts(item({ quantity: 500, unitPrice: 23, discount: 28 }), quote({}));
    expect([l.gross, l.discAmount, l.net]).toEqual([11500, 3220, 8280]);
    expect(sumLines([l]).TL).toEqual({ gross: 11500, discount: 3220, net: 8280, vat: 1656, grand: 9936 });
  });
  it('dövizler birbirine karışmaz', () => {
    const q = quote({});
    const t = sumLines([item({ unitPrice: 100, currency: 'USD' }), item({ unitPrice: 50 })].map(i => lineAmounts(i, q)));
    expect([t.USD.grand, t.TL.grand, t.EUR.grand]).toEqual([120, 60, 0]);
  });
});

describe('döviz kuru', () => {
  const now = { USD: 50, EUR: 55 };
  it('onaylanan teklif onay gününün kuruyla kalır', () => {
    expect(quoteTry(quote({ status: 'onaylandi', amountUsd: 100, amountEur: 10, amountTry: 5, fxUsd: 40, fxEur: 45 }), now)).toBe(4455);
  });
  it('verilen teklif kendi gününün kuruyla kalır', () => {
    expect(quoteTry(quote({ currency: 'USD', totalAmount: 100, fxUsd: 42, fxEur: 47 }), now)).toBe(4200);
  });
  it('kuru henüz yazılmamış teklif güncel kurla çevrilir', () => {
    expect(quoteTry(quote({ currency: 'USD', totalAmount: 100, fxUsd: null, fxEur: null }), now)).toBe(5000);
  });
});

describe('rapor', () => {
  it('satış oranı teklif sayısına değil tutara göredir', () => {
    const quotes = [quote({ id: '1', status: 'onaylandi', totalAmount: 100 }), quote({ id: '2', quoteNumber: '70001', status: 'onaylandi', totalAmount: 200 }), quote({ id: '3', quoteNumber: '70002', totalAmount: 700 })];
    const r = buildSalesReport({ quotes: quotes.map(q => ({ ...q, customerName: 'Deneme Mekanik' })), collections: [], expenses: [], rates: { USD: 1, EUR: 1 }, period: { kind: 'year', year: 2026 } as any, today: '2026-12-28' });
    expect(r.winAmt).toBe(0.3); expect(winRate(r.months[0])).toBe(0.3); expect(r.summary[0]).toContain('%30');
  });
});

describe('teklif kuralları', () => {
  it('revize numarası', () => {
    expect([revBase('69349-R2'), revOf('69349-R2'), revOf('69349')]).toEqual(['69349', 2, 0]);
    expect(quoteNo({ quoteNumber: '69349', rev: 1 })).toBe('69349-R1');
  });
  it('yalnız kalem ya da tutar değişirse revize artar', () => {
    const a = quote({ items: [item({ unitPrice: 10 })], totalAmount: 12, rev: 1 });
    expect(nextRev(a, a)).toBe(1);
    expect(nextRev(a, { ...a, totalAmount: 13 })).toBe(2);
    expect(nextRev(undefined, a)).toBe(0);
  });
  it('pasif teklif bekleyen sayılmaz, "Müşteri düşünüyor" sayılır', () => {
    expect(isPassive({ status: 'gonderildi', lostReason: 'Rakip daha ucuz · ABC' })).toBe(true);
    expect(isPendingQuote({ status: 'gonderildi', lostReason: 'Müşteri düşünüyor' })).toBe(true);
    expect(isPendingQuote({ status: 'onaylandi' })).toBe(false);
  });
  it('eski sürüm geride kalır, revizesiz aynı numara kalmaz', () => {
    const old = quote({ id: '1', quoteNumber: '63470' }), rev = quote({ id: '2', quoteNumber: '63470-R1' });
    expect([...supersededMap([old, rev]).keys()]).toEqual(['1']);
    expect(supersededMap([old, quote({ id: '3', quoteNumber: '63470' })]).size).toBe(0);
  });
  it('otomatik numara', () => expect(nextQuoteNumber([{ quoteNumber: 'EK-2026-0007' }], new Date(2026, 5, 1))).toBe('EK-2026-0008'));
});

describe('rapor', () => {
  const q = (id: string, status: Quote['status'], createdAt: string, amountTry: number) => quote({ id, status, createdAt, amountTry, customerName: 'Deneme Isı' });
  const run = (period: Parameters<typeof buildSalesReport>[0]['period']) => buildSalesReport({ collections: [], expenses: [], rates: { USD: 40, EUR: 45 }, today: '2026-12-28', period,
    quotes: [q('a', 'onaylandi', '2025-09-03T06:00:00Z', 50), q('b', 'onaylandi', '2026-05-01T06:00:00Z', 100), q('c', 'gonderildi', '2026-05-02T06:00:00Z', 30), q('d', 'iptal', '2026-05-03T06:00:00Z', 7)] });
  it('iptal edilen teklif verilene sayılmaz, dipnotta yazılır', () => {
    const r = run({ kind: 'year', year: 2026 });
    expect([r.cur.n, r.cur.amt, r.cur.okN, r.cur.okAmt]).toEqual([2, 130, 1, 100]);
    expect([r.firms[0].n, r.lists.quotes.length]).toEqual([2, 2]);
    expect(r.notes.some(n => n.startsWith('İptal edilen 1 teklif (7,00 TL)'))).toBe(true);
  });
  it('yıl raporu yalnız o yılı, Tümü bütün yılları toplar', () => {
    expect(run({ kind: 'year', year: 2026 }).firms[0].okAmt).toBe(100);
    expect(run({ kind: 'all' }).firms[0].okAmt).toBe(150);
  });
});

describe('ad ve tarih', () => {
  it('yalnız tarih olan değer kaymaz', () => expect(dayOf('2026-12-28')).toBe('2026-12-28'));
  it('PDF adında firma', () => { expect(fileFirm('Bağcı Ticaret Mehmet Bağcı')).toBe('Bağcı Ticaret'); expect(fileFirm('Umut32 Müh.D.Gaz')).toBe('Umut32 Mühendislik'); });
  it('Windows için düz ad', () => expect(plainName('Bağcı – 1.pdf')).toBe('Bagci - 1.pdf'));
});

describe('talep hazırlama süresi (yalnız mesai: hafta içi 08:30-18:00, cumartesi 14:00)', () => {
  const h = (a: string, b: string) => workMs(Date.parse(`${a}:00+03:00`), Date.parse(`${b}:00+03:00`)) / 3600000;
  it('aynı gün', () => expect(h('2026-12-23T10:00', '2026-12-23T12:30')).toBe(2.5));
  it('hafta içi gece sayılmaz', () => expect(h('2026-12-23T17:00', '2026-12-24T09:00')).toBe(1.5));
  it('gece yarısından sonra girilen talep 08:30\'dan sayılır', () => expect(h('2026-12-24T01:00', '2026-12-24T09:30')).toBe(1));
  it('hafta sonu tatili sayılmaz', () => expect(h('2026-12-26T13:00', '2026-12-28T09:30')).toBe(2));
  it('mesai dışında başlayıp biten iş 0', () => expect(h('2026-12-26T15:00', '2026-12-27T15:00')).toBe(0));
  it('tam hafta 53 saat', () => expect(h('2026-12-21T00:00', '2026-12-28T00:00')).toBe(53));
  it('yazılış hep saat', () => expect([workDur(30 * 3600000), workDur(95 * 60000), workDur(0)]).toEqual(['30 sa', '1 sa 35 dk', '0 dk']));
});
