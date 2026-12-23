/**
 * v1.54.1 öncesi "Resmi Teklif" çıktıları yalnız sayfa resmidir ve içinde gömülü veri yoktur: resimdeki yazı cihazda OCR
 * (tesseract, /ocr/ altından, yalnız gerektiğinde iner) ile okunur. Şablonun ölçüleri bizim olduğu için (PrintableQuoteModal)
 * her kelime sütununa konumuyla (mm) konur; rakamlar satır çarpımı ve sayfadaki toplamlarla sınanır, tutmayan uyarı olur.
 */
import type { PdfQuote } from './pdfParse';
import { parseQuoteLines, trNum } from './pdfParse';
import type { Quote, QuoteItem } from '../types';
import { foldTr } from './materials';
import { openPdf } from './pdfQuote';

/** mm; y = satırın ortası */
export interface OcrWord { s: string; x0: number; x1: number; y: number }

type Col = 'name' | 'qty' | 'unit' | 'price' | 'disc' | 'netUnit' | 'total' | 'cur';
/** Kalem tablosunun sütunları (mm; soldan, sağdan) ve sayı sütununda yazının sağ kenarı. PrintableQuoteModal'daki ölçüler */
const COLS: Record<Col, { x: [number, number]; right?: number }> = {
  qty: { x: [98, 113], right: 111.7 }, price: { x: [122.5, 139.2], right: 138.1 }, disc: { x: [139.6, 147.4], right: 146.1 },
  netUnit: { x: [154.8, 169.3], right: 168.9 }, total: { x: [174.6, 194.9], right: 194.2 },
  unit: { x: [114.2, 125.2] }, cur: { x: [194.9, 202] }, name: { x: [16.3, 103.4] },
};
const HEAD = { firm: [35.4, 124, 33.8, 39], no: [174, 206, 33.8, 39], date: [174, 206, 42.2, 47.4], term: [172.5, 206, 49.2, 54.2], giver: [6.5, 47.5, 223.9, 229] } as const;
const SUMS = { USD: [122, 146], EUR: [148, 172], TL: [174, 206] } as const;

export interface OcrPage {
  cols: Record<Col, OcrWord[]>;
  head: Record<keyof typeof HEAD, string>;
  /** Alt toplam sütunları: Ara Toplam, İskonto, Ara Toplam (net), KDV, G.TOPLAM */
  sums: Record<keyof typeof SUMS, OcrWord[]>;
}

const MONEY = /^\d{1,3}(?:\.\d{3})*,\d{2}$/;
/** "2,00." → "2,00"; para gibi değilse null */
const money = (s: string) => { const t = s.replace(/^[^\d]+|[^\d]+$/g, ''); return MONEY.test(t) ? t : null; };

interface Row { no: number; name: string; qty?: string; unit?: string; price?: string; disc?: string; netUnit?: string; total?: string; cur?: string }

const TOP = 71.2, PITCH = 5.04, ROWS = 28;
const rowOf = (w: OcrWord) => Math.round((w.y - TOP - 1.4) / PITCH);
/** OCR'ın hep aynı şekilde karıştırdığı yazılar: "Ç 100", "0300", "©150" → "Q…"; eğik tırnak; "1 KÖ" → "1 KĞ" */
const cleanName = (n: string) => n.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replace(/^(?:[ÇÖO©]+0?|0)(\s?)(?=\d{2,3}\s)/, 'Q$1').replace(/\bKÖ(?=$|[\s)])/g, 'KĞ').trim();

