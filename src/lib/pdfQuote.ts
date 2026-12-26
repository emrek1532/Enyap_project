/**
 * Muhasebe programının "FİYAT TEKLİFİ" PDF'ini okuyup teklife çevirir:
 * firma, teklif no, tarih, vade, teklifi veren, kalemler (miktar / birim / fiyat / iskonto / döviz) ve genel toplamlar.
 */
import { Quote, QuoteItem } from '../types';
import { Material, foldTr, searchMaterials } from './materials';
import { supabase } from './supabase';
import { PdfQuote, aiRowsToItems, fixGlyphs, layoutLines, readOwnPdf, readPdfLines } from './pdfParse';
import { revBase, revOf } from './quoteRules';

export type { PdfQuote } from './pdfParse';
export { parseQuoteLines, titleTr, trNum } from './pdfParse';

/** PDF belgesini açar (işi bitince `loadingTask.destroy()` ile kapatılmalı) */
export async function openPdf(data: ArrayBuffer) {
  // legacy: eski iPad / telefon tarayıcılarında da çalışan derleme
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (typeof window !== 'undefined' && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  }
  return pdfjs.getDocument({
    data: new Uint8Array(data),
    cMapUrl: '/pdfjs/cmaps/', cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
  }).promise;
}

/** PDF'i sayfa sayfa satırlara ayırır (aynı yükseklikteki metinler soldan sağa birleştirilir) */
export async function pdfPages(data: ArrayBuffer): Promise<string[][]> {
  return (await pdfPagesWithItems(data)).map(p => p.lines);
}

/** Sayfa satırları + konumlu yazı parçaları (fiyat listelerinde tablo tablo okumak için) */
export async function pdfPagesWithItems(data: ArrayBuffer): Promise<{ lines: string[]; items: { s: string; x: number; y: number; w: number; h: number }[] }[]> {
  const doc = await openPdf(data);
  const pages: { lines: string[]; items: { s: string; x: number; y: number; w: number; h: number }[] }[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items = (content.items as any[])
        .map(it => ({ s: fixGlyphs(String(it.str ?? '')), x: it.transform[4] as number, y: it.transform[5] as number, h: Math.abs(it.transform[3] as number) || 8, w: Number(it.width) || 0 }))
        .filter(it => it.s.trim());
      pages.push({ lines: layoutLines(items, page.view?.[2] ?? 595), items });
      page.cleanup();
    }
  } finally {
    doc.loadingTask.destroy();
  }
  return pages;
}

/** PDF'i satırlara ayırır (tüm sayfalar art arda) */
export async function pdfLines(data: ArrayBuffer): Promise<string[]> {
  return (await pdfPages(data)).flat();
}

/**
 * Mikro bazı adları çift boşlukla yazar; pdf.js yazı okurken bunu teke indirir. Sayfanın çizim komutlarında boşluklar
 * durduğu için oradan alınır (`printName`: yalnız resmi teklif çıktısında kullanılır, ad tek boşluklu kalır).
 */
async function addWrittenNames(file: File, q: PdfQuote): Promise<void> {
  const doc = await openPdf(await file.arrayBuffer());
  try {
    const { OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const written = new Map<string, string>();
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const ops = await page.getOperatorList();
      ops.fnArray.forEach((fn: number, i: number) => {
        if (fn !== OPS.showText) return;
        const s = fixGlyphs((ops.argsArray[i][0] as any[]).map(g => (g && typeof g === 'object' ? g.unicode || '' : '')).join('')).trim();
        if (/\s{2}/.test(s)) written.set(s.replace(/\s+/g, ' '), s);
      });
      page.cleanup();
    }
    for (const it of q.items) { const w = written.get(it.productName.replace(/\s+/g, ' ').trim()); if (w) it.printName = w; }
  } finally {
    doc.loadingTask.destroy();
  }
}

/**
 * PDF'i okur. Kalem satırları kurallı okunamazsa (farklı PDF düzeni) metin sunucudaki
 * yapay zekaya gönderilir; o da kalemleri çıkarır. Okunamayan PDF metni tanı için kaydedilir.
 */
export async function readQuotePdf(file: File, opts: { ai?: boolean } = {}): Promise<PdfQuote> {
  // Sistemin kendi çıktısı da Mikro PDF'iyle aynı kuralla satırlardan okunur (eski resim çıktıda satır yoktur)
  const doc = await openPdf(await file.arrayBuffer());
  const info = await doc.getMetadata().then(m => m.info, () => null).finally(() => doc.loadingTask.destroy());
  const own = readOwnPdf(info, file.name);
  const lines = await pdfLines(await file.arrayBuffer());
  const q = readPdfLines(lines, own, file.name);
  if (q.items.length) await addWrittenNames(file, q).catch(() => undefined);
  if (opts.ai !== false) logPdfRead(file, q, lines.length);
  if (q.items.length || own || opts.ai === false || !lines.length) return q;

  logUnreadPdf(file.name, lines);
  try {
    const ai = await aiPdfItems(lines);
    if (ai.length) {
      q.items = ai;
      q.viaAi = true;
      q.warnings = q.warnings.filter(w => w !== 'Kalem bulunamadı');
      q.warnings.push('kalemler yapay zekayla okundu, lütfen kontrol edin');
    }
  } catch (e) {
    q.warnings.push(`yapay zeka okuyamadı: ${String((e as Error)?.message || e).slice(0, 120)}`);
  }
  return q;
}

