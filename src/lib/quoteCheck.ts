/**
 * Mikro teklif kontrolü: PDF'teki kalemleri fiyat listeleri ve geçmiş tekliflerle karşılaştırır.
 *
 * Seviyeler: "red" kritik (iskonto bu firmaya en son verilenden, ilk kez veriliyorsa listeden fazla; ya da geçmiş yokken aynı teklifte markanın
 * çoğundan farklı; kaydederken onay ve sebep istenir), "warn" sarı (diğer fiyat/iskonto uyuşmazlıkları), "info" gri (bilgi: listeye bağlı değil, ilk kez veriliyor).
 *
 * Kurallar (697 teklifin analizinden):
 * - Fiyat: teklifteki birim fiyat güncel liste fiyatıyla karşılaştırılır. Liste güncellenince Mikro'daki fiyatlar bir süre eski kalır
 *   (ya da tersi): aynı markanın birden çok kaleminde fark aynı oransa kalemlere "liste değişmiş" yazılır.
 *   Eski tekliflerdeki fiyatlarla karşılaştırma yalnız listeye bağlı olmayan ürünlerde yapılır (listesi olanda eski fiyat zaten eskidir).
 * - İskonto marka (fiyat listesi) bazındadır: aynı teklifte aynı markanın kalemleri aynı iskontoyu alır (%95). Beklenen iskonto önce bu
 *   firmanın o markada en son aldığı (%63 birebir), ilk kez veriliyorsa liste iskontosu; başka firmalara verilenlere bakılmaz.
 *   Ayrı hafıza tutulmaz; geçmiş teklifler anında okunur (`quote_brand_ref`).
 * - Vade: peşin (PEŞİN / KREDİ KARTI) teklif yalnız peşin tekliflerle, vadeli (GÜN'lü ya da vadesi boş) yalnız vadelilerle karşılaştırılır.
 * - İskonto formda değişince sunucuya gidilmez: okunan liste ve geçmiş bilgisiyle yeniden değerlendirilir (`evaluateCheck`).
 */
import { trNum } from './num';
import { supabase } from './supabase';
import { CatalogHit, PdfQuote, catalogLookup } from './pdfQuote';
import { Quote, QuoteItem } from '../types';

export type CheckLevel = 'ok' | 'info' | 'warn' | 'red';

export interface CheckIssue { level: Exclude<CheckLevel, 'ok'>; text: string; kind?: 'price' | 'discount' | 'nolist' | 'catalog' }

export interface CheckRow {
  item: QuoteItem;
  code?: string;
  /** Kalemin bağlı olduğu fiyat listesi */
  list?: { id: string; name: string; date: string; price: number; currency: string; discount: number };
  issues: CheckIssue[];
  level: CheckLevel;
  /** Bu firmaya son verilen iskonto (listeliyse markada, listesizse aynı üründe; aynı vadede) */
  prev?: { discount: number; quote: string; date: string };
  /** Kurala göre beklenen iskonto ("düzelt" düğmesi bunu yazar) */
  expected?: number;
  /** Aynı ürünün en son verildiği teklif (önce aynı firma) */
  history?: { customer: string; date: string; quoteNumber: string; discount: number; own: boolean; price?: number; currency?: string; /** Aynı vadede geçmiş yoksa diğer vadedeki teklif (yalnız bilgi): 'peşin' / 'vadeli' */ otherTerm?: string };
  /** Hiçbir listeye bağlı değilse: firma listelerinde benzer (bağsız) kalemler */
  suggest?: Suggestion[];
  /** Öneri kabul edilip bağlandıysa: "liste · kalem" */
  linked?: string;
}

export interface Suggestion { id: number; list: string; name: string; price: number; currency: string; discount: number; score: number; /** Liste fiyatı teklifteki birim fiyatla birebir */ priceHit?: boolean }

interface ListHit { list_id: string; price: number; currency: string; our_code: string }