/** Sütun sütun okunmuş sayfalardan teklif: satırlar şablonun satır aralığıyla kurulur, ortak okuyucu (parseQuoteLines) ile kaleme çevrilir */
export function parseOcrPages(pages: OcrPage[], fileName = ''): PdfQuote {
  const items: Row[] = [];
  const bad: string[] = [];
  for (const page of pages) {
    const grid: Partial<Record<Col, OcrWord[]>>[] = Array.from({ length: ROWS }, () => ({}));
    for (const c of Object.keys(COLS) as Col[]) for (const w of page.cols[c]) {
      const k = rowOf(w);
      if (k >= 0 && k < ROWS) (grid[k][c] ||= []).push(w);
    }
    for (const g of grid) {
      const text = (c: Col) => (g[c] || []).sort((a, b) => a.x0 - b.x0).map(w => w.s).join(' ').trim();
      // Sayı: sağ kenarı sütunun hizasında olan kelime
      const num = (c: Col) => { const w = (g[c] || []).filter(x => Math.abs(x.x1 - COLS[c].right!) < 1.6).pop(); return w ? money(w.s) || undefined : undefined; };
      const row: Row = {
        no: 0, name: text('name'), qty: num('qty'), price: num('price'), netUnit: num('netUnit'), total: num('total'),
        unit: text('unit').replace(/[^\p{L}]/gu, '') || undefined, disc: /^\d{1,3}$/.exec(text('disc'))?.[0],
        // "TL" sık "Tl/TI/1L" okunur; yanlış döviz aşağıda döviz toplamlarına takılır
        cur: /U?SD|US/.test(text('cur').toUpperCase()) ? 'USD' : /EU|UR/.test(text('cur').toUpperCase()) ? 'EUR' : 'TL',
      };
      const prev = items[items.length - 1];
      if (row.qty || row.price || row.total || row.netUnit) { row.no = items.length + 1; items.push(row); }
      // İkinci satıra taşan ürün adı
      else if (prev && /[\p{L}\d]/u.test(row.name)) prev.name = `${prev.name} ${row.name}`;
    }
  }

  const lines: string[] = [];
  const { head } = pages[0], last = pages[pages.length - 1];
  lines.push(`Firma : ${head.firm}  Teklif No : ${head.no}`, `Teklif Tarihi : ${head.date}`, `Vade Tarihi ${head.term}`);
  if (last.head.giver) lines.push('Teklif Veren', last.head.giver);

  // Alt toplamlar: son sayfadaki sütunlar (USD, EUR, TL)
  const sum = (y: number) => (['USD', 'EUR', 'TL'] as const).map(c => { const w = last.sums[c].find(x => Math.abs(x.y - y) < 2.2); return w ? money(w.s) : null; });
  const gross = sum(222.5), net = sum(234.1), vat = sum(240.5), grand = sum(245.8);
  if (net.every(Boolean)) lines.push(`Ara Toplam ${net.join(' ')}`);
  if (vat.every(Boolean)) lines.push(`KDV ${vat.join(' ')}`);
  if (grand.every(Boolean)) lines.push(`G.TOPLAM ${grand.join(' ')}`);

  const sums: Record<string, { gross: number; net: number; slack: number }> = {};
  for (const r of items) {
    if (!r.qty || !r.price || !r.total || !r.name) { bad.push(`${r.no}. kalem tam okunamadı`); if (!r.qty || !r.price || !r.total) continue; }
    const q = trNum(r.qty!), p = trNum(r.price!), t = trNum(r.total!), n = r.netUnit ? trNum(r.netUnit) : null;
    const disc = r.disc === undefined ? null : Number(r.disc);
    // İskonto tutuyorsa sütundan, yuvarlanmışsa (37,5 → 38) net tutardan hesaplanır
    const exact = disc !== null && Math.abs(q * p * (1 - disc / 100) - t) < 0.006;
    // Rakamlar birbirini tutmalı: miktar × fiyat − iskonto = net tutar; ya da miktar × net birim = net tutar ve iskonto yuvarlama payında
    const real = p > 0 && q > 0 ? (1 - t / (q * p)) * 100 : null;
    const fits = n !== null && Math.abs(q * n - t) <= q * 0.0051 + 0.011 && real !== null && disc !== null && Math.abs(real - disc) <= 0.6 + 0.5 / Math.max(p, 0.01);
    if (!exact && !fits) bad.push(`${r.no}. kalemin rakamları kesin okunamadı`);
    const c = r.cur!;
    const s = (sums[c] ||= { gross: 0, net: 0, slack: 0.011 });
    s.gross += Math.round(q * p * 100) / 100; s.net += t; s.slack += q * 0.0051;
    lines.push(`${r.no} ) ${cleanName(r.name) || `Kalem ${r.no}`} ${r.qty} ${r.unit || 'ADET'} ${r.price} ${exact ? `${r.disc} ` : ''}${r.total} ${c}`);
  }
  ['USD', 'EUR', 'TL'].forEach((c, i) => {
    const s = sums[c] || { gross: 0, net: 0, slack: 0.011 };
    if (!net[i] || !gross[i]) bad.push(`${c} toplamı okunamadı`);
    else if (Math.abs(trNum(net[i]!) - s.net) > 0.011 || Math.abs(trNum(gross[i]!) - s.gross) > s.slack) bad.push(`kalemlerin toplamı PDF'teki ${c} toplamını tutmuyor, eksik ya da yanlış okunan (okunamadı) olabilir`);
  });

  const q = parseQuoteLines(lines, fileName);
  q.warnings.push(...bad);
  return q;
}

