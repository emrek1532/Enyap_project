/**
 * Mikro "FİYAT TEKLİFİ" PDF'inin metninden teklif çıkarır (tarayıcıya bağımlı değil):
 * uygulamadaki "PDF'ten doldur" ve Worker'daki Kestirme yüklemesi (/api/inbox/quote-pdf) aynı kodu kullanır.
 */
import type { Currency } from './money';
import type { QuoteItem } from '../types';

export interface PdfQuote {
  fileName: string;
  quoteNumber: string | null;
  customerName: string | null;
  city: string | null;
  date: string | null;          // YYYY-AA-GG
  paymentTerm: string | null;   // "90 GÜN", "PEŞİN"…
  preparedBy: string | null;
  items: QuoteItem[];
  totals: { USD: number; EUR: number; TRY: number } | null;
  /** Telefon (Tel: satırı) */
  phone?: string | null;
  /** Faks (Faks: satırı) */
  fax?: string | null;
  /** İskonto sonrası KDV hariç ara toplam ve KDV (para birimine göre) */
  netTotals?: { USD: number; EUR: number; TRY: number } | null;
  vat?: { USD: number; EUR: number; TRY: number } | null;
  /** Sayfada yazan satır net tutarları (kalemlerle aynı sırada) */
  lineTotals?: (number | null)[];
  warnings: string[];
  /** Kalemler yapay zekayla mı okundu */
  viaAi?: boolean;
  /** Sistemin kendi "Resmi Teklif" çıktısı: taban teklif no ve revize sırası */
  own?: { no: string; rev: number };
}

/** "1.234,56" → 1234.56 */
export const trNum = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'));

const UNIT: Record<string, QuoteItem['unit']> = {
  ADET: 'Adet', AD: 'Adet', MT: 'Metre', METRE: 'Metre', M: 'Metre', KG: 'Kg', TAKIM: 'Takım', TK: 'Takım',
  PAKET: 'Paket', PK: 'Paket', SET: 'Set',
};
const CUR: Record<string, Currency> = { TL: 'TRY', TRY: 'TRY', USD: 'USD', EUR: 'EUR', EURO: 'EUR' };

const NUM = String.raw`\d[\d.]*,\d+`;
// 1 ) ÜRÜN ADI   500,00 ADET   23,00   28 0,00   16,56 TL   8.280,00 TL
const CURS = String.raw`(TL|TRY|USD|EUR|EURO)`;
interface Row { no: number; name: string; qty: number; unit: string; price: number; netUnit: number | null; total: number | null; cur: string; disc: number | null; discs: number[] }

/**
 * Kalem satırını sağdan sola okur (sütun düzeni farklı PDF'lere dayanıklı):
 * "1 ) ÜRÜN ADI  500,00 ADET  23,00  28 0,00  16,56 TL  8.280,00 TL" — iskonto sütunu boş da olabilir.
 */
function parseRow(raw: string): Row | null {
  const line = raw.replace(/\s+/g, ' ').trim();
  const head = /^(\d+)\s*\)\s*(.*)$/.exec(line);
  if (!head) return null;
  let rest = head[2];
  const tail = new RegExp(String.raw`\s(${NUM})\s*${CURS}\s*$`);
  const t1 = tail.exec(rest);
  if (!t1) return null;
  rest = rest.slice(0, t1.index);
  const t2 = tail.exec(rest);
  if (t2) rest = rest.slice(0, t2.index);
  // Miktar + birim + birim fiyat (+ iskontolar)
  // Ürün adı bazı PDF'lerde rakamların bir alt satırında yazılır: ad boş olabilir
  const mid = new RegExp(String.raw`^(?:(.+?)\s)?(${NUM})\s+([A-Za-zÇĞİÖŞÜçğıöşü.]{1,8})\s+(${NUM})((?:\s+\d+(?:,\d+)?)*)\s*$`).exec(rest.trim());
  if (!mid) return null;
  const discs = mid[5].trim().split(/\s+/).filter(Boolean).map(trNum);
  return {
    no: Number(head[1]),
    name: (mid[1] || '').trim(),
    qty: trNum(mid[2]),
    unit: mid[3],
    price: trNum(mid[4]),
    netUnit: t2 ? trNum(t2[1]) : null,
    total: trNum(t1[1]),
    cur: (t2 ? t2[2] : t1[2]).toUpperCase(),
    disc: discs.length ? 100 * (1 - discs.reduce((k, d) => k * (1 - d / 100), 1)) : null,
    discs,
  };
}