const fmt = (v: number, cur = '') => trNum(v, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (cur ? ` ${cur === 'TRY' ? 'TL' : cur}` : '');
const pct = (v: number) => `%${trNum(v, { maximumFractionDigits: 2 })}`;
const day = (iso: string) => (iso || '').slice(0, 10).split('-').reverse().join('.');
const levelOf = (issues: CheckIssue[]): CheckLevel =>
  (issues.some(x => x.level === 'red') ? 'red' : issues.some(x => x.level === 'warn') ? 'warn' : issues.length ? 'info' : 'ok');
/** Fiyat ve iskontosu karşılaştırılamadı: katalogda ya da fiyat listelerinde yok (gri) */
export const isUnchecked = (r: CheckRow) => r.level === 'info' && r.issues.some(x => x.kind === 'nolist' || x.kind === 'catalog');
/** Önerilen iskontodan farklı mı (düzeltilebilir) */
export const isFixable = (r: CheckRow) => r.expected !== undefined && Math.abs((r.item.discount || 0) - r.expected) >= 0.05;
const priceEq = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.011, b * 0.005);

export async function checkQuote(pdf: Pick<PdfQuote, 'items'>, quotes: Pick<Quote, 'createdAt' | 'items'>[] = []): Promise<CheckRow[]> {
  const found = await Promise.all(pdf.items.map(it => (it.code ? Promise.resolve<CatalogHit>({ code: it.code }) : catalogLookup(it.productName, quotes))));
  const codes = found.map(f => f.code);
  const wanted = [...new Set(codes.filter(Boolean) as string[])];

  const hits = new Map<string, ListHit[]>();
  const lists = new Map<string, { name: string; list_date: string; discount: number }>();
  if (wanted.length) {
    const { data, error } = await supabase.from('supplier_items').select('list_id,price,currency,our_code').in('our_code', wanted);
    if (error) throw error;
    for (const r of (data || []) as ListHit[]) {
      const a = hits.get(r.our_code) || [];
      a.push({ ...r, price: Number(r.price) });
      hits.set(r.our_code, a);
    }
    const ids = [...new Set((data || []).map(r => r.list_id as string))];
    if (ids.length) {
      const { data: ls, error: e2 } = await supabase.from('supplier_lists').select('id,name,list_date,discount').in('id', ids);
      if (e2) throw e2;
      for (const l of ls || []) lists.set(l.id, { name: l.name, list_date: l.list_date || '', discount: Number(l.discount || 0) });
    }
  }

  return pdf.items.map((item, i) => {
    const code = codes[i] || undefined;
    const issues: CheckIssue[] = [];
    const cur = item.currency || 'TRY';
    if (!code && found[i].dupes) {
      issues.push({ level: 'info', kind: 'catalog', text: `Katalogda aynı adlı ${found[i].dupes} kart var; hangisi olduğu ayırt edilemedi, kodu elle seçin (Mikro'da çift kaydı düzeltin)` });
      return { item, issues, level: 'info' as const };
    }
    if (!code) {
      issues.push({ level: 'info', kind: 'catalog', text: 'Ürün katalogda bulunamadı: ad Mikro\'daki ürün kartıyla aynı değil ya da yeni ürün' });
      return { item, issues, level: 'info' as const };
    }
    const cands = (hits.get(code) || []).filter(h => lists.has(h.list_id));
    if (!cands.length) {
      issues.push({ level: 'info', kind: 'nolist', text: 'Ürün hiçbir fiyat listesine bağlı değil; fiyat ve iskonto listeyle kontrol edilemedi' });
      return { item, code, issues, level: 'info' as const };
    }
    // Aynı ürün birden çok listede olabilir: teklif fiyatıyla tutan liste, yoksa aynı para birimli olan
    const close = (h: ListHit) => h.currency === cur && priceEq(item.unitPrice, h.price);
    const hit = cands.find(close) || cands.find(h => h.currency === cur) || cands[0];
    const l = lists.get(hit.list_id)!;
    const list = { id: hit.list_id, name: l.name, date: l.list_date, price: hit.price, currency: hit.currency, discount: l.discount };
    if (hit.currency !== cur) {
      issues.push({ level: 'warn', kind: 'price', text: `Para birimi farklı: listede ${hit.currency === 'TRY' ? 'TL' : hit.currency}, teklifte ${cur === 'TRY' ? 'TL' : cur}` });
    } else if (!close(hit)) {
      issues.push({ level: 'warn', kind: 'price', text: `Liste fiyatı ${fmt(hit.price, cur)}, teklifte ${fmt(item.unitPrice, cur)} (${l.name} ${l.list_date})` });
    }
    return { item, code, list, issues, level: levelOf(issues) };
  });
}

