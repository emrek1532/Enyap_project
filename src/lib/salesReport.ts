/**
 * Rapor sayfasının hesapları (v1.70.0). Ekran (`ReportsPanel`) ve PDF (`salesReportPdf.ts`) aynı sonucu kullanır;
 * hepsi cihazdaki kayıtlardan hesaplanır, sunucuya ek istek yok.
 */
import { Collection, Customer, Expense, Quote } from '../types';
import { isIade } from './constants';
import { foldName } from './customerInsights';
import { dayOf, localDay } from './dates';
import { fileFirm } from './fileFirm';
import { trMoney, trNum } from './num';
import { isPassive, isPendingQuote, splitReason } from './quoteRules';
import { Rates, quoteTry, ratesOf } from './rates';
import type { Targets } from './settings';

export const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
export const tl = (v: number) => `${trMoney(v)} TL`;
export const trDate = (d: string) => d.split('-').reverse().join('.');
export const longDate = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
/** Yalnız grafik etiketlerinde: 8,9 Mn / 350 B */
export const compact = (v: number) => (Math.abs(v) >= 1e6 ? `${trNum(v / 1e6, { maximumFractionDigits: 1 })} Mn` : Math.abs(v) >= 1e3 ? `${trNum(v / 1e3, { maximumFractionDigits: 0 })} B` : trNum(v, { maximumFractionDigits: 0 }));
export const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);
/** Satış oranı: onaylanan tutar / teklif tutarı (kullanıcı istedi; teklif sayısına göre değil) */
export const winRate = (g: { amt: number; okAmt: number }) => ratio(g.okAmt, g.amt);
export const pct = (r: number) => `%${trNum(r * 100, { maximumFractionDigits: Math.abs(r) < 0.1 && r !== 0 ? 1 : 0 })}`;
/** "%62'si", "%30'u": yüzde + iyelik eki */
export const pctOf = (r: number) => {
  const t = pct(r), n = Number(t.slice(1).replace(/[.,]/g, ''));
  const ONES = ['', 'i', 'si', 'ü', 'ü', 'i', 'sı', 'si', 'i', 'u'], TENS = ['ı', 'u', 'si', 'u', 'ı', 'si', 'ı', 'i', 'i', 'ı'];
  return `${t}'${ONES[n % 10] || (n && n % 100 === 0 ? 'ü' : TENS[Math.floor(n / 10) % 10])}`;
};
/** Değişim: "%35 arttı" / "3,2 katına çıktı" */
export const changeText = (a: number, b: number) => {
  if (!(b > 0)) return '';
  const r = a / b;
  if (r >= 2.5) return `${trNum(r, { maximumFractionDigits: 1 })} katına çıktı`;
  if (Math.abs(r - 1) < 0.005) return 'aynı kaldı';
  return `${pct(Math.abs(r - 1))} ${r > 1 ? 'arttı' : 'azaldı'}`;
};
export const deltaShort = (a: number, b: number) => (b > 0 ? `${a >= b ? '+' : '−'}${pct(Math.abs(a / b - 1))}` : '–');

/** PDF raporuna girecek sayfalar (kullanıcı kapatabilir) */
export const PDF_PARTS = [
  ['months', 'Aylar'], ['compare', 'Geçen yılla karşılaştırma'], ['firms', 'Müşteriler'], ['places', 'Şehirler'], ['products', 'Ürünler'],
  ['lost', 'Satışa dönmeyenler'], ['money', 'Tahsilat ve harcama'], ['plan', 'Gelecek dönem'],
] as const;
export type PdfPart = typeof PDF_PARTS[number][0];

// ---------- Dönem ----------
export type ReportPeriod =
  | { kind: 'year'; year: number }
  | { kind: 'quarter'; year: number; q: number }
  | { kind: 'month'; year: number; m: number }
  | { kind: 'custom'; from: string; to: string }
  | { kind: 'all' };

const p2 = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate();
export const shiftYear = (d: string, n: number) => `${Number(d.slice(0, 4)) + n}${d.slice(4)}`.replace('-02-29', '-02-28');