/** PDF satırlarından teklifi çıkarır (satırlar soldan sağa birleştirilmiş metinlerdir) */
export function parseQuoteLines(rawLines: string[], fileName = ''): PdfQuote {
  // Mikro bazen sıra numarasının ")" işaretini ayrı satıra koyar: ")" + "14 21/2\" KEP..." → "14 ) 21/2\" KEP..."
  const lines = rawLines.map((l, i) => (/^\s*\d+\s+\S/.test(l) && !/^\s*\d+\s*\)/.test(l) && /^\s*\)\s*$/.test(rawLines[i - 1] || '')
    ? l.replace(/^(\s*\d+)/, '$1 )') : l)).filter(l => !/^\s*\)\s*$/.test(l));
  const warnings: string[] = [];
  const all = lines.join('\n');
  const pick = (re: RegExp) => re.exec(all)?.[1]?.replace(/^[\s:]+/, '').trim() || null;

  const quoteNumber = pick(/Teklif\s*No\s*:?\s*([A-Z0-9-]+)/i);
  const customerName = pick(/Firma\s*:\s*(.+?)\s+Teklif\s*No/) || pick(/Firma\s*:\s*(.+)$/m);
  const cityRaw = pick(/Şehir\s*:\s*(.+?)(?:\s+Vade|\s+Teklif|$)/m);
  const dateRaw = pick(/Teklif\s*Tarihi\s*:?\s*(\d{2}[./]\d{2}[./]\d{4})/i);
  const vade = pick(/Vade\s*Tarihi\s*:?\s*(\d+\s*G[üu]n|PE[ŞS][İI]N|KRED[İI]\s*KARTI)/i);

  // Teklifi veren: "Teklif Veren" satırından sonraki ilk dolu satırın baş kısmı
  let preparedBy: string | null = null;
  const tvIdx = lines.findIndex(l => /Teklif\s*Veren/i.test(l));
  if (tvIdx >= 0) {
    for (const l of lines.slice(tvIdx + 1, tvIdx + 4)) {
      const name = l.replace(/(Ara\s*Toplam|Toplam\s*[İI]skonto|KDV|G\.?\s*TOPLAM).*$/i, '').trim();
      if (name && /\p{L}{2,}/u.test(name) && !/\d/.test(name)) { preparedBy = titleTr(name); break; }
    }
  }

  // Genel toplam (son sayfadaki): USD EUR TL
  let totals: PdfQuote['totals'] = null;
  const gt = [...all.matchAll(new RegExp(String.raw`G\.?\s*TOPLAM\s+(${NUM})\s+(${NUM})\s+(${NUM})`, 'gi'))].pop();
  if (gt) totals = { USD: trNum(gt[1]), EUR: trNum(gt[2]), TRY: trNum(gt[3]) };
  // Alt toplam satırları (USD EUR TL): ikinci "Ara Toplam" iskonto sonrası, sonra KDV
  const triple = (label: string) => {
    const all3 = [...all.matchAll(new RegExp(String.raw`(?:^|\s)${label}\s+(${NUM})\s+(${NUM})\s+(${NUM})`, 'gm'))];
    const m = all3.pop();
    return m ? { USD: trNum(m[1]), EUR: trNum(m[2]), TRY: trNum(m[3]) } : null;
  };
  const netTotals = triple(String.raw`Ara\s*Toplam`);
  const vat = triple('KDV');
  const telNo = (re: RegExp) => { const v = pick(re); return v && v.replace(/\D/g, '').length >= 7 ? v.replace(/\s+/g, ' ').trim() : null; };
  const phone = telNo(/Tel[ \t]*:?[ \t]*([\d()+][\d \t()+-]{6,}\d)/);
  const fax = telNo(/Faks[ \t]*:?[ \t]*([\d()+][\d \t()+-]{6,}\d)/);

  const items: QuoteItem[] = [];
  const seen = new Set<number>();
  const totalOf = new Map<string, number | null>();
  const isRowStart = (l?: string) => !!l && /^\s*\d+\s*\)/.test(l);
  // Kalem dışı satırlar (başlık, toplam, dipnot): ad satırı sanılmasın
  const isOther = (l?: string) => !l || /(S\.\s*No|Ürün\s*Tanımı|TOPLAM|Toplam|KDV|FİRMA|ONAY|Teklif\s*Veren|GEÇERLİDİR|Sayfa\s+\d|FİYAT TEKLİFİ)/.test(l);
  const used = new Set<number>();
  for (let li = 0; li < lines.length; li++) {
    if (used.has(li)) continue;
    // Uzun ürün adı iki satıra bölünmüşse sonraki satırla birlikte dene
    let r = parseRow(lines[li]);
    if (!r && isRowStart(lines[li]) && lines[li + 1] && !isRowStart(lines[li + 1])) {
      r = parseRow(`${lines[li]} ${lines[li + 1]}`);
      if (r) used.add(li + 1);
    }
    if (!r) continue;
    if (!r.name) {
      // Ad rakamların altındaki (ya da üstündeki) satırda
      if (!isRowStart(lines[li + 1]) && !isOther(lines[li + 1])) { r.name = lines[li + 1].replace(/\s+/g, ' ').trim(); used.add(li + 1); }
      else if (li > 0 && !used.has(li - 1) && !isRowStart(lines[li - 1]) && !isOther(lines[li - 1])) r.name = lines[li - 1].replace(/\s+/g, ' ').trim();
      if (!r.name) r.name = `Kalem ${r.no}`;
    }
    const no = r.no;
    if (seen.has(no)) continue;
    seen.add(no);
    const quantity = r.qty;
    const unitPrice = r.price;
    const netUnit = r.netUnit ?? (r.total !== null && quantity > 0 ? r.total / quantity : null);
    const currency = CUR[r.cur] || 'TRY';
    // İskonto: en sağlamı net fiyattan hesaplamak; yoksa iskonto sütunlarından
    // İskonto: PDF'teki İsk.% sütunu esas alınır (Mikro net tutarı bununla hesaplar). Net birim fiyattan
    // geri hesaplamak yuvarlama yüzünden %45 yerine %45,03 gibi sonuç verip toplamı kaydırıyordu.
    const fromNet = unitPrice > 0 && netUnit !== null ? (1 - netUnit / unitPrice) * 100 : null;
    const colDisc = r.disc !== null && r.disc >= 0 && r.disc <= 100 ? Math.round(r.disc * 100) / 100 : null;
    let discount: number;
    if (colDisc !== null && (fromNet === null || Math.abs(colDisc - fromNet) < 0.5
      || (r.total !== null && Math.abs(quantity * unitPrice * (1 - colDisc / 100) - r.total)
        // Fiyat PDF'te 2 haneye yuvarlı: 0,073 "0,07" yazar, 300 adette 0,54 fark eder (69787'de %40 yerine %42,86 okunuyordu)
        < Math.max(0.05, r.total * 0.0005, quantity * 0.005 * (1 - colDisc / 100) + 0.005)))) {
      discount = colDisc;
    } else if (fromNet !== null) {
      // Sütun yoksa: tam sayıya çok yakınsa tam sayı kabul edilir
      discount = Math.abs(fromNet - Math.round(fromNet)) < 0.1 ? Math.round(fromNet) : Math.round(fromNet * 100) / 100;
    } else discount = 0;
    if (!(discount >= 0 && discount <= 100)) discount = 0;
    // Mikro birim fiyatı ekranda 2 haneli gösterir ama hesapta daha çok hane kullanır (304,80 → 304,8019).
    // Net tutar PDF'te varsa birim fiyat ondan geri hesaplanır ki satır ve teklif toplamı kuruşu kuruşuna tutsun.
    let unitPriceExact = unitPrice;
    if (r.total !== null && quantity > 0 && discount < 100) {
      const back = r.total / (quantity * (1 - discount / 100));
      if (Math.abs(back - unitPrice) < Math.max(0.01, unitPrice * 0.001)
        && Math.abs(Math.round(quantity * unitPrice * (1 - discount / 100) * 100) / 100 - r.total) >= 0.005) {
        unitPriceExact = Math.round(back * 10000) / 10000;
      }
    }
    const net = quantity * unitPriceExact * (1 - discount / 100);
    const id = `it-pdf-${Date.now()}-${no}`;
    totalOf.set(id, r.total);
    items.push({
      id,
      productName: r.name,
      quantity,
      unit: UNIT[r.unit.toLocaleUpperCase('tr').replace(/\.$/, '')] || 'Adet',
      unitPrice: unitPriceExact,
      discount,
      ...(r.discs.length === 2 && r.discs[0] > 0 && r.discs[1] > 0 && discount === colDisc ? { printDisc: [r.discs[0], r.discs[1]] as [number, number] } : {}),
      vatRate: 20,
      totalPrice: Math.round(net * 1.2 * 100) / 100,
      currency,
    });
  }
  items.sort((a, b) => Number(a.id.split('-').pop()) - Number(b.id.split('-').pop()));

  // Satır numaralarında boşluk varsa okunamayan satır var demektir
  const maxNo = Math.max(0, ...seen);
  if (maxNo > items.length) warnings.push(`${maxNo - items.length} kalem okunamadı`);
  if (!quoteNumber) warnings.push('Teklif no bulunamadı');
  if (!items.length) warnings.push('Kalem bulunamadı');

  let date: string | null = null;
  if (dateRaw) { const [d, mo, y] = dateRaw.split(/[./]/); date = `${y}-${mo}-${d}`; }
  let paymentTerm: string | null = null;
  if (vade) {
    const v = vade.toLocaleUpperCase('tr').replace(/\s+/g, ' ');
    const g = /(\d+)\s*G[ÜU]N/.exec(v);
    paymentTerm = g ? `${g[1]} GÜN` : v.startsWith('PE') ? 'PEŞİN' : 'KREDİ KARTI';
  }

  return {
    fileName,
    quoteNumber,
    customerName,
    city: cityRaw ? titleTr(cityRaw) : null,
    date,
    paymentTerm,
    preparedBy,
    items,
    totals,
    phone,
    fax,
    netTotals,
    vat,
    lineTotals: items.map(it => totalOf.get(it.id) ?? null),
    warnings,
  };
}