/** PDF'in sistemdeki teklifi: numara birebir; sistem çıktısında yoksa revize eki atılarak da aranır */
export function findPdfQuote(pdf: PdfQuote, quotes: Quote[]): Quote | undefined {
  const up = (s?: string | null) => (s || '').trim().toLocaleUpperCase('tr');
  if (!pdf.quoteNumber) return undefined;
  return quotes.find(q => up(q.quoteNumber) === up(pdf.quoteNumber))
    || (pdf.own ? quotes.filter(q => up(revBase(q.quoteNumber)) === up(pdf.own!.no)).sort((a, b) => revOf(b.quoteNumber) - revOf(a.quoteNumber))[0] : undefined);
}

/** Eski sistem çıktısının OCR sonucu (tanı için: telefonda okunamazsa nedeni kayıtta görünsün) */
export function logOcrRead(no: string, result: string) {
  supabase.from('activities').insert({
    id: `diag-ocr-${Date.now()}`, action: 'PDF OCR (tanı)', description: `v${__APP_VERSION__} · ${no} · ${result}\n${navigator.userAgent}`.slice(0, 2000),
    author: 'isparta', timestamp: new Date().toISOString(), badge_color: 'slate',
  }).then(() => undefined, () => undefined);
}

/** Her PDF okumasının kısa özeti (tanı için) */
function logPdfRead(file: File, q: PdfQuote, lineCount: number) {
  supabase.from('activities').insert({
    id: `diag-read-${Date.now()}`, action: 'PDF okundu (tanı)',
    description: `v${__APP_VERSION__} · ${file.name} · ${file.size} bayt · ${lineCount} satır · no=${q.quoteNumber} · ${q.items.length} kalem · ${q.warnings.join(', ')}`.slice(0, 2000),
    author: 'isparta', timestamp: new Date().toISOString(), badge_color: 'slate',
  }).then(() => undefined, () => undefined);
}

/**
 * PDF'ten doldurulan teklif, PDF'teki kalemlerden azıyla kaydedilirse tanı kaydı (kaybolan kalemin kökünü bulmak için).
 * Kullanıcı kalemi bilerek silmiş de olabilir; kayıt yalnızca hangi kalemlerin eksik olduğunu yazar.
 */
export function logPdfItemLoss(quoteNo: string, read: string[], saved: string[]) {
  const left = [...saved];
  const lost = read.filter(n => { const k = left.indexOf(n); if (k < 0) return true; left.splice(k, 1); return false; });
  if (!lost.length) return;
  supabase.from('activities').insert({
    id: `diag-loss-${Date.now()}`, action: 'PDF kalemi eksik kaydedildi (tanı)',
    description: `no=${quoteNo} · PDF ${read.length} kalem, kaydedilen ${saved.length} · eksik: ${lost.join(' | ')}`.slice(0, 2000),
    author: 'isparta', timestamp: new Date().toISOString(), badge_color: 'slate',
  }).then(() => undefined, () => undefined);
}

/** Okunamayan PDF'in metnini tanı için kaydeder (okuyucuyu bu formata göre düzeltebilmek için) */
function logUnreadPdf(name: string, lines: string[]) {
  const id = `diag-pdf-${Date.now()}`;
  supabase.from('activities').insert({
    id, action: 'PDF okunamadı (tanı)', description: `${name}\n${lines.join('\n')}`.slice(0, 20000),
    author: 'isparta', timestamp: new Date().toISOString(), badge_color: 'slate',
  }).then(() => undefined, () => undefined);
}

async function aiPdfItems(lines: string[]): Promise<QuoteItem[]> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const res = await fetch('/api/ai/pdf', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ text: lines.join('\n').slice(0, 30000) }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
  return aiRowsToItems(Array.isArray(body?.items) ? body.items : []);
}

export const GENERIC = new Set(['ltd', 'sti', 'san', 'tic', 'ins', 'insaat', 'taah', 'muh', 've', 'as', 'sirketi', 'limited', 'sanayi', 'ticaret',
  'imalat', 'tes', 'sihhi', 'muhendislik', 'enerji', 'yapi', 'mekanik', 'isi', 'dogal', 'gaz', 'dogalgaz']);