/**
 * Okunan kalemlerin toplamı PDF'teki genel toplamla tutuyor mu (para birimi bazında, KDV dahil).
 * Tutmuyorsa bir satır okunamamış olabilir: son satır atlanınca sıra numarasında boşluk olmadığı için
 * başka türlü fark edilmez.
 */
export function totalsMismatch(pdf: PdfQuote): string[] {
  if (!pdf.totals) return [];
  const sum: Record<string, number> = { USD: 0, EUR: 0, TRY: 0 };
  for (const it of pdf.items) sum[it.currency || 'TRY'] = (sum[it.currency || 'TRY'] || 0) + it.totalPrice;
  const fmt = (v: number) => v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const out: string[] = [];
  for (const k of ['TRY', 'USD', 'EUR'] as const) {
    const want = pdf.totals[k];
    if (Math.abs(sum[k] - want) > Math.max(0.05, want * 0.002)) {
      out.push(`PDF'teki ${k === 'TRY' ? 'TL' : k} genel toplamı ${fmt(want)}, okunan kalemlerin toplamı ${fmt(Math.round(sum[k] * 100) / 100)}: eksik okunan kalem olabilir, PDF ile karşılaştırın`);
    }
  }
  return out;
}

/**
 * Aynı ürünün geçmişi: en son verildiği teklif (önce aynı firma, yoksa herhangi bir firma; aynı teklif numarası hariç).
 * Satırda "önceki" olarak gösterilir. Uyarı yalnız listeye bağlı olmayan ürünlerde üretilir: listesi olanın iskontosu marka kuralıyla,
 * fiyatı güncel listeyle kontrol edilir (eski teklifteki fiyat liste değişince zaten eskidir).
 */
/** Vade sınıfı: peşin (PEŞİN, KREDİ KARTI) ya da vadeli (GÜN'lü; vadesi boş eski teklifler de vadeli sayılır) */
export type TermClass = 'cash' | 'term';
export const termClass = (t?: string | null): TermClass => (/^\s*(pe|kred)/i.test(t || '') ? 'cash' : 'term');
const termName = (c: TermClass) => (c === 'cash' ? 'peşin' : 'vadeli');

export function compareWithHistory(rows: CheckRow[], quotes: Quote[], customerName: string | null, quoteNumber: string | null, term: TermClass | null = null): CheckRow[] {
  const fold = (s: string) => s.toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();
  const custKey = customerName ? fold(customerName).split(' ')[0] : '';
  const sameCust = (name: string) => !!custKey && custKey.length >= 3 && fold(name).startsWith(custKey);
  const all = quotes.filter(q => !quoteNumber || q.quoteNumber !== quoteNumber)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return rows.map(r => {
    const key = r.code || r.item.code;
    const nameKey = fold(r.item.productName);
    const same = (it: QuoteItem) => (key ? it.code === key : fold(it.productName) === nameKey);
    // Önce aynı vadedeki teklifler; yoksa diğer vadedeki son teklif yalnız bilgi olarak gösterilir (uyarı üretmez)
    const find = (list: Quote[]) => {
      let own: { q: Quote; it: QuoteItem } | null = null, any: { q: Quote; it: QuoteItem } | null = null;
      for (const q of list) {
        const it = (q.items || []).find(same);
        if (!it) continue;
        if (!any) any = { q, it };
        if (sameCust(q.customerName)) { own = { q, it }; break; }
      }
      return { own, any };
    };
    let { own, any } = find(term ? all.filter(q => termClass(q.paymentTerm) === term) : all);
    let otherTerm: string | undefined;
    if (!own && !any && term) {
      ({ own, any } = find(all));
      if (own || any) otherTerm = termName(term === 'cash' ? 'term' : 'cash');
    }
    const ref = own || any;
    if (!ref) return r;
    const prevCur = ref.it.currency || ref.q.currency || 'TRY';
    const history = { customer: ref.q.customerName, date: ref.q.createdAt, quoteNumber: ref.q.quoteNumber, discount: ref.it.discount || 0, own: !!own, price: ref.it.unitPrice, currency: prevCur, otherTerm };
    if (r.list || otherTerm) return { ...r, history };
    const prev = own ? { discount: ref.it.discount || 0, quote: ref.q.quoteNumber, date: ref.q.createdAt } : undefined;
    const issues = [...r.issues];
    const who = own ? 'Bu firmaya' : `${ref.q.customerName} firmasına`;
    const was = ref.it.discount || 0, now = r.item.discount || 0;
    // Başka firmaya verilen iskonto ölçü değildir
    if (own && Math.abs(was - now) >= 0.05) {
      issues.push({ level: now > was ? 'red' : 'warn', kind: 'discount', text: `${who} en son ${day(ref.q.createdAt)} tarihli ${ref.q.quoteNumber} teklifinde ${pct(was)} iskonto verilmiş, bu teklifte ${pct(now)}` });
    }
    const cur = r.item.currency || 'TRY';
    const was$ = ref.it.unitPrice || 0, now$ = r.item.unitPrice || 0;
    if (was$ > 0 && now$ > 0 && (prevCur !== cur || !priceEq(now$, was$))) {
      const ch = prevCur === cur ? Math.round(((now$ - was$) / was$) * 1000) / 10 : null;
      issues.push({ level: 'warn', kind: 'price', text: `Birim fiyat: ${who.toLocaleLowerCase('tr')} en son ${ref.q.quoteNumber} teklifinde ${fmt(was$, prevCur)}, bu teklifte ${fmt(now$, cur)}${ch !== null ? ` (${ch > 0 ? '+' : '-'}${pct(Math.abs(ch))})` : ''}` });
    }
    return { ...r, issues, level: levelOf(issues), history, prev, expected: own && now - was >= 0.05 ? was : undefined };
  });
}