/** Karışan harf/rakamlar aynı sayılır (O/0, I/l/1, S/5, B/8…); okunan ad bununla sistemdeki aynı ada çevrilir */
const nameKey = (s: string) => foldTr(s).replace(/[^a-z0-9]/g, '').replace(/o/g, '0').replace(/[il]/g, '1').replace(/s/g, '5').replace(/b/g, '8').replace(/z/g, '2');

/** OCR'ın okuduğu adları cihazdaki tekliflerde geçen birebir adlarla düzeltir (ek sorgu yok). Bulunamayan ad sayısı döner */
export function fixOcrNames(items: QuoteItem[], quotes: Pick<Quote, 'items'>[]): number {
  const known = new Map<string, QuoteItem | null>();
  for (const q of quotes) for (const it of q.items || []) {
    const k = nameKey(`${it.productName}${it.notes ? ` ${it.notes}` : ''}`);
    if (!k) continue;
    const old = known.get(k);
    // Aynı anahtara iki farklı ad düşüyorsa hangisi olduğu bilinemez
    if (old === undefined) known.set(k, it);
    else if (old && old.productName.trim() !== it.productName.trim()) known.set(k, null);
  }
  const digits = (t: string) => t.replace(/\D/g, '');
  const near = (name: string): QuoteItem | null => {
    // Rakamları (ölçü) birebir aynı, en çok 2 harfi farklı tek ad
    const k = nameKey(name), d = digits(name);
    let best: QuoteItem | null = null, score = 3, tie = false;
    for (const [key, it] of known) {
      if (!it || Math.abs(key.length - k.length) > 2 || digits(it.productName + (it.notes || '')) !== d) continue;
      const e = editDistance(k, key, score);
      if (e < score) { best = it; score = e; tie = false; } else if (e === score) tie = true;
    }
    return tie || k.length < 10 ? null : best;
  };
  let unknown = 0;
  for (const it of items) {
    const hit = known.get(nameKey(it.productName)) || near(it.productName);
    if (hit) { it.productName = hit.productName; if (hit.notes) it.notes = hit.notes; }
    else unknown++;
  }
  return unknown;
}

