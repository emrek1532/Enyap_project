// PDF okuma, sipariş termini, cari bakiye ve sohbet kuralları
import { describe, expect, it } from 'vitest';
import { embedQuoteData, OWN_CREATOR, parseQuoteLines, readOwnPdf, reviewReasons } from '../src/lib/pdfParse';
import { laneOf, needsLateReason, stageOf, type PurchaseOrder } from '../src/lib/purchases';
import { estimatedBalance } from '../src/lib/mikroBalance';
import { asksSomething, isAnswered, openAsk, type JobMessage } from '../src/lib/jobChat';

const PDF = [
  'Firma : Bağcı Ticaret Teklif No : 70423',
  'Teklif Tarihi : 22.12.2026',
  '1 ) KÜRESEL VANA 1" 500,00 ADET 23,00 28 0,00 16,56 TL 8.280,00 TL',
  'Ara Toplam 0,00 0,00 8.280,00',
  'KDV 0,00 0,00 1.656,00',
  'G. TOPLAM 0,00 0,00 9.936,00',
];
describe('PDF okuma', () => {
  it('kalem ve toplamlar', () => {
    const q = parseQuoteLines(PDF);
    expect(q.quoteNumber).toBe('70423');
    expect(q.items).toHaveLength(1);
    expect(q.items[0]).toMatchObject({ quantity: 500, unitPrice: 23, discount: 28, currency: 'TRY' });
    expect(q.totals?.TRY).toBe(9936);
    expect(reviewReasons(q)).toEqual([]);
  });
  it('tutmayan toplam kontrol ister', () => {
    const q = parseQuoteLines(PDF.map(l => l.replace('9.936,00', '9.937,00')));
    expect(reviewReasons(q).join()).toMatch(/genel toplam TL/);
  });
  it('kendi PDF’imiz yazdığımız gibi okunur', () => {
    const Keywords = embedQuoteData({ no: '70423', rev: 1, customer: 'Şişli Isı', items: [{ productName: 'Boru', quantity: 2, unit: 'Metre', unitPrice: 10, discount: 0, currency: 'USD' }] });
    expect(readOwnPdf({ Creator: OWN_CREATOR, Keywords })).toMatchObject({ customerName: 'Şişli Isı', own: { no: '70423', rev: 1 }, totals: { USD: 24 } });
  });
});

const po = (p: Partial<PurchaseOrder>) => ({ status: 'acik', dueDate: '2026-12-20', items: [], ...p }) as PurchaseOrder;
describe('satın alma', () => {
  const today = '2026-12-28';
  it('liste grubu', () => {
    expect(laneOf(po({}), today)).toBe('late');
    expect(laneOf(po({ dueDate: today }), today)).toBe('today');
    expect(laneOf(po({ dueDate: '2026-12-30' }), today)).toBe('confirm');
    expect(laneOf(po({ dueDate: '2026-12-30', confirmedAt: 'x' }), today)).toBe('week');
  });
  it('gecikme sebebi yalnız o termin için geçerli', () => {
    expect(needsLateReason(po({}), today)).toBe(true);
    expect(needsLateReason(po({ lateReason: { due: '2026-12-20', text: 'stok', at: '' } }), today)).toBe(false);
    expect(needsLateReason(po({ lateReason: { due: '2026-12-01', text: 'stok', at: '' } }), today)).toBe(true);
    expect(needsLateReason(po({ status: 'geldi' }), today)).toBe(false);
  });
  it('aşama', () => expect([stageOf(po({})), stageOf(po({ shippedAt: 'x' })), stageOf(po({ status: 'geldi' }))]).toEqual(['onay', 'yolda', 'tamam']));
});

it('cari bakiyeden yalnız Mikro tarihinden sonraki TL tahsilat düşer', () => {
  const c: any = { name: 'Bağcı Ticaret', mikroBalance: 1000, mikroBalanceDate: '2026-12-10' };
  const pay = (date: string, amount: number, currency = 'TRY') => ({ customerName: 'Bağcı Ticaret', date, amount, currency });
  expect(estimatedBalance(c, [pay('2026-12-10', 100), pay('2026-12-11', 300), pay('2026-12-12', 50, 'USD')])?.estimate).toBe(700);
});

it('sohbet: tek "?" soru değildir, cevap gelince bekleyen düşer', () => {
  expect([asksSomething('?'), asksSomething('Termin ne?')]).toEqual([false, true]);
  const m = (p: Partial<JobMessage>) => ({ isQuestion: false, doneAt: null, ...p }) as JobMessage;
  const q = m({ id: 'q', isQuestion: true, createdBy: 'emre', toUser: 'sila' });
  expect(openAsk([q], 'sila')).toHaveLength(1);
  const l = [q, m({ id: 'c', createdBy: 'sila', replyTo: 'q' })];
  expect(isAnswered(l, q)).toBe(true);
  expect(openAsk(l, 'sila')).toHaveLength(0);
});