type BrandRef = { list: string; own: { quote: string; date: string; discount: number } | null };

/** Markalarda bu firmaya son verilen iskonto; tek sorgu */
async function fetchBrandRefs(rows: CheckRow[], customerName: string | null, quoteNumber: string | null, term: TermClass | null): Promise<BrandRef[]> {
  const ids = [...new Set(rows.filter(r => r.list).map(r => r.list!.id))];
  if (!ids.length) return [];
  const { data, error } = await supabase.rpc('quote_brand_ref', { p_customer: customerName || '', p_lists: ids, p_exclude: quoteNumber || null, p_term: term });
  if (error) throw error;
  return (data || []) as BrandRef[];
}

/** Marka kuralları: toplu fiyat farkı (liste değişmiş) ve marka iskontosu; beklenen iskontoyu (expected) yazar. */
export function applyBrandRules(rows: CheckRow[], brandRefs: BrandRef[], term: TermClass | null = null): CheckRow[] {
  const refs = new Map(brandRefs.map(x => [x.list, x]));
  const tw = term ? ` ${termName(term)}` : '';
  const out = rows.map(r => ({ ...r, issues: [...r.issues] }));
  const differs = (a: number, b: number) => Math.abs(a - b) >= 0.05;

  for (const id of new Set(out.filter(r => r.list).map(r => r.list!.id))) {
    const group = out.filter(r => r.list?.id === id);
    const brand = group[0].list!.name;
    const listDate = group[0].list!.date;

    // 1) Fiyat: farkı aynı oranda olan kalemler → liste değişmiş
    const diff = group.filter(r => r.issues.some(x => x.kind === 'price') && r.list!.currency === (r.item.currency || 'TRY') && r.list!.price > 0);
    const ratios = diff.map(r => r.item.unitPrice / r.list!.price).sort((a, b) => a - b);
    const med = ratios[Math.floor(ratios.length / 2)];
    const same = diff.filter(r => Math.abs(r.item.unitPrice / r.list!.price - med) <= 0.015);
    if (same.length >= 2 || (same.length === 1 && group.length === 1 && same[0].history?.price && priceEq(same[0].item.unitPrice, same[0].history.price))) {
      const ch = Math.round((med - 1) * 1000) / 10;
      const n = same.length > 1 ? `${same.length} kalemde` : 'bu kalemde';
      const text = ch < 0
        ? `${brand}: ${n} teklif fiyatı güncel listeden (${listDate}) ${pct(-ch)} düşük. Liste yenilenmiş, Mikro'daki fiyatlar eski olabilir.`
        : `${brand}: ${n} teklif fiyatı listeden (${listDate}) ${pct(ch)} yüksek. Mikro'da yeni fiyat var, sistemdeki liste eski olabilir: yeni listeyi yükleyin.`;
      for (const r of same) r.issues = [...r.issues.filter(x => x.kind !== 'price'), { level: 'warn', kind: 'price', text }];
    }

    // 2) İskonto: markanın bu teklifteki iskontosu (en çok kullanılan), bu firmaya son verilen, yoksa liste iskontosu
    const count = new Map<number, number>();
    for (const r of group) count.set(r.item.discount || 0, (count.get(r.item.discount || 0) || 0) + 1);
    const mode = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const ref = refs.get(id);
    const own = ref?.own ? { discount: Number(ref.own.discount), quote: ref.own.quote, date: ref.own.date } : undefined;
    const ld = group[0].list!.discount;
    for (const r of group) {
      const now = r.item.discount || 0;
      const add = (level: CheckIssue['level'], text: string) => r.issues.push({ level, kind: 'discount', text });
      if (own) {
        r.prev = own;
        if (differs(now, own.discount)) {
          const more = now > own.discount;
          add(more ? 'red' : 'warn', `${brand}: bu firmaya en son ${day(own.date)} tarihli${tw} ${own.quote} teklifinde ${pct(own.discount)} verilmiş, bu teklifte ${pct(now)}${more ? ' (fazla)' : ''}.`);
          if (more) r.expected = own.discount;
        }
      } else if (!(ld > 0)) {
        add('info', `${brand}: bu firmaya ilk kez${tw} veriliyor ve listede iskonto girilmemiş; iskonto karşılaştırılamadı.`);
      } else if (differs(now, ld)) {
        // İlk kez verilen marka: başka firmalara verilen iskontolara bakılmaz (büyük siparişte fazla verilmiş olabilir), ölçü liste iskontosudur.
        // Liste iskontosu genelde vadeli içindir; peşinde fazlası olağan (yalnız bilgi)
        const text = `${brand}: bu firmaya ilk kez${tw} veriliyor; liste iskontosu ${pct(ld)}, bu teklifte ${pct(now)}${now > ld ? ' (fazla)' : ''}.`;
        if (term === 'cash') add('info', text);
        else { add(now > ld ? 'red' : 'warn', text); if (now > ld) r.expected = ld; }
      }
      // Kalem başına tek iskonto uyarısı: "çoğundan farklı" yalnız firmanın bu markada geçmişi yokken bakılır ve liste uyarısının yerine geçer.
      // Liste iskontosunda olan kalem doğrudur, işaretlenmez.
      if (!own && differs(now, mode) && !(ld > 0 && !differs(now, ld))) {
        r.issues = r.issues.filter(x => x.kind !== 'discount');
        add('red', `Aynı teklifte ${brand} kalemlerinin çoğunda ${pct(mode)}, bu kalemde ${pct(now)}${ld > 0 ? ` (liste iskontosu ${pct(ld)})` : ''}.`);
        r.expected = ld > 0 && term !== 'cash' && mode > ld ? ld : mode;
      }
      r.level = levelOf(r.issues);
    }
  }
  return out;
}