/** Dönemin başı/sonu (bugünü geçmez), başlığı ve ay sayısı */
export function resolvePeriod(p: ReportPeriod, first: string, today = localDay()) {
  let from = first, to = today, title = 'Genel Rapor', short = 'Tüm kayıtlar';
  if (p.kind === 'year') {
    from = `${p.year}-01-01`; to = `${p.year}-12-31`;
    // Aralık gelince (ya da yıl bitince) yıl sonu raporu
    title = today >= `${p.year}-12-01` ? `${p.year} Yıl Sonu Raporu` : `${p.year} Yılı Raporu`; short = String(p.year);
  } else if (p.kind === 'quarter') {
    from = `${p.year}-${p2(p.q * 3 - 2)}-01`; to = `${p.year}-${p2(p.q * 3)}-${lastDay(p.year, p.q * 3)}`;
    title = `${p.year} ${p.q}. Çeyrek Raporu`; short = `${p.year} ${p.q}. çeyrek`;
  } else if (p.kind === 'month') {
    from = `${p.year}-${p2(p.m)}-01`; to = `${p.year}-${p2(p.m)}-${lastDay(p.year, p.m)}`;
    title = `${MONTHS[p.m - 1]} ${p.year} Raporu`; short = `${MONTHS[p.m - 1]} ${p.year}`;
  } else if (p.kind === 'custom') {
    from = p.from || first; to = p.to || today;
    if (from > to) [from, to] = [to, from];
    title = 'Dönem Raporu'; short = `${trDate(from)} – ${trDate(to)}`;
  }
  const end = to > today ? today : to;
  return { from, to: end, title, short, text: `${longDate(from)} – ${longDate(end)}` };
}

// ---------- Hesap ----------
export interface Totals { n: number; amt: number; okN: number; okAmt: number; firms: number; okFirms: number; col: number; colN: number; exp: number; expN: number }
export interface MonthRow { ym: string; label: string; n: number; amt: number; okN: number; okAmt: number; col: number; exp: number }
export interface FirmRow { name: string; short: string; city: string; n: number; amt: number; okN: number; okAmt: number; col: number; isNew: boolean }
export interface GroupRow { label: string; n: number; amt: number; okN: number; okAmt: number }
export interface ProductRow { label: string; value: number; qty: number; unit: string; n: number }
export interface PartRow { label: string; n: number; value: number }
export interface ReasonRow extends PartRow { list: Quote[]; known: boolean }
export interface PlanItem { title: string; text: string }

/** Uygulamadan önce de çalışılan firmalar: kayıtları yeni başlasa da raporda "Yeni" sayılmaz (kullanıcı bildirdi) */
const OLD_FIRMS = new Set([
  'Bağcı Ticaret Mehmet Bağcı', 'Özer Tesisat-Halil Özer', 'Kordinamik Isı Sist.San.Tic.Ltd.Şti.', 'Özartes İnşaat Nakliyat Temizlik Müh.Elek.Elekt.Ltd.Şti',
  "Elma's Mühendislik - Aynur Elmas", 'Vega İklimlendirme ve Enerji A.Ş.', 'Yıldız Yapı Malz.Mehmet Dursun', 'Umut32 Müh.D.Gaz Lpg İnş.Tur.Mak.San .Tic.Ltd Şti',
].map(foldName));
/** İlk kaydı 2025'te olsa da kullanıcının 2026'nın yeni müşterisi saydığı firmalar (28.12.2026'da tek tek bildirdi) */
const NEW_2026 = new Set([
  'Emin Mekanik Sıhhi Tesisat - İsa Doğan', 'Konaklı Es Yapı Malz.Mob.İnş.Tur.San.Tic.Ltd.Şti.', 'Yaksan Mekanik Doğal Gaz İnşaat San.Vetic.Ltd.Şti.',
  'Şenel Kardeşler Yapımlz.İnş.T.Nak.K.M.G.B.O.K.S.Tic.Ltd.Şti.', 'RNC Green Seracılık Mühendislik Tic.ve San. Ltd.Şti.', 'UHT İklimlendirme Fahri Üzüm',
  'Güven Doğalgaz - Sergen Uğur', 'Eminel Tarım Sera Sist.İnş.Tic.San.A.Ş.', 'Ekol Tarım Fidecilik Ürt.Paz.Turz.İth.İhr.San.ve Tic.Ltd.Şti',
  'Merdem Mühendislik Doğalgaz Asansör San. ve Tic.Ltd.Şti.', 'Karakaya Tesisat Mesut Karakaya', 'Voltral Enerji Sanayi Ticaret Anonim Şirketi',
  'ERD Endüstriyel-Selim Erduğan', 'Kaman Teknik Mekanik Ticaret İth. ve İhr. A.Ş.', 'MGB Kurumsal Gıda Sanayi ve Tic.Ltd.Şti.', 'Dünder Makina Nakliye San. ve Tic.Ltd.Şti.',
].map(foldName));
/** İlçe adıyla girilen işler iline yazılır */
const PROVINCE = new Map([[foldName('Bucak'), 'Burdur']]);
const cityOf = (q: Quote) => { const c = (q.city || '').trim(); return PROVINCE.get(foldName(c)) || c; };