/** Bazı PDF yazı tiplerinde "i" harfi kontrol karakteri (U+001E) olarak gelir: "l\u001eder" → "lider" */
export const fixGlyphs = (s: string) => s.replace(/\u001e/g, 'i').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/g, '');

export type TItem = { s: string; x: number; y: number; h: number };

/** Aynı satırdakileri (yakın y) birleştirir; yukarıdan aşağı, soldan sağa */
function rowsOf(items: TItem[]): string[] {
  const sorted = [...items].sort((a, b) => b.y - a.y);
  const rows: { y: number; tol: number; parts: TItem[] }[] = [];
  for (const it of sorted) {
    const tol = Math.max(2.5, it.h * 0.45);
    const row = rows.find(r => Math.abs(r.y - it.y) < Math.max(tol, r.tol));
    if (row) row.parts.push(it);
    else rows.push({ y: it.y, tol, parts: [it] });
  }
  return rows.map(r => r.parts.sort((a, b) => a.x - b.x).map(p => p.s.trim()).join('  '));
}

/**
 * Sayfayı satırlara çevirir. Fiyat listelerindeki yan yana iki (veya daha çok) tablo sütunu ayrı okunur:
 * "KOD" başlıklarının yatay konumlarından sütunlar bulunur, her sütun kendi içinde yukarıdan aşağı yazılır.
 * Böylece sağ ve sol tablodaki kalemler / grup adları birbirine karışmaz.
 */