/**
 * Hiçbir fiyat listesine bağlı olmayan kalemler için öneri: firma listelerindeki bağsız kalemlerden en benzer 5'i
 * (veritabanında pg_trgm benzerliği + birim fiyat birebir + ölçü/marka/zıt özellik kuralları, yapay zekâ kullanılmaz).
 */
export async function suggestMatches(rows: CheckRow[]): Promise<CheckRow[]> {
  const want = rows.filter(r => r.code && !r.list && r.issues.some(x => x.kind === 'nolist'));
  if (!want.length) return rows;
  // Birim fiyat da gönderilir: teklifteki liste fiyatıyla birebir tutan firma kalemi öne alınır
  const { data, error } = await supabase.rpc('supplier_suggest', {
    p: want.map(r => ({ code: r.code, name: r.item.productName, price: r.item.unitPrice || null, currency: r.item.currency || 'TRY' })),
  });
  if (error) return rows;
  const by = new Map<string, Suggestion[]>();
  for (const x of (data || []) as { code: string; items: (Suggestion & { price_hit?: boolean })[] }[]) {
    by.set(x.code, x.items.map(s => ({ ...s, price: Number(s.price), discount: Number(s.discount || 0), priceHit: !!s.price_hit })));
  }
  return rows.map(r => (r.code && !r.list && by.has(r.code) ? { ...r, suggest: by.get(r.code) } : r));
}