const SIZES: [string, number][] = [['50 bin TL altı', 5e4], ['50 – 250 bin TL', 25e4], ['250 bin – 1 milyon TL', 1e6], ['1 milyon TL üstü', Infinity]];
/** Raporda "Diğer" altında toplanan küçük harcama türleri (kullanıcı istedi) */
const SMALL_EXPENSE = new Set(['Adblue', 'İkramlık', 'Araç Camsuyu'].map(foldName));
/** İlk iki kelimesi firmayı anlatmayanların rapordaki adı */
const SHORT_NAMES = new Map([[foldName('Konaklı Es'), 'Konaklı Es Yapı']]);
const shortFirm = (name: string) => { const s = fileFirm(name); return SHORT_NAMES.get(foldName(s)) || s; };
const isTry = (x: { currency?: string }) => (x.currency || 'TRY') === 'TRY';
const sum = <T,>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0);

export function buildSalesReport(input: {
  quotes: Quote[]; collections: Collection[]; expenses: Expense[]; customers?: Customer[];
  rates: Rates; period: ReportPeriod; targets?: Targets; today?: string;
}) {
  const { rates, period, targets, customers } = input;
  const today = input.today || localDay();
  const val = (q: Quote) => quoteTry(q, rates);
  // İptal edilen teklif hiçbir sayıya ve tutara girmez (ana sayfayla aynı kural); adedi yalnız dipnotta yazılır
  const all = input.quotes.filter(q => q.status !== 'iptal').map(q => ({ q, d: dayOf(q.createdAt), v: val(q), ok: q.status === 'onaylandi' })).filter(x => x.d);
  const cols = input.collections.filter(c => !isIade(c) && isTry(c));
  const exps = input.expenses.filter(isTry);
  const firstQuote = all.reduce((m, x) => (x.d < m ? x.d : m), '9999-12-31');
  const first = firstQuote < '9999' ? firstQuote : today;
  const pr = resolvePeriod(period, first, today);
  const { from, to } = pr;
  const within = (a: string, b: string) => ({ qs: all.filter(x => x.d >= a && x.d <= b), cs: cols.filter(c => c.date >= a && c.date <= b), es: exps.filter(e => e.date >= a && e.date <= b) });
  const totals = (a: string, b: string): Totals => {
    const { qs, cs, es } = within(a, b), ok = qs.filter(x => x.ok);
    const firms = (l: typeof qs) => new Set(l.map(x => foldName(x.q.customerName))).size;
    return { n: qs.length, amt: sum(qs, x => x.v), okN: ok.length, okAmt: sum(ok, x => x.v), firms: firms(qs), okFirms: firms(ok), col: sum(cs, c => c.amount || 0), colN: cs.length, exp: sum(es, e => e.amount || 0), expN: es.length };
  };
  const { qs, cs, es } = within(from, to);
  const cur = totals(from, to);

  // Aylar: dönemdeki her ay (kaydı olmayan da) sırayla
  const monthsOf = (a: string, b: string): MonthRow[] => {
    const out: MonthRow[] = [], at = new Map<string, MonthRow>();
    let y = Number(a.slice(0, 4)), m = Number(a.slice(5, 7));
    for (let ym = a.slice(0, 7); ym <= b.slice(0, 7) && out.length < 240; ym = `${y}-${p2(m)}`) {
      const r: MonthRow = { ym, label: `${MONTHS[m - 1]} ${y}`, n: 0, amt: 0, okN: 0, okAmt: 0, col: 0, exp: 0 };
      out.push(r); at.set(ym, r);
      if (++m > 12) { m = 1; y++; }
    }
    const w = within(a, b);
    w.qs.forEach(x => { const r = at.get(x.d.slice(0, 7))!; r.n++; r.amt += x.v; if (x.ok) { r.okN++; r.okAmt += x.v; } });
    w.cs.forEach(c => { at.get(c.date.slice(0, 7))!.col += c.amount || 0; });
    w.es.forEach(e => { at.get(e.date.slice(0, 7))!.exp += e.amount || 0; });
    return out;
  };
  const months = monthsOf(from, to);

  // Geçen yıl: ilk teklifin tarihinden (05.08.2025) başlar; tahsilat/harcama kaydı daha geç başladıysa dipnotta yazılır (kullanıcı istedi)
  const minDate = (l: { date: string }[]) => l.reduce((m, x) => (x.date && x.date < m ? x.date : m), '9999-12-31');
  const cmpFrom = [from, firstQuote < '9999' ? shiftYear(firstQuote, 1) : '9999-12-31'].sort()[1];
  let prev: { from: string; to: string; curFrom: string; curTo: string; full: boolean; a: Totals; b: Totals; months: { label: string; a: MonthRow; b: MonthRow }[] } | null = null;
  if (period.kind !== 'all' && cmpFrom <= to) {
    const pFrom = shiftYear(cmpFrom, -1), pTo = shiftYear(to, -1);
    const a = totals(pFrom, pTo);
    if (a.n > 0) {
      const am = monthsOf(pFrom, pTo), bm = monthsOf(cmpFrom, to);
      prev = { from: pFrom, to: pTo, curFrom: cmpFrom, curTo: to, full: cmpFrom === from, a, b: totals(cmpFrom, to), months: bm.map((b, i) => ({ label: MONTHS[Number(b.ym.slice(5, 7)) - 1], a: am[i], b })) };
    }
  }

  // Müşteriler
  const firstOf = new Map<string, string>();
  all.forEach(x => { const k = foldName(x.q.customerName); if (!firstOf.has(k) || x.d < firstOf.get(k)!) firstOf.set(k, x.d); });
  // Teklifi yeni olsa da daha önce tahsilat yapılmış firma yeni sayılmaz
  cols.forEach(c => { const k = foldName(c.customerName), d = firstOf.get(k); if (d && c.date < d) firstOf.set(k, c.date); });
  NEW_2026.forEach(k => { if (firstOf.has(k)) firstOf.set(k, '2026-01-01'); });
  const blocked = new Set((customers || []).filter(c => c.status === 'kara_liste').map(c => foldName(c.name)));
  const colBy = new Map<string, number>();
  cs.forEach(c => { const k = foldName(c.customerName); colBy.set(k, (colBy.get(k) || 0) + (c.amount || 0)); });
  const group = (keyOf: (q: Quote) => string) => {
    const m = new Map<string, GroupRow & { city: string }>();
    qs.forEach(x => {
      const label = keyOf(x.q).trim() || 'Belirtilmemiş', k = foldName(label);
      const g = m.get(k) || { label, n: 0, amt: 0, okN: 0, okAmt: 0, city: cityOf(x.q) };
      g.n++; g.amt += x.v; if (x.ok) { g.okN++; g.okAmt += x.v; }
      m.set(k, g);
    });
    return [...m.values()].sort((a, b) => b.okAmt - a.okAmt || b.amt - a.amt);
  };
  // Dönemden önce de kayıt varsa "ilk kez" denebilir
  const canNew = from > first;
  const allFirms: FirmRow[] = group(q => q.customerName).map(({ label, city, ...g }) => {
    const k = foldName(label);
    return { ...g, name: label, short: shortFirm(label), city, col: colBy.get(k) || 0, isNew: canNew && !OLD_FIRMS.has(k) && firstOf.get(k)! >= from };
  });
  const firms = allFirms.filter(f => !blocked.has(foldName(f.name)));
  const buyers = firms.filter(f => f.okAmt > 0);
  // Kara listedeki firmalar sıralamada görünmez; satışları toplamda durduğu için dipnotta yazılır
  const hiddenF = allFirms.filter(f => f.okAmt > 0 && blocked.has(foldName(f.name)));
  const hidden = { n: hiddenF.length, amt: sum(hiddenF, f => f.okAmt) };
  const fresh = firms.filter(f => f.isNew);
  // Yeni müşterilerden satın alanlar, büyükten küçüğe (rapor yoğunlaşmayı değil yeni kazanılanları öne çıkarır)
  const won = fresh.filter(f => f.okAmt > 0);

  // Şehirler, iş büyüklükleri
  const cities: GroupRow[] = group(cityOf);
  const sizes: GroupRow[] = SIZES.map(([label]) => ({ label, n: 0, amt: 0, okN: 0, okAmt: 0 }));
  qs.forEach(x => { if (!(x.v > 0)) return; const g = sizes[SIZES.findIndex(([, lim]) => x.v < lim)]; g.n++; g.amt += x.v; if (x.ok) { g.okN++; g.okAmt += x.v; } });

  // 1 milyon TL altındaki işlerde şehirlerin satış oranı (tek büyük proje oranı bozmasın); en az 10 teklifi olanlar
  const smallBy = new Map<string, GroupRow>();
  qs.forEach(x => {
    const label = cityOf(x.q); if (!label || !(x.v > 0 && x.v < 1e6)) return;
    const g = smallBy.get(foldName(label)) || { label, n: 0, amt: 0, okN: 0, okAmt: 0 };
    g.n++; g.amt += x.v; if (x.ok) { g.okN++; g.okAmt += x.v; } smallBy.set(foldName(label), g);
  });
  const cityRates = [...smallBy.values()].filter(c => c.n >= 10).sort((a, b) => winRate(b) - winRate(a));

  // Ürünler: onaylanan tekliflerin kalemleri (KDV dahil TL)
  const prod = new Map<string, ProductRow & { ids: Set<string> }>();
  let itemN = 0;
  qs.filter(x => x.ok).forEach(({ q }) => {
    if (q.items?.length) itemN++;
    (q.items || []).forEach(it => {
      const c = it.currency || q.currency || 'TRY';
      const v = (it.quantity || 0) * (it.unitPrice || 0) * (1 - (it.discount || 0) / 100) * (1 + (it.vatRate ?? 20) / 100) * (c === 'USD' ? ratesOf(q, rates).USD : c === 'EUR' ? ratesOf(q, rates).EUR : 1);
      if (!(v > 0)) return;
      const name = it.productName.trim(), k = (it.code || '').trim().toUpperCase() || foldName(name);
      const g = prod.get(k) || { label: name, value: 0, qty: 0, unit: (it.unit || 'Adet').toLocaleLowerCase('tr'), n: 0, ids: new Set<string>() };
      g.value += v; g.qty += it.quantity || 0; g.ids.add(q.id); g.n = g.ids.size; prod.set(k, g);
    });
  });
  const prods: ProductRow[] = [...prod.values()].map(({ ids: _ids, ...g }) => g);
  const products = { byValue: [...prods].sort((a, b) => b.value - a.value).slice(0, 10), byQty: prods.filter(p => p.unit === 'adet').sort((a, b) => b.qty - a.qty).slice(0, 10), itemN, count: prods.length };

  // Satışa dönmeyenler
  const pending = qs.filter(x => isPendingQuote(x.q)), passive = qs.filter(x => isPassive(x.q));
  const cancelled = input.quotes.filter(q => { const d = q.status === 'iptal' ? dayOf(q.createdAt) : ''; return !!d && d >= from && d <= to; });
  const reasonMap = new Map<string, ReasonRow>();
  // Yalnız artık beklenmeyenler (pasif): karar bekleyen teklif kaybedilmiş sayılmaz
  passive.forEach(x => {
    const label = splitReason(x.q.lostReason).reason;
    const g = reasonMap.get(label) || { label, n: 0, value: 0, list: [], known: label !== 'Diğer' };
    g.n++; g.value += x.v; g.list.push(x.q); reasonMap.set(label, g);
  });
  // Ayrı nedeni olmayanlar raporda "Diğer" diye değil, ne olduğu anlaşılır adla yazılır
  const reasons = [...reasonMap.values()].sort((a, b) => Number(b.known) - Number(a.known) || b.value - a.value).map(g => (g.known ? g : { ...g, label: 'Neden yazılmamış' }));
  const open = {
    pendingN: pending.length, pendingAmt: sum(pending, x => x.v), passiveN: passive.length, passiveAmt: sum(passive, x => x.v),
    reasons,
    n: pending.length + passive.length,
  };

  // Karar bekleyenler ne kadar süredir bekliyor (teklifin verildiği günden bugüne)
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 864e5;
  const AGES: [string, number][] = [['Son 7 gün', 7], ['8 – 30 gün', 30], ['31 – 90 gün', 90], ['90 günden eski', Infinity]];
  const ages: PartRow[] = AGES.map(([label]) => ({ label, n: 0, value: 0 }));
  pending.forEach(x => { const g = ages[AGES.findIndex(([, lim]) => day(today) - day(x.d) <= lim)]; g.n++; g.value += x.v; });

  const parts = <T,>(l: T[], key: (x: T) => string, v: (x: T) => number): PartRow[] => {
    const m = new Map<string, PartRow>();
    l.forEach(x => { const label = key(x) || 'Diğer', g = m.get(label) || { label, n: 0, value: 0 }; g.n++; g.value += v(x); m.set(label, g); });
    return [...m.values()].sort((a, b) => b.value - a.value);
  };
  const methods = parts(cs, c => c.method, c => c.amount || 0);
  const categories = parts(es, e => (SMALL_EXPENSE.has(foldName(e.category || '')) ? 'Diğer' : e.category), e => e.amount || 0);

  // Hedef: ayarlardaki aylık hedef × dönemdeki ay sayısı (tam ay olmayan özel aralıkta gösterilmez)
  const goal = targets && period.kind !== 'custom' && period.kind !== 'all' && (targets.sales > 0 || targets.collection > 0)
    ? { sales: (targets.sales || 0) * months.length, col: (targets.collection || 0) * months.length, monthly: targets.sales || 0, monthlyCol: targets.collection || 0, months: months.length } : null;

  const best = [...months].sort((a, b) => b.okAmt - a.okAmt)[0];
  const winAmt = winRate(cur);
  const big = sizes[3], small = sizes.slice(0, 3).reduce((a, s) => ({ n: a.n + s.n, amt: a.amt + s.amt, okAmt: a.okAmt + s.okAmt }), { n: 0, amt: 0, okAmt: 0 });

  // ---- Yazılar: her bölümün başlığı veriden çıkan sonucu söyler ----
  const headline = {
    summary: prev && cur.okAmt > 0 ? `${prev.full ? 'Satış geçen yılın aynı dönemine göre' : 'Satış, aynı aylarda geçen yıla göre'} ${changeText(prev.b.okAmt, prev.a.okAmt)}` : cur.okAmt > 0 ? `${trNum(cur.okN)} teklif satışa döndü` : 'Bu dönemde onaylanan teklif yok',
    months: best && best.okAmt > 0 && months.length > 1 ? `En güçlü ay ${best.label}, dönem satışındaki payı ${pct(ratio(best.okAmt, cur.okAmt))}` : 'Aylara göre teklif ve satış',
    compare: prev ? `Aynı tarihlerde satış ${changeText(prev.b.okAmt, prev.a.okAmt) || 'karşılaştırılamıyor'}, tahsilat ${changeText(prev.b.col, prev.a.col) || 'karşılaştırılamıyor'}` : '',
    firms: won.length ? `${trNum(won.length)} yeni firmaya ${tl(sum(won, f => f.okAmt))} satış yapıldı` : 'Satışın müşterilere dağılımı',
    products: products.byValue.length ? 'En çok satan ürünler' : '',
    cities: cities[0]?.okAmt ? `En güçlü şehir ${cities[0].label}, satıştaki payı ${pct(ratio(cities[0].okAmt, cur.okAmt))}` : 'Şehirlere göre satış',
    sizes: big.n >= 5 && small.n ? `1 milyon TL altındaki işlerde tutarın ${pctOf(winRate(small))}, üstündekilerde ${pctOf(winRate(big))} satışa döndü` : 'İş büyüklüğüne göre satış oranı',
    open: open.n ? `${trNum(open.n)} teklif henüz satışa dönmedi` : 'Bütün teklifler sonuçlandı',
    money: methods[0] ? `Tahsilatın ${pctOf(ratio(methods[0].value, cur.col))} ${methods[0].label.toLocaleLowerCase('tr')} ile yapıldı` : 'Bu dönemde tahsilat kaydı yok',
    expense: cur.exp > 0 && cur.okAmt > 0 ? `Her 100 TL satış için ${trMoney(ratio(cur.exp, cur.okAmt) * 100)} TL saha harcaması yapıldı` : 'Saha harcamaları',
  };

  // Ekrandaki özet cümleleri
  const summary: string[] = [];
  if (cur.n) summary.push(`${trNum(cur.firms)} firmaya ${trNum(cur.n)} teklif verildi; ${trNum(cur.okN)} tanesi satışa döndü. Tutara göre satış oranı ${pct(winAmt)}.`);
  if (goal?.sales && cur.okAmt > 0) summary.push(`Aylık ${tl(goal.monthly)} satış hedefine göre dönem hedefinin ${pctOf(ratio(cur.okAmt, goal.sales))} tamamlandı.`);
  if (best?.okAmt && months.length > 1) summary.push(`En yüksek satış ${best.label} ayında: ${tl(best.okAmt)} (${trNum(best.okN)} teklif).`);
  if (fresh.length) summary.push(`Yeni ${trNum(fresh.length)} firmaya teklif verildi; ${trNum(fresh.filter(f => f.okN).length)} tanesi satın aldı (${tl(sum(fresh, f => f.okAmt))}).`);
  if (won[0]) summary.push(`Yeni müşterilerin en büyüğü ${won[0].short}: ${tl(won[0].okAmt)} (${trNum(won[0].okN)} teklif).`);
  if (cur.col > 0) summary.push(`${trNum(cur.colN)} tahsilatla ${tl(cur.col)} tahsil edildi${cur.exp > 0 ? `; saha harcaması ${tl(cur.exp)}` : ''}.`);

  // Önümüzdeki dönem: yalnız rakamın gösterdiği fırsatlar; raporu hazırlayanın ağzından (kullanıcı istedi)
  const plan: PlanItem[] = [];
  const doneMonths = months.filter(m => m.ym < today.slice(0, 7) || to >= `${m.ym}-${lastDay(Number(m.ym.slice(0, 4)), Number(m.ym.slice(5, 7)))}`);
  let base: { avg: number; last6: number; last6Text: string; allText: string; allN: number } | null = null;
  if (doneMonths.length >= 6) {
    const avg = ratio(sum(doneMonths, m => m.okAmt), doneMonths.length), l6 = ratio(sum(doneMonths.slice(-6), m => m.okAmt), 6);
    const six = doneMonths.slice(-6), monthName = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1];
    const last6Text = `${monthName(six[0].ym)}–${monthName(six[5].ym)}`;
    const allText = `${monthName(doneMonths[0].ym)}–${monthName(doneMonths[doneMonths.length - 1].ym)}`;
    base = { avg, last6: l6, last6Text, allText, allN: doneMonths.length };
    plan.push({ title: 'Satış hedefi için başlangıç noktası', text: `Aylık satış ortalamam ${allText} döneminde (${doneMonths.length} ay) ${tl(avg)}, son 6 ayda (${last6Text}) ${tl(l6)}. Yeni hedefimi bu iki rakama göre belirleyeceğim.` });
  }
  // Kullanıcının sahadaki tespiti (nakliye, depo); Antalya'nın oranı genelin altındayken rakamıyla yazılır
  const ant = smallBy.get(foldName('Antalya')), others = { n: small.n - (ant?.n || 0), amt: small.amt - (ant?.amt || 0), okAmt: small.okAmt - (ant?.okAmt || 0) };
  const depot = !!ant && ant.n >= 10 && others.n > 0 && winRate(ant) < winRate(others);
  if (depot) {
    plan.push({ title: "Antalya'da depo talebi", text: `Müşterilerim Antalya'da depomuzun olmasını istiyor; bu talebe dayanarak Antalya'da depo açılmasını öneriyorum. Ek bilgi: 1 milyon TL altındaki ${trNum(ant!.n)} Antalya teklifimin tutarca ${pctOf(winRate(ant!))} satışa döndü (diğer şehirlerin toplamında ${pct(winRate(others))}).` });
    plan.push({ title: 'Küçük müşteride nakliye farkı', text: 'Sahada gördüğüm, küçük çaplı müşterilerin genelde nakliye dahil fiyat veren firmaları tercih ettiği. Bu firmaların yanında fiyatımız yüksek kalıyor. Küçük siparişte nakliyeyi yeniden değerlendirmemizi öneriyorum.' });
  }
  if (open.pendingN) plan.push({ title: 'Karar bekleyen teklifler', text: `${trNum(open.pendingN)} teklifim (${tl(open.pendingAmt)}) hâlâ müşteride karar bekliyor. Önceliğim bu teklifleri sonuçlandırmak.` });
  if (big.n >= 5 && big.okN < big.n) {
    const lost = big.amt - big.okAmt;
    plan.push({ title: 'Büyük işlere ayrı takip', text: `1 milyon TL üstü ${trNum(big.n)} teklifimin ${trNum(big.okN)} tanesi satışa döndü; dönmeyenlerin toplamı ${tl(lost)}. Bunun onda biri bile ${tl(lost / 10)} ek satış demek, bu yüzden büyük işleri ayrıca takip edeceğim.` });
  }
  if (won.length >= 3) plan.push({ title: 'Yeni müşterileri kalıcı yapmak', text: `Bu dönem ${trNum(won.length)} yeni firmaya ${tl(sum(won, f => f.okAmt))} satış yaptım. En büyükleri: ${won.slice(0, 3).map(f => `${f.short} ${tl(f.okAmt)}`).join(', ')}. Bu firmalarla düzenli çalışarak satışımı daha geniş tabana yaymak istiyorum.` });
  const main = new Set(cities.slice(0, 2).map(c => c.label));
  const chance = cities.filter(c => !main.has(c.label) && !(depot && foldName(c.label) === foldName('Antalya')) && c.label !== 'Belirtilmemiş' && c.n >= 10 && ratio(c.okAmt, c.amt) < winAmt).sort((a, b) => (b.amt - b.okAmt) - (a.amt - a.okAmt)).slice(0, 2);
  // Küçük işlerde ortalamanın üstünde olan şehirde oranı büyük projeler düşürür: sorun şehir değil, büyük iş
  const cityText = (c: GroupRow) => {
    const s = smallBy.get(foldName(c.label)), b = { n: c.n - (s?.n || 0), amt: c.amt - (s?.amt || 0), okAmt: c.okAmt - (s?.okAmt || 0) };
    if (s && b.n > 0 && winRate(s) >= winRate(small) && winRate(b) < winRate(s))
      return `${c.label}: ${trNum(c.n)} teklifimin ${trNum(c.okN)} tanesi satışa döndü. 1 milyon TL altındaki işlerde tutarın ${pctOf(winRate(s))} satış oldu, üstündeki ${trNum(b.n)} ${b.okAmt > 0 ? `teklifte bu oran ${pct(winRate(b))}` : 'teklifin hiçbiri satışa dönmedi'}. Burada büyük projelere ağırlık vereceğim.`;
    return `${c.label}: ${trNum(c.n)} teklifte ${tl(c.amt)} talep var, tutarın ${pctOf(winRate(c))} satışa döndü; bu şehre daha çok ağırlık vereceğim.`;
  };
  if (chance.length) plan.push({ title: chance.length > 1 ? 'Büyüme fırsatı olan şehirler' : `Büyüme fırsatı: ${chance[0].label}`, text: chance.map(cityText).join(' ') });
  const later = reasons.find(g => g.label === 'Proje ertelendi');
  if (later && later.n >= 5) plan.push({ title: 'Ertelenen projeleri geri kazanmak', text: `Ertelenen ${trNum(later.n)} teklifin toplamı ${tl(later.value)}. Müşterileri tek tek arayıp tekliflerimi güncel fiyatla yenileyeceğim.` });
  const single = buyers.filter(f => f.okN === 1);
  if (single.length >= 5) plan.push({ title: 'Tek siparişte kalan müşteriler', text: `${trNum(single.length)} müşterim bu dönemde yalnız bir kez sipariş verdi, toplamı ${tl(sum(single, f => f.okAmt))}. Bizi tanıyan bu firmaları düzenli arayıp ikinci siparişi almayı hedefliyorum.` });

  // Sıradaki yıl: yıl raporunda "2027 için"
  const planTitle = period.kind === 'year' ? `${period.year + 1} önerilerim` : 'Önümüzdeki dönem için önerilerim';
  const late = prev ? ([['tahsilat', minDate(cols)], ['harcama', minDate(exps)]] as [string, string][]).filter(([, d]) => d < '9999' && d > prev!.from && d <= prev!.to && prev!.from <= first) : [];
  const notes = [
    'Satış, bu dönemde verilip müşterinin onayladığı tekliflerin KDV dahil tutarıdır; teklifin veriliş tarihine göre aylara yazılır.',
    ...(cancelled.length ? [`İptal edilen ${trNum(cancelled.length)} teklif (${tl(sum(cancelled, val))}) bu rapordaki sayılara ve tutarlara girmez.`] : []),
    "Dövizli teklifler onaylandıkları günün, onaylanmayanlar verildikleri günün TCMB kuruyla TL'ye çevrilir; sonradan değişmez.",
    'Satış oranı tutara göredir: onaylanan tekliflerin tutarı, verilen bütün tekliflerin tutarına bölünür.',
    'Tahsilat, dönemde müşterilerden alınan bütün ödemelerdir (iade hariç); önceki dönemin alacağını ve teklifsiz satışları da içerebilir, bu yüzden satışla birebir karşılaştırılmaz.',
    ...(prev ? [`Geçen yılla karşılaştırma uygulamadaki ilk teklifin tarihinden başlar: ${trDate(prev.from)} – ${trDate(prev.to)} ile ${trDate(prev.curFrom)} – ${trDate(prev.curTo)}.${late.length ? ` Geçen yılın ${late.map(([n, d]) => `ilk ${n} kaydı ${trDate(d)}`).join(', ')}.` : ''}`] : []),
    ...(products.itemN < cur.okN ? [`Ürün sıralaması kalemleri kayıtlı ${trNum(products.itemN)} onaylı tekliften hesaplandı (toplam ${trNum(cur.okN)}).`] : []),
  ];

  return { ...pr, period, cur, months, prev, firms, buyers, hidden, fresh, won, cities, cityRates, sizes, products, open, ages: ages.filter(a => a.n), methods, categories, goal, best, winAmt, headline, summary, plan, base, planTitle, notes,
    lists: { quotes: qs.map(x => x.q), collections: cs, expenses: es }, amountOf: val, first };
}
export type SalesReport = ReturnType<typeof buildSalesReport>;