const toks = (s: string) => foldTr(s).split(/[^a-z0-9]+/).filter(t => t.length >= 3);

/** PDF'teki resmi unvanı ("MURAT DOĞAL GAZ SIHHİ TES…") sistemdeki kısa müşteri adına ("Murat Doğalgaz") eşler */
export function matchCustomer(pdfName: string, names: string[]): string | null {
  const flat = (s: string) => foldTr(s).replace(/[^a-z0-9]/g, '');
  const pf = flat(pdfName);
  const pt = toks(pdfName);
  let best: string | null = null, bestScore = 0;
  for (const n of names) {
    const nf = flat(n);
    let sc = 0;
    if (nf.length >= 5 && pf.startsWith(nf)) sc = 100 + nf.length;
    else {
      const nt = toks(n);
      const key = nt.filter(t => !GENERIC.has(t));
      if (!key.length) continue;
      // Ayırt edici kelimelerin hepsi unvanda geçmeli ("Tavsan Makine" ↔ "TAVSAN MAKİNE İMALAT…")
      const hit = (t: string) => pt.some(p => p.slice(0, 4) === t.slice(0, 4));
      if (!key.every(hit)) continue;
      sc = key.reduce((a, t) => a + t.length, 0) + nt.filter(hit).length;
      if (!hit(nt[0])) sc -= 5; // ilk kelime tutmuyorsa zayıf
    }
    if (sc > bestScore) { bestScore = sc; best = n; }
  }
  return bestScore >= 5 ? best : null;
}



/** Kod bulunamadıysa neden: katalogda aynı adlı birden çok kart var ve hangisi olduğu ayırt edilemedi */
export interface CatalogHit { code?: string; /** Aynı adlı kart sayısı (ayırt edilemediyse) */ dupes?: number }

/**
 * Aynı adlı birden çok kart (Mikro'da çift kayıt ya da adı eksik ürün) varsa hangisi:
 * 1) fiyatı ya da stoku olan tek kart, 2) yoksa (o kartlar arasında) tekliflerde en son kullanılan;
 * hiçbiri ayırt etmiyorsa kod boş kalır. Teklifler cihazdakilerden, ek istek yok.
 */
function pickDuplicate(ms: Material[], quotes: Pick<Quote, 'createdAt' | 'items'>[]): string | undefined {
  const live = ms.filter(m => m.price > 0 || (m.stock ?? 0) !== 0);
  if (live.length === 1) return live[0].code;
  const pool = new Set((live.length ? live : ms).map(m => m.code));
  const last = new Map<string, string>();
  for (const q of quotes) for (const it of q.items || []) {
    if (it.code && pool.has(it.code) && (q.createdAt || '') > (last.get(it.code) || '')) last.set(it.code, q.createdAt || '');
  }
  const used = [...last].sort((a, b) => b[1].localeCompare(a[1]));
  return used.length && (used.length === 1 || used[0][1] !== used[1][1]) ? used[0][0] : undefined;
}

/** Katalogda adı birebir aynı olan malzemenin kodunu bulur (yanlış kod yazmamak için sadece tam eşleşme).
 *  Bağlantı hatasında hata verir: iskonto kontrolü "listede yok" sanıp uyarısız geçmesin */
export async function catalogLookup(name: string, quotes: Pick<Quote, 'createdAt' | 'items'>[] = []): Promise<CatalogHit> {
  // Parantez çevresindeki boşluk farkı ("( KOLİ 25 )" / "(KOLİ 25)") aynı ad sayılır
  const norm = (s: string) => foldTr(s).replace(/\s+/g, ' ').replace(/\s*([()])\s*/g, '$1').trim();
  const target = norm(name);
  const find = async (q: string): Promise<CatalogHit | null> => {
    const ms = (await searchMaterials(q, { limit: 50, field: 'name' })).items.filter(m => norm(m.name) === target);
    if (!ms.length) return null;
    if (ms.length === 1) return { code: ms[0].code };
    const code = pickDuplicate(ms, quotes);
    return code ? { code } : { dupes: ms.length };
  };
  // Önce adın tamamıyla (ölçü dahil) ara: aynı ürünün tüm ölçüleri (ör. 86 uzun trifonlu kelepçe) ilk sonuçlara sığmayabilir
  const full = await find(name.replace(/[()]/g, ' '));
  if (full) return full;
  const words = target.split(/[\s()]+/).filter(w => w.length >= 3).sort((a, b) => b.length - a.length).slice(0, 3);
  return (words.length && (await find(words.join(' ')))) || {};
}

export async function catalogCode(name: string, quotes: Pick<Quote, 'createdAt' | 'items'>[] = []): Promise<string | undefined> {
  return (await catalogLookup(name, quotes).catch((): CatalogHit => ({}))).code;
}