/** Sunucudan okunanlar: iskonto değişince yeniden okunmaz, `evaluateCheck` bunlarla hesaplar */
export interface CheckBase { ctx: string; customer: string | null; quoteNo: string | null; term: TermClass | null; listed: CheckRow[]; refs: BrandRef[]; suggest: Map<string, Suggestion[]> }

const ctxOf = (customer: string | null, term: TermClass | null) => `${customer || ''}|${term || ''}`;
const itemKey = (it: QuoteItem) => [it.code || '', it.productName.trim(), it.unitPrice || 0, it.currency || 'TRY'].join('|');
const termOf = (t?: string | null) => (t ? termClass(t) : null);

/** Okunan bilgi bu kalemler için hâlâ geçerli mi (yalnız iskonto/adet değişti ya da kalem silindi) */
export const baseCovers = (b: CheckBase, items: QuoteItem[], customer: string | null, paymentTerm?: string | null) => {
  if (b.ctx !== ctxOf(customer, termOf(paymentTerm))) return false;
  const known = new Map(b.listed.map(r => [r.item.id, itemKey(r.item)]));
  return items.every(it => known.get(it.id) === itemKey(it));
};

/** Kalemlerin şu anki iskontolarıyla sonucu hesaplar (sorgu yok); okunmamış kalemler atlanır */
export function evaluateCheck(b: CheckBase, items: QuoteItem[], quotes: Quote[]): CheckRow[] {
  const by = new Map(b.listed.map(r => [r.item.id, r]));
  const rows = items.flatMap(it => { const r = by.get(it.id); return r && itemKey(r.item) === itemKey(it) ? [{ ...r, item: it }] : []; });
  return applyBrandRules(compareWithHistory(rows, quotes, b.customer, b.quoteNo, b.term), b.refs, b.term)
    .map(r => (b.suggest.has(r.item.id) ? { ...r, suggest: b.suggest.get(r.item.id) } : r));
}

/** Kontrol için gerekenleri okur: fiyat listeleri + geçmiş iskontolar + eşleşme önerileri. Listeler okunamazsa null. */
export async function loadCheck(items: QuoteItem[], quotes: Quote[], customer: string | null, quoteNo: string | null, paymentTerm?: string | null): Promise<CheckBase | null> {
  const listed = await checkQuote({ items }, quotes).catch(() => null);
  if (!listed) return null;
  const term = termOf(paymentTerm);
  const [refs, sug] = await Promise.all([fetchBrandRefs(listed, customer, quoteNo, term).catch(() => null), suggestMatches(listed).catch(() => listed)]);
  // Geçmiş iskontolar okunamadıysa kritik fark görülemez: "uyumlu" demek yerine kontrol yapılmamış sayılır
  if (!refs) return null;
  return { ctx: ctxOf(customer, term), customer, quoteNo, term, listed, refs, suggest: new Map(sug.filter(r => r.suggest).map(r => [r.item.id, r.suggest!])) };
}

const savedCache = new Map<string, Promise<CheckRow[] | null>>();

/**
 * Kayıtlı teklifin iskonto kontrolü (teklif penceresinde): uyumlu kalemler dahil hepsi döner, karşılaştırılamayan gri kalır. Ölçü teklifin yazıldığı günkü durumdur: yalnız ondan önceki teklifler sayılır.
 * Geçmiş bellekteki tekliflerden bulunur; sunucudan yalnız kalemlerin fiyat listesi okunur ve oturumda teklif başına bir kez bakılır.
 * Fiyat farkı gösterilmez (liste sonradan yenilenmiş olabilir).
 */