export function layoutLines(items: TItem[], pageWidth: number): string[] {
  const heads = items.filter(it => /^\s*KOD\b/i.test(it.s)).map(it => it.x).sort((a, b) => a - b);
  const starts: number[] = [];
  for (const x of heads) if (!starts.length || x - starts[starts.length - 1] > pageWidth * 0.25) starts.push(x);
  if (starts.length < 2) return rowsOf(items);
  const margin = Math.min(25, pageWidth * 0.04);
  const cols: TItem[][] = starts.map(() => []);
  for (const it of items) {
    let c = 0;
    for (let i = 0; i < starts.length; i++) if (it.x >= starts[i] - margin) c = i;
    cols[c].push(it);
  }
  return cols.flatMap(rowsOf);
}

export const titleTr = (s: string) =>
  s.toLocaleLowerCase('tr').replace(/(^|[\s(/-])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase('tr'));

const AI_UNIT = UNIT;

/** Yapay zekânın (Llama) okuduğu kalem satırlarını teklif kalemine çevirir */
export function aiRowsToItems(rows: any[]): QuoteItem[] {
  const num = (v: unknown) => { const x = typeof v === 'string' ? trNum(v) : Number(v); return Number.isFinite(x) ? x : 0; };
  return rows.filter(r => r && String(r.name || '').trim()).map((r, i) => {
    const quantity = num(r.quantity) || 1;
    const unitPrice = num(r.unitPrice);
    const discount = Math.min(100, Math.max(0, num(r.discount)));
    const cur = String(r.currency || '').toUpperCase();
    const currency: Currency = cur === 'USD' ? 'USD' : cur === 'EUR' || cur === 'EURO' ? 'EUR' : 'TRY';
    const unit = AI_UNIT[String(r.unit || '').toLocaleUpperCase('tr').replace(/\.$/, '')] || 'Adet';
    const net = quantity * unitPrice * (1 - discount / 100);
    return {
      id: `it-ai-${Date.now()}-${i}`, productName: String(r.name).trim(), quantity, unit, unitPrice, discount,
      vatRate: 20, totalPrice: Math.round(net * 1.2 * 100) / 100, currency,
    };
  });
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const lineNet = (it: QuoteItem) => r2((it.quantity || 0) * (it.unitPrice || 0) * (1 - (it.discount || 0) / 100));

/** Teklif formundaki kuralla KDV dahil toplamlar (satır net tutarları kuruşa yuvarlanır, KDV ara toplamdan) */
export function quoteTotals(items: QuoteItem[]) {
  const cur: Currency[] = ['TRY', 'USD', 'EUR'];
  const net = Object.fromEntries(cur.map(c => [c, r2(items.filter(it => (it.currency || 'TRY') === c).reduce((a, it) => a + lineNet(it), 0))])) as Record<Currency, number>;
  const vat = Object.fromEntries(cur.map(c => [c, r2(net[c] * 0.2)])) as Record<Currency, number>;
  const gross = Object.fromEntries(cur.map(c => [c, r2(net[c] + vat[c])])) as Record<Currency, number>;
  const used = cur.filter(c => gross[c] > 0);
  const currency: Currency = used.length === 1 ? used[0] : 'TRY';
  return { net, vat, gross, currency, total: used.length === 1 ? gross[currency] : gross.TRY };
}

/**
 * Kestirme yüklemesinde "kontrol bekliyor" nedenleri: kalem toplamları PDF'teki toplamlarla
 * (1 kuruştan fazla) uyuşmuyorsa ya da bir alan okunamadıysa. Firma/teklif no/tarih/vade kontrolü sunucuda da yapılır.
 */
export function reviewReasons(q: PdfQuote): string[] {
  const out: string[] = [];
  const t = quoteTotals(q.items);
  const lbl: Record<Currency, string> = { TRY: 'TL', USD: 'USD', EUR: 'EUR' };
  const diff = (a: number, b: number) => Math.abs(a - b) > 0.011;
  const f = (n: number) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (!q.items.length) out.push('kalem okunamadı');
  if (q.viaAi) out.push('kalemler yapay zekâyla okundu');
  for (const w of q.warnings) if (/okunamadı/.test(w) && !/Teklif no|Kalem bulunamadı/.test(w)) out.push(w);
  if (!q.totals) out.push('genel toplam okunamadı');
  if (!q.vat) out.push('KDV okunamadı');
  for (const c of ['TRY', 'USD', 'EUR'] as Currency[]) {
    if (q.netTotals && diff(t.net[c], q.netTotals[c])) out.push(`kalem toplamı ${lbl[c]} ${f(t.net[c])} ≠ PDF ${f(q.netTotals[c])}`);
    else if (q.totals && diff(t.gross[c], q.totals[c])) out.push(`genel toplam ${lbl[c]} ${f(t.gross[c])} ≠ PDF ${f(q.totals[c])}`);
    else if (q.vat && diff(t.vat[c], q.vat[c])) out.push(`KDV ${lbl[c]} ${f(t.vat[c])} ≠ PDF ${f(q.vat[c])}`);
  }
  if (q.items.some(it => !(it.quantity > 0) || !(it.unitPrice > 0) || /^Kalem \d+$/.test(it.productName))) out.push('bazı kalemlerde ürün/miktar/fiyat okunamadı');
  return out;
}


/**
 * Sistemin kendi teklif PDF'inde görünen bilgiler "Keywords" alanında da durur: yazılı PDF Mikro'nunki gibi satırlardan
 * okunur, bu veri görünmeyen kısmı tamamlar (`readPdfLines`); resim PDF'te (v1.54.1-1.55.1) tek kaynaktır.
 */
export const OWN_CREATOR = 'Enyap Isı Teklif & Takip';
const EMBED_PREFIX = 'enyap1:';

export interface OwnPdfData {
  no: string; rev: number; customer: string; phone?: string; date?: string; term?: string; by?: string;
  items: Pick<QuoteItem, 'productName' | 'printName' | 'printDisc' | 'notes' | 'quantity' | 'unit' | 'unitPrice' | 'discount' | 'currency'>[];
}

export function embedQuoteData(d: OwnPdfData): string {
  let bin = '';
  for (const b of new TextEncoder().encode(JSON.stringify(d))) bin += String.fromCharCode(b);
  return EMBED_PREFIX + btoa(bin);
}

/** PDF bilgisinden (getMetadata().info) sistem çıktısını tanır; eski çıktılarda gömülü veri yoktur, `items` boş döner */
export function readOwnPdf(info: any, fileName = ''): PdfQuote | null {
  if (String(info?.Creator || '') !== OWN_CREATOR) return null;
  const base = (no: string, rev: number): PdfQuote => ({
    fileName, quoteNumber: /\d/.test(no) ? no : null, customerName: null, city: null, date: null, paymentTerm: null, preparedBy: null,
    items: [], totals: null, warnings: [], own: { no, rev },
  });
  const kw = String(info?.Keywords || '').trim();
  if (kw.startsWith(EMBED_PREFIX)) {
    try {
      const d: OwnPdfData = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(kw.slice(EMBED_PREFIX.length)), c => c.charCodeAt(0))));
      const items: QuoteItem[] = d.items.map((it, i) => ({
        id: `it-pdf-${Date.now()}-${i + 1}`, productName: String(it.productName || ''), ...(it.printName ? { printName: String(it.printName) } : {}), ...(Array.isArray(it.printDisc) ? { printDisc: [Number(it.printDisc[0]) || 0, Number(it.printDisc[1]) || 0] as [number, number] } : {}), ...(it.notes ? { notes: String(it.notes) } : {}),
        quantity: Number(it.quantity) || 0, unit: it.unit || 'Adet', unitPrice: Number(it.unitPrice) || 0, discount: Number(it.discount) || 0,
        vatRate: 20, currency: it.currency || 'TRY', totalPrice: 0,
      }));
      for (const it of items) it.totalPrice = Math.round(it.quantity * it.unitPrice * (1 - it.discount / 100) * 1.2 * 100) / 100;
      const t = quoteTotals(items);
      return {
        ...base(d.no, d.rev), customerName: d.customer || null, phone: d.phone || null, date: d.date || null,
        paymentTerm: d.term || null, preparedBy: d.by || null, items, totals: t.gross, netTotals: t.net, vat: t.vat,
      };
    } catch { /* bozuk veri: eski çıktı gibi yalnız teklif no */ }
  }
  // Eski çıktılar: konu "Fiyat Teklifi 70383-R1", başlık "… 70383R1 23-12-2026" (revize eki konuda olmayabilir)
  const m = /^Fiyat Teklifi\s+(.+?)(?:\s*[-/ ]\s*R(\d+))?$/i.exec(String(info?.Subject || '').trim());
  if (!m || !/\d/.test(m[1])) return null;
  const rev = m[2] || /\d-?R(\d+)\s+\d{2}-\d{2}-\d{4}$/i.exec(String(info?.Title || '').trim())?.[1];
  return base(m[1], Number(rev || 0));
}