/** Karşılaştırma tablosu satırları (ekran ve PDF): gösterge, geçen yıl, bu yıl, değişim, iyi mi */
export function compareRows(p: NonNullable<SalesReport['prev']>): { label: string; a: string; b: string; d: string; good: boolean | null }[] {
  const row = (label: string, a: number, b: number, f: (v: number) => string, up: boolean | null = true) => ({ label, a: f(a), b: f(b), d: deltaShort(b, a), good: up === null || a === b || !(a > 0) ? null : (b > a) === up });
  const n = (v: number) => trNum(v), { a, b } = p;
  const wa = winRate(a), wb = winRate(b), pts = Math.round(wb * 1000) / 10 - Math.round(wa * 1000) / 10, one = (v: number) => `%${trNum(v * 100, { maximumFractionDigits: 1 })}`;
  return [
    row('Onaylanan satış', a.okAmt, b.okAmt, tl),
    row('Satışa dönen teklif', a.okN, b.okN, n),
    { label: 'Satış oranı', a: one(wa), b: one(wb), d: `${pts >= 0 ? '+' : '−'}${trNum(Math.abs(pts), { maximumFractionDigits: 1 })} puan`, good: pts === 0 ? null : pts > 0 },
    row('Verilen teklif', a.n, b.n, n),
    row('Verilen teklif tutarı', a.amt, b.amt, tl),
    row('Ortalama satış (teklif başına)', ratio(a.okAmt, a.okN), ratio(b.okAmt, b.okN), tl),
    row('Tahsilat', a.col, b.col, tl),
    row('Saha harcaması', a.exp, b.exp, tl, null),
  ];
}