/** Harf farkı sayısı; `max`'ı aşınca bırakır */
function editDistance(a: string, b: string, max: number): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...cur) > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Eski sistem çıktısını OCR ile okur */
export async function ocrOwnPdf(file: File, onPage?: (page: number, total: number) => void): Promise<PdfQuote> {
  const [{ createWorker }, doc] = await Promise.all([import('tesseract.js'), file.arrayBuffer().then(openPdf)]);
  const pages: OcrPage[] = [];
  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  try {
    const dir = `${window.location.origin}/ocr`;
    worker = await createWorker('tur', 1, { workerPath: `${dir}/worker.min.js`, workerBlobURL: false, corePath: dir, langPath: dir, cacheMethod: 'none' });
    const w = worker;
    // Bir bölgeyi (mm) ayrı resim olarak büyütüp okur; sayı bölgelerinde yalnız rakam aranır
    const read = async (src: HTMLCanvasElement, [x0, x1, y0, y1]: readonly number[], psm: '6' | '7', digits: boolean): Promise<OcrWord[]> => {
      const px = src.width / 210, zoom = 2, pad = 20;
      const c = document.createElement('canvas');
      c.width = Math.round((x1 - x0) * px * zoom) + pad * 2; c.height = Math.round((y1 - y0) * px * zoom) + pad * 2;
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.imageSmoothingQuality = 'high';
      g.drawImage(src, x0 * px, y0 * px, (x1 - x0) * px, (y1 - y0) * px, pad, pad, (x1 - x0) * px * zoom, (y1 - y0) * px * zoom);
      await w.setParameters({ tessedit_pageseg_mode: psm as never, tessedit_char_whitelist: digits ? '0123456789.,' : '' });
      const { data } = await w.recognize(c);
      c.width = c.height = 0;
      const mm = (v: number) => (v - pad) / zoom / px;
      return data.lines.flatMap(l => l.words.filter(k => /[\p{L}\d]/u.test(k.text) || (!digits && /[()"&+]/.test(k.text)))
        .map(k => ({ s: k.text.trim(), x0: x0 + mm(k.bbox.x0), x1: x0 + mm(k.bbox.x1), y: y0 + mm((l.bbox.y0 + l.bbox.y1) / 2) })));
    };
    const str = (ws: OcrWord[]) => ws.map(k => k.s).join(' ').trim();
    for (let p = 1; p <= doc.numPages; p++) {
      onPage?.(p, doc.numPages);
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 1588 / base.width }); // gömülü resmin kendi çözünürlüğü
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d')!;
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const px = canvas.width / 210;
      const table = [TOP - 1.1, TOP + PITCH * ROWS] as const;
      const cols = {} as OcrPage['cols'];
      for (const c of Object.keys(COLS) as Col[]) {
        const digits = COLS[c].right !== undefined;
        cols[c] = await read(canvas, [...COLS[c].x, ...table], '6', digits);
        // Okunan miktarlar silinir: uzun ürün adının sütununa taşan rakamlar ada karışmasın
        if (c === 'qty') {
          ctx.fillStyle = '#fff';
          for (const k of cols.qty) if (money(k.s) && Math.abs(k.x1 - COLS.qty.right!) < 1.6) ctx.fillRect((k.x0 - 0.2) * px, (k.y - 2) * px, (k.x1 - k.x0 + 0.4) * px, 4 * px);
        }
      }
      // Dar sütunlarda atlanan hücreler tek tek yeniden okunur
      for (const n of new Set(cols.total.map(rowOf))) for (const c of ['qty', 'unit', 'price', 'disc', 'netUnit', 'cur'] as const) {
        if (n < 0 || n >= ROWS || cols[c].some(k => rowOf(k) === n)) continue;
        const y = TOP + n * PITCH;
        cols[c].push(...(await read(canvas, [...COLS[c].x, y - 0.9, y + 3.9], '7', COLS[c].right !== undefined)).map(k => ({ ...k, y: y + 1.4 })));
      }
      const head = {} as OcrPage['head'], sums = {} as OcrPage['sums'];
      for (const h of Object.keys(HEAD) as (keyof typeof HEAD)[]) head[h] = (h === 'giver' ? p === doc.numPages : p === 1) ? str(await read(canvas, HEAD[h], '7', false)) : '';
      for (const c of Object.keys(SUMS) as (keyof typeof SUMS)[]) sums[c] = p === doc.numPages ? await read(canvas, [...SUMS[c], 220, 248], '6', true) : [];
      pages.push({ cols, head, sums });
      canvas.width = canvas.height = 0;
      page.cleanup();
    }
  } finally {
    await worker?.terminate();
    doc.loadingTask.destroy();
  }
  return parseOcrPages(pages, file.name);
}