/**
 * PDF satırlarından teklif: Mikro ve sistemin yazılı PDF'i aynı kuralla (`parseQuoteLines`) okunur.
 * Sistem çıktısında gömülü veri, sayfadaki satırı doğruluyorsa yalnız görünmeyen kısmı tamamlar
 * (alt satıra taşan ad, yuvarlanan küsurat, kesilen firma adı); uyuşmayan satırda sayfadaki geçerlidir.
 * Kural kalem bulamazsa (resim PDF) gömülü veri, o da yoksa yalnız teklif no döner.
 */
export function readPdfLines(lines: string[], own: PdfQuote | null, fileName = ''): PdfQuote {
  const q = parseQuoteLines(lines, fileName);
  if (!own) return q;
  if (!q.items.length) return own;
  const flat = (s?: string | null) => (s || '').toLocaleUpperCase('tr').replace(/\s+/g, '');
  const near = (a: number, b: number) => Math.abs(a - b) < 0.011;
  if (own.items.length === q.items.length) {
    q.items = q.items.map((it, i) => {
      const o = own.items[i];
      const same = near(o.quantity, it.quantity) && (o.currency || 'TRY') === it.currency && near(o.unitPrice, it.unitPrice)
        && near(lineNet(o), q.lineTotals?.[i] ?? NaN) && flat(`${o.productName}${o.notes || ''}`).startsWith(flat(it.productName));
      return same ? { ...o, id: it.id } : it;
    });
  }
  if (own.customerName && flat(own.customerName).startsWith(flat(q.customerName))) q.customerName = own.customerName;
  return { ...q, own: own.own };
}