export function checkSavedQuote(q: Quote, quotes: Quote[]): Promise<CheckRow[] | null> {
  // Teklifler sonradan inerse (bildirimle açılış) geçmiş eksik kalmasın: sayı değişince yeniden bakılır
  const key = `${q.id}|${q.updatedAt}|${quotes.length}`;
  const hit = savedCache.get(key);
  if (hit) return hit;
  const run = (async (): Promise<CheckRow[] | null> => {
    const all = q.items || [];
    const items = all.filter(it => it.code);
    // Kodsuz kalem için katalog aranmaz (ek istek olmasın): karşılaştırılamadı sayılır
    const skipped = (item: QuoteItem, why: string): CheckRow => ({ item, level: 'info', issues: [{ level: 'info', kind: 'nolist', text: `${why}, iskonto karşılaştırılamadı.` }] });
    if (!items.length) return all.map(it => skipped(it, 'Ürün kodu yok'));
    const term = termClass(q.paymentTerm);
    const from = new Date(new Date(q.createdAt).getTime() - 548 * 86400000).toISOString();
    const at = (s: string) => new Date(s || 0).getTime();
    const before = quotes.filter(x => x.id !== q.id && at(x.createdAt) < at(q.createdAt) && at(x.createdAt) > at(from));
    const listed = await checkQuote({ items }, before);
    const refs = await ownRefsBefore(listed, before, q.customerName, term);
    const rows = applyBrandRules(compareWithHistory(listed, before, q.customerName, null, term), refs, term);
    const done = rows.map(r => {
      // Listesiz üründe firmanın aynı ürüne aldığı son iskonto yoksa ölçü de yoktur
      if (!r.list && !r.prev) return { ...r, ...skipped(r.item, 'Fiyat listesine bağlı değil') };
      const issues = r.issues.filter(x => x.kind === 'discount');
      return { ...r, issues, level: levelOf(issues) };
    });
    let i = 0;
    return all.map(it => (it.code ? done[i++] : skipped(it, 'Ürün kodu yok')));
  })().catch(() => { savedCache.delete(key); return null; });
  savedCache.set(key, run);
  return run;
}

/** Bu firmanın her markada (aynı vadede) son iskontosu, verilen tekliflerden; ürünlerin markası parça parça okunur */
async function ownRefsBefore(rows: CheckRow[], quotes: Quote[], customer: string, term: TermClass): Promise<BrandRef[]> {
  const ids = [...new Set(rows.filter(r => r.list).map(r => r.list!.id))];
  const first = (s: string) => s.toLocaleLowerCase('tr').trim().split(/\s+/)[0] || '';
  const key = first(customer);
  if (!ids.length || key.length < 3) return ids.map(list => ({ list, own: null }));
  const past = quotes.filter(x => first(x.customerName) === key && termClass(x.paymentTerm) === term && x.items?.some(it => it.code))
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const found = new Map<string, NonNullable<BrandRef['own']>>();
  const brands = new Map<string, Set<string>>();
  const asked = new Set<string>();
  for (let i = 0; i < past.length && found.size < ids.length;) {
    // Yeniden eskiye, 120 ürün koduna kadar bir parça
    const part: Quote[] = [], codes = new Set<string>();
    while (i < past.length && (!part.length || codes.size < 120)) {
      part.push(past[i]);
      for (const it of past[i].items) if (it.code && !asked.has(it.code)) codes.add(it.code);
      i++;
    }
    if (codes.size) {
      const { data, error } = await supabase.from('supplier_items').select('list_id,our_code').in('list_id', ids).in('our_code', [...codes]);
      if (error) throw error;
      for (const c of codes) asked.add(c);
      for (const r of data || []) brands.set(r.our_code, (brands.get(r.our_code) || new Set()).add(r.list_id));
    }
    for (const x of part) for (const id of ids) {
      if (found.has(id)) continue;
      const count = new Map<number, number>();
      for (const it of x.items) if (it.code && brands.get(it.code)?.has(id)) count.set(it.discount || 0, (count.get(it.discount || 0) || 0) + 1);
      if (count.size) found.set(id, { quote: x.quoteNumber, date: x.createdAt, discount: [...count.entries()].sort((a, b) => b[1] - a[1])[0][0] });
    }
  }
  return ids.map(list => ({ list, own: found.get(list) || null }));
}
