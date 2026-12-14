import { Quote, QuoteItem, QuoteStatus } from '../types';
import { foldTr, splitSizes } from './materials';
import { dayOf } from './dates';

/**
 * "Tekliflere sor" için soruyu cihazda anlama (yapay zekâsız):
 * tarih aralığı (bu ay, geçen ay, son 3 ay, 2025, mart...), durum (onaylanan, bekleyen, iptal)
 * ve soru türü (kaç teklif, toplam, kaç adet, en son / en ucuz / en pahalı fiyat).
 * Sayı soruları cihazda hesaplanır; yalnız serbest sorular yapay zekâya gider.
 */

export type AskKind = 'count' | 'total' | 'qty' | 'last' | 'min' | 'max' | 'top' | null;

export type AskFilter = {
  from?: string;   // yyyy-aa-gg (dahil)
  to?: string;     // yyyy-aa-gg (dahil)
  period?: string; // ekranda gösterilen ad: "Ekim 2026", "son 3 ay"
  status?: QuoteStatus;
  kind: AskKind;
  /** "en çok hangi ürün/firma" sorusunda neye bakılacağı */
  top?: 'product' | 'firm';
  /** "en çok" sıralaması neye göre: adet ya da tutar (varsayılan) */
  by?: 'qty' | 'amount';
  rest: string;    // tarih/durum kelimeleri çıkarılmış soru (ürün/firma araması için)
};

export type AskLine = { quote: Quote; item: QuoteItem };

export type AskResult = {
  filter: AskFilter;
  customer?: string;   // soruda geçen firma (en çok eşleşen)
  byNumber?: boolean;  // soruda teklif numarası geçti (quotes = o teklifler)
  quotes: Quote[];     // süzgeçten geçen teklifler (en yeni önce)
  lines: AskLine[];    // ilgili teklif satırları (en ilgili, sonra en yeni önce)
  productSearch: boolean; // soruda ürün/ölçü araması var mı
};

const AYLAR = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'];
const AY_AD = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const SAYI: Record<string, number> = { bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10, oniki: 12 };

/**
 * Türkçe ek atılmış hâller ("enorpaya" → "enorpa", "ısıya" → "isi", "vanayı" → "vana", "tesisatın" → "tesisat").
 * Yalnız kelimenin kendisi bulunamazsa denenir; en az 3 harf kalır. Kelime önceden foldTr'den geçmiş olmalı.
 */
export function stemsTr(w: string): string[] {
  const out: string[] = [];
  const add = (x: string) => { if (x.length >= 3 && x !== w && !out.includes(x)) out.push(x); };
  // Kaynaştırma harfli ekler (güvenli): -ya/-yi, -nın, -ları, -dan/-tan, -sı
  add(w.replace(/(l[ae]r(i|in|e|a|da|de|dan|den)?|[ns]?[iu]n|y[aeiu]|[dt][ae]n?|s[iu]|ki)$/, ''));
  // Tek ünlü ek (-a, -e, -ı, -i, -u): yalnız 5+ harfli kelimede ("kazana" → "kazan"; "vana" bozulmaz)
  if (w.length >= 5) add(w.replace(/[aeiu]$/, ''));
  return out;
}
/** Kelime (ya da eki atılmış hâli) yazıda geçiyor mu */
export const hasWord = (text: string, w: string) => text.includes(w) || stemsTr(w).some(x => text.includes(x));

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monthRange = (y: number, m: number) => ({ from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)) });

/** Sorudaki tarih, durum ve soru türünü bulur; bulunan kelimeler sorudan çıkarılır */
export function parseAsk(question: string, now = new Date(), customers: string[] = []): AskFilter {
  // Kesme işaretinden sonraki ek atılır: "Gemfa'ya" → "Gemfa", "2025'te" → "2025"
  let s = ` ${foldTr(question).replace(/([\p{L}\d])['’](\p{L}+)/gu, '$1').replace(/[?!,;:()]/g, ' ')} `;
  const out: AskFilter = { kind: null, rest: '' };
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const set = (from: Date | string, to: Date | string, period: string) => {
    out.from = typeof from === 'string' ? from : ymd(from);
    out.to = typeof to === 'string' ? to : ymd(to);
    out.period = period;
  };

  // ---- Tarih ----
  const num = (w: string) => (/^\d+$/.test(w) ? Number(w) : SAYI[w] || 0);
  let m: RegExpMatchArray | null;
  if ((m = s.match(/\s(?:son|gecen|gectigimiz)\s+(\d+|bir|iki|uc|dort|bes|alti|yedi|sekiz|dokuz|on|oniki)\s+(gun|hafta|ay|yil|sene)\w*/)) && num(m[1])) {
    const n = num(m[1]), u = m[2];
    const from = u === 'gun' ? addDays(today, -n + 1) : u === 'hafta' ? addDays(today, -7 * n + 1)
      : u === 'ay' ? new Date(today.getFullYear(), today.getMonth() - n, today.getDate() + 1)
      : new Date(today.getFullYear() - n, today.getMonth(), today.getDate() + 1);
    set(from, today, `son ${n} ${u === 'sene' ? 'yıl' : u === 'gun' ? 'gün' : u === 'yil' ? 'yıl' : u}`);
    s = s.replace(m[0], ' ');
  } else if ((m = s.match(/\sbugun\w*/))) {
    set(today, today, 'bugün'); s = s.replace(m[0], ' ');
  } else if ((m = s.match(/\sdun\w*/))) {
    const d = addDays(today, -1); set(d, d, 'dün'); s = s.replace(m[0], ' ');
  } else if ((m = s.match(/\s(bu|gecen|gectigimiz)\s+hafta\w*/))) {
    const mon = addDays(today, -((today.getDay() + 6) % 7));
    if (m[1] === 'bu') set(mon, today, 'bu hafta'); else set(addDays(mon, -7), addDays(mon, -1), 'geçen hafta');
    s = s.replace(m[0], ' ');
  } else if ((m = s.match(/\s(bu|gecen|gectigimiz|onceki)\s+ay(?:i|in|da|ki|inda)?\s/))) {
    const back = m[1] === 'bu' ? 0 : 1;
    const d = new Date(today.getFullYear(), today.getMonth() - back, 1);
    const r = monthRange(d.getFullYear(), d.getMonth());
    set(r.from, back ? r.to : ymd(today), `${AY_AD[d.getMonth()]} ${d.getFullYear()}`);
    s = s.replace(m[0], ' ');
  } else if ((m = s.match(/\s(bu|gecen|gectigimiz|onceki)\s+(yil|sene)\w*/))) {
    const y = today.getFullYear() - (m[1] === 'bu' ? 0 : 1);
    set(`${y}-01-01`, m[1] === 'bu' ? ymd(today) : `${y}-12-31`, String(y));
    s = s.replace(m[0], ' ');
  } else {
    // Ay adı (yıl ile ya da yılsız) ve tek başına yıl: "mart 2025", "martta", "ekim ayinda", "2025"
    const monthRe = new RegExp(`\\s(?:(20\\d\\d)\\s+)?(${AYLAR.join('|')})(?:(da|de|ta|te|in|nin)|\\s+(ayi|ayinda|ayindaki))?(?:\\s+(20\\d\\d)\\w*)?\\s`);
    const yearRe = /\s(20\d\d)(?:\s*(?:yil|sene)\w*|da|de|te|ta)?\s/;
    m = s.match(monthRe);
    // "Kasım" gibi kişi/firma adı olabilen ay adı yalnız yıl, ek ya da "ayı" ile tarih sayılır
    const inName = m && customers.some(c => ` ${foldTr(c)} `.includes(` ${m![2]} `));
    if (m && (!inName || m[1] || m[3] || m[4] || m[5])) {
      const mi = AYLAR.indexOf(m[2]);
      const y = Number(m[1] || m[5]) || (mi > today.getMonth() ? today.getFullYear() - 1 : today.getFullYear());
      const r = monthRange(y, mi);
      set(r.from, r.to, `${AY_AD[mi]} ${y}`);
      s = s.replace(m[0], ' ');
    } else if ((m = s.match(yearRe))) {
      const y = Number(m[1]);
      set(`${y}-01-01`, `${y}-12-31`, String(y));
      s = s.replace(m[0], ' ');
    }
  }

  // ---- Durum ----
  if ((m = s.match(/\sonaylanma(yan|mis|di)\w*/))) { out.status = 'gonderildi'; s = s.replace(m[0], ' '); }
  else if ((m = s.match(/\sonay\w*/))) { out.status = 'onaylandi'; s = s.replace(m[0], ' '); }
  else if ((m = s.match(/\sbekle\w*/))) { out.status = 'gonderildi'; s = s.replace(m[0], ' '); }
  else if ((m = s.match(/\siptal\w*/))) { out.status = 'iptal'; s = s.replace(m[0], ' '); }

  // "sattık / sattığımız / aldı" (yalnız "en çok" sorusunda) = onaylanan teklifler
  const sold = /\s(?:satt|satil|satis|aldi|aldik|aldilar|aldig)\w*/.test(s);
  // "adet bazında / miktara göre" → sıralama adede göre; "tutar bazında" → tutara göre
  if ((m = s.match(/\s(?:adet|miktar|tane)\w*\s+(?:bazinda|olarak|gore)(?=\s)/))) { out.by = 'qty'; s = s.replace(m[0], ' '); }
  if ((m = s.match(/\s(?:tutar|para|ciro)\w*\s+(?:bazinda|olarak|gore)(?=\s)/))) { out.by = 'amount'; s = s.replace(m[0], ' '); }

  // ---- Soru türü ----
  const topRe = /\s(?:en\s+(?:cok|fazla)\s+(?:hangi\s+)?(urun|malzeme|firma|musteri|cari)\w*|hangi\s+(urun|malzeme|firma|musteri|cari)\w*(?:\s+\w+)?\s+en\s+(?:cok|fazla)\w*|en\s+(?:cok|fazla)\s+(?:\w+\s+)?(?:satilan|satan|alan|verilen|teklif\s+edilen)\w*|en\s+(?:cok|fazla)\s+(?:ne|neyi|neler\w*)(?:\s+(?:satt|sat|ald|ist|ver|teklif)\w*)?|en\s+(?:cok|fazla)\s+(?:satt|sattig|ald|aldig|istedi|istedig)\w*)/;
  if ((m = s.match(topRe))) {
    out.kind = 'top';
    out.top = /firma|musteri|cari|\salan|satan/.test(m[0]) ? 'firm' : 'product';
    if (sold && !out.status) out.status = 'onaylandi';
    if (/\s(?:adet|tane|miktar)\w*(?=\s)/.test(s)) { out.by = 'qty'; s = s.replace(/\s(?:adet|tane|miktar)\w*(?=\s)/g, ' '); }
    s = s.replace(m[0], ' ').replace(/\s(?:hangi|urun\w*|malzeme\w*|firma\w*|musteri\w*|cari\w*|en|cok|fazla|ne|neyi|neler\w*|satt\w*|ald\w*)(?=\s)/g, ' ');
  } else if (/\skac\s+(?:tane\s+|adet\s+)?teklif|\steklif\s+sayisi|\skac\s+(?:kez|defa|kere)\s/.test(s)) out.kind = 'count';
  else if (/\s(?:toplam\w*|ne\s+kadarlik|tutar\w*|ciro\w*)\s/.test(s)) out.kind = 'total';
  else if (/\skac\s+(?:adet|tane|metre|kg|kilo|takim|paket|set)\s|\smiktar\w*/.test(s)) out.kind = 'qty';
  else if (/\sen\s+(?:ucuz|dusuk|az)\w*/.test(s)) out.kind = 'min';
  else if (/\sen\s+(?:pahali|yuksek|fazla)\w*/.test(s)) out.kind = 'max';
  else if (/\sen\s+son|\sson\s+(?:fiyat|kac|ne)|\skaca\s|\sne\s+fiyat/.test(s)) out.kind = 'last';
  // Tür sözcükleri ürün aramasına karışmasın
  s = s.replace(/\sen\s+(?:ucuz|dusuk|az|pahali|yuksek|fazla)\w*/g, ' ').replace(/\s(?:toplam\w*|ne\s+kadarlik|tutar\w*|ciro\w*|miktar\w*)(?=\s)/g, ' ');
  out.rest = s.replace(/\s+/g, ' ').trim();
  return out;
}

// Soruda arama için anlamı olmayan kelimeler
const STOP = new Set(('ne neler kac kaca kactan hangi hangisi verdik verdim verildi icin mi mu en son ile ve veya bir bu su o gecen yil ' +
  'yili ay ayi hafta kim kime kimden fiyat fiyati fiyatina fiyatlar teklif teklifi teklifler tekliflerde teklifte ver vermis olan olarak gibi daha kadar ' +
  'toplam tum butun hepsi var yok nedir nasil acaba bize biz firmasina firmaya firma para paraya parayla tane adet ' +
  'bugun dun yarin sattik sattim satildi aldi aldik aldilar istedi onaylandi onaylanan iptal bekleyen bekliyor ' +
  'gonderdik gonderdim gonderilen verilen verdigimiz yaptik yaptigimiz hazirladik kesildi kestik cikti sattigimiz satilan ' +
  'musteri musteriye musteriler cari kez defa kere metre takim paket set kilo icinde ucuz pahali dusuk yuksek son gun sene ' +
  'zaman zamandir ne zaman teklifimiz teklifleri tekliflerin tekliflerimiz teklifini teklife teklifleri urun urunu urunler urunleri ' +
  'zam zami zamlandi zamlanmis zamlanan zamli ortalama yuzde onceki onceki listesine listesine gore artis indirim degisim liste listede listeden listeler listelerde listelerden listesi listesinde listesinden uygun ucuzdan pahaliya sirala sirali ' +
  'malzeme malzemeler hangisi ettik etti ettigimiz edilen cok mi mu mı var varmi neydi oldu olan nelerdi kac').split(' '));

const lineNet = (it: QuoteItem) => (it.unitPrice || 0) * (1 - (it.discount || 0) / 100);
export const lineTotal = (it: QuoteItem) => (it.quantity || 0) * lineNet(it);
export const lineCur = (l: AskLine) => l.item.currency || l.quote.currency || 'TRY';
export { lineNet };

/** Soruyla ilgili teklifleri ve satırları cihazdaki veriden bulur (internet kullanmaz) */
export function findAsk(question: string, quotes: Quote[], customers: string[], now = new Date()): AskResult {
  const filter = parseAsk(question, now, customers);
  const empty: AskResult = { filter, quotes: [], lines: [], productSearch: false };
  // Teklif numarası: "2026-1050" ya da sondaki sayı "1050" (en az 3 hane) birebir tutarsa o teklif(ler)
  const nos: string[] = foldTr(question).match(/[a-z]*\d[\d/-]*\d|\d{3,}/g) || [];
  if (nos.length) {
    const hit = quotes.filter(q => {
      const no = foldTr(q.quoteNumber || '');
      return !!no && nos.some(t => t === no || (t.length >= 3 && no.split(/[^a-z0-9]+/).includes(t)));
    });
    if (hit.length && hit.length <= 20) {
      return { filter, quotes: hit.slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')), lines: [], productSearch: false, byNumber: true };
    }
  }
  // İnç ölçüleri ayrı ve tam eşleşir (2" ≠ 1 1/2", 1/2"); 2 inç, 2'', 1 1/2 parmak da olur
  const { words: tokens, sizes } = splitSizes(filter.rest);
  // Uzun kelimelerde ek atılır (enerjiye → enerj, dirseği → dirse)
  // 2 harfli kelime ("PE boru") yalnız bir ürün adında ayrı kelime olarak geçiyorsa aranır
  const short = (w: string) => w.length === 2 && /^[a-z]+$/.test(w)
    && quotes.some(q => (q.items || []).some(it => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(foldTr(it.productName))));
  const words = tokens.map(w => w.replace(/\.+$/, '')).filter(w => !STOP.has(w) && /[a-z]/.test(w) && (w.length >= 3 || short(w)))
    .map(w => (/^[a-z]{6,}$/.test(w) ? w.slice(0, 5) : w));
  const scoped = !!(filter.from || filter.status);
  if (!words.length && !sizes.length && !scoped && !filter.kind) return empty;

  // Önce tarih ve durum süzgeci
  let pool = quotes.filter(q => {
    if (filter.status && q.status !== filter.status) return false;
    const d = dayOf(q.createdAt);
    return (!filter.from || d >= filter.from) && (!filter.to || d <= filter.to);
  });

  // Soruda firma adı geçiyorsa yalnızca adı en çok eşleşen firmanın teklifleri
  const nameHits = (name: string) => words.filter(w => hasWord(foldTr(name), w)).length;
  const best = Math.max(0, ...quotes.map(q => nameHits(q.customerName)));
  // Adı daha iyi eşleşen bir cari varsa ama teklifi yoksa başka firmanın teklifleri gönderilmez.
  // Ürünlerde de geçen kelimeler sayılmaz: "sarı dübel" → "Sarı-Tez Doğalgaz" firması sanılmasın.
  const inItems = (w: string) => quotes.some(q => (q.items || []).some(it => foldTr(`${it.productName} ${it.code || ''}`).includes(w)));
  const firmOnly = words.filter(w => !inItems(w));
  const firmHits = (name: string) => firmOnly.filter(w => hasWord(foldTr(name), w)).length;
  if (Math.max(0, ...customers.map(firmHits)) > Math.max(0, ...quotes.map(q => firmHits(q.customerName)))) return empty;
  let customer: string | undefined;
  if (best) {
    pool = pool.filter(q => nameHits(q.customerName) === best);
    customer = quotes.find(q => nameHits(q.customerName) === best)?.customerName;
  }
  const custWords = best ? words.filter(w => quotes.some(q => nameHits(q.customerName) === best && hasWord(foldTr(q.customerName), w))) : [];
  const cand = words.filter(w => !custWords.includes(w));
  // Hiçbir üründe geçmeyen kelimeler (zaman, fiil) ürün aramasından çıkarılır
  const itemText = (it: QuoteItem) => foldTr(`${it.productName} ${it.code || ''}`);
  const itemWords = cand.filter(w => pool.some(q => (q.items || []).some(it => itemText(it).includes(w))));
  const productSearch = itemWords.length > 0 || sizes.length > 0;
  // Ürün kelimesi vardı ama hiçbir üründe geçmiyor: fiyat/miktar sorusu ya da süzgeçsiz soru cevaplanamaz
  if (cand.length && !itemWords.length && !sizes.length
    && (filter.kind === 'qty' || filter.kind === 'last' || filter.kind === 'min' || filter.kind === 'max' || (!best && !scoped && !filter.kind))) {
    return { ...empty, customer };
  }

  const scored: { score: number; line: AskLine }[] = [];
  for (const q of pool) {
    for (const it of q.items || []) {
      const name = itemText(it);
      if (!sizes.every(r => r.test(name))) continue;
      const hits = itemWords.filter(w => name.includes(w)).length;
      if (itemWords.length && !hits) continue;
      scored.push({ score: hits, line: { quote: q, item: it } });
    }
  }
  scored.sort((a, b) => b.score - a.score || (b.line.quote.createdAt || '').localeCompare(a.line.quote.createdAt || ''));
  // Ürün aranıyorsa en çok kelimesi tutan satırlar alınır (küresel vana → yalnız "küresel" geçenler değil)
  const top = scored.length ? scored[0].score : 0;
  const lines = scored.filter(x => !itemWords.length || x.score === top).map(x => x.line);
  const ids = new Set(lines.map(l => l.quote.id));
  const qs = (productSearch ? pool.filter(q => ids.has(q.id)) : pool)
    .slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return { filter, customer, quotes: qs, lines, productSearch };
}

/**
 * Sorudan arama kelimelerini çıkarır ("Sarı dübel kaç para?" → "sari dubel"):
 * tarih, durum ve soru sözcükleri atılır; katalog, fiyat listesi ve firma aramasında kullanılır.
 */
export function searchTerm(question: string, customers: string[] = []): string {
  const rest = parseAsk(question, new Date(), customers).rest;
  return rest.split(/\s+/).filter(w => w && !STOP.has(w.replace(/\.+$/, ''))).join(' ');
}

/** Yapay zekâya giden satır biçimi */
export const lineText = (l: AskLine, statusLabel: (s: QuoteStatus) => string) => {
  const { quote: q, item: it } = l;
  return `${dayOf(q.createdAt)} | ${q.customerName} | ${q.quoteNumber} | ${statusLabel(q.status)} | ${it.productName} | ` +
    `${it.quantity} ${it.unit} | birim ${it.unitPrice} ${lineCur(l)}${it.discount ? ` | iskonto %${it.discount}` : ''}`;
};

// ---- Cihazda hesaplanan cevaplar (yapay zekâsız) ----

const SYM: Record<string, string> = { TRY: 'TL', USD: '$', EUR: '€' };
export const fmtMoney = (v: number, c = 'TRY') =>
  `${v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${SYM[c] || c}`;
const fmtDay = (s: string) => dayOf(s).split('-').reverse().join('.');
const sumBy = <T,>(list: T[], key: (x: T) => string, val: (x: T) => number) => {
  const m = new Map<string, number>();
  for (const x of list) m.set(key(x), (m.get(key(x)) || 0) + val(x));
  return [...m].filter(([, v]) => v);
};
const joinMoney = (pairs: [string, number][]) => pairs.map(([c, v]) => fmtMoney(Math.round(v * 100) / 100, c)).join(' + ');
const qtyText = (pairs: [string, number][]) => pairs.map(([u, v]) => `${v.toLocaleString('tr-TR')} ${u}`).join(' + ');

/** price: fiyat sorusunda etiket (En son/En düşük/En yüksek); picked: baştaki seçilen satır sayısı (kart olarak gösterilir) */
/** "En çok" sıralaması: ekranda çubuklu liste olarak gösterilir */
export type Rank = { title: string; unit: string; rows: { name: string; main: string; sub: string; v: number }[] };
/** Özet kutuları (firma/dönem özeti) */
export type Stat = { label: string; value: string; tone?: 'ok' | 'wait' | 'off' | 'total' };
export type Computed = { text: string; lines: AskLine[]; quotes: Quote[]; price?: string; picked?: number; rank?: Rank; stats?: Stat[] };

/**
 * Sayı sorularını cihazda hesaplar. Hesaplanamayan (serbest) sorularda null döner, soru yapay zekâya gider.
 * toTry: teklif tutarını TL'ye çevirir (döviz kuru ile).
 */
export function computeAsk(r: AskResult, statusLabel: (s: QuoteStatus) => string, toTry: (q: Quote) => number): Computed | null {
  const { filter: f, quotes, lines, productSearch } = r;
  const scope = [f.period, r.customer, f.status && statusLabel(f.status).toLocaleLowerCase('tr')].filter(Boolean).join(' · ');
  const head = scope ? `${scope}: ` : '';
  const recent = lines.slice().sort((a, b) => (b.quote.createdAt || '').localeCompare(a.quote.createdAt || ''));
  const qLine = (q: Quote) => `${fmtDay(q.createdAt)} · ${q.customerName} · No ${q.quoteNumber} · ${statusLabel(q.status).toLocaleLowerCase('tr')}`;

  // Teklif numarasıyla arama
  if (r.byNumber) {
    return { text: quotes.length === 1 ? `Teklif ${qLine(quotes[0])}, ${fmtMoney(Math.round(toTry(quotes[0])))}.` : `${quotes.length} teklif bulundu.`, lines: [], quotes };
  }

  // En çok hangi ürün / firma (tutara ya da adede göre ilk 10)
  if (f.kind === 'top') {
    if (f.top === 'firm' || !lines.length) {
      if (!quotes.length) return { text: `${head}kayıtlarda teklif yok.`, lines: [], quotes: [] };
      const all = sumBy(quotes, q => q.customerName, q => toTry(q)).sort((a, b) => b[1] - a[1]);
      const rows = all.slice(0, 10).map(([name, v]) => ({ name, v, main: fmtMoney(Math.round(v)), sub: `${quotes.filter(q => q.customerName === name).length} teklif` }));
      const title = `En çok ${f.status === 'onaylandi' ? 'satış yapılan' : 'teklif verilen'} firmalar`;
      return { text: `${head}${title.toLocaleLowerCase('tr')}\n${rows.map((r, i) => `${i + 1}. ${r.name}: ${r.main} (${r.sub})`).join('\n')}`,
        lines: [], quotes: [], rank: { title, unit: 'tutara göre', rows } };
    }
    const amount = (l: AskLine) => lineTotal(l.item) * (l.quote.totalAmount ? toTry(l.quote) / l.quote.totalAmount : 1);
    const groups = new Map<string, AskLine[]>();
    for (const l of lines) {
      const k = foldTr(l.item.productName).replace(/\s+/g, ' ').trim();
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(l);
    }
    const byQty = f.by === 'qty';
    const rows = [...groups.values()]
      .map(g => ({ g, amt: g.reduce((t, l) => t + amount(l), 0), qty: g.reduce((t, l) => t + (l.item.quantity || 0), 0) }))
      .sort((a, b) => (byQty ? b.qty - a.qty || b.amt - a.amt : b.amt - a.amt))
      .slice(0, 10)
      .map(({ g, amt, qty }) => {
        const q = qtyText(sumBy(g, l => l.item.unit, l => l.item.quantity || 0));
        const n = new Set(g.map(l => l.quote.id)).size;
        const money = `≈ ${fmtMoney(Math.round(amt))}`;
        return { name: g[0].item.productName, v: byQty ? qty : amt, main: byQty ? q : money, sub: `${byQty ? money : q} · ${n} teklif` };
      });
    const title = `En çok ${f.status === 'onaylandi' ? 'satılan' : 'teklif edilen'} ürünler`;
    const unit = byQty ? 'adede göre' : 'tutara göre';
    return { text: `${head}${title.toLocaleLowerCase('tr')} (${unit})\n${rows.map((r, i) => `${i + 1}. ${r.name}: ${r.main} (${r.sub})`).join('\n')}`,
      lines: [], quotes: [], rank: { title, unit, rows } };
  }

  // Ürün sorulmadıysa (firma, dönem, durum ya da "en son teklif"): cihazda özet + teklif listesi; yapay zekâya gitmez
  if (!productSearch && (f.kind === null || f.kind === 'last') && (r.customer || f.from || f.status || f.kind === 'last')) {
    if (!quotes.length) return { text: `${head}kayıtlarda teklif yok.`, lines: [], quotes: [] };
    const byStatus = sumBy(quotes, q => q.status, () => 1).map(([st, n]) => `${n} ${statusLabel(st as QuoteStatus).toLocaleLowerCase('tr')}`);
    const tl = quotes.reduce((t, q) => t + toTry(q), 0);
    const text = f.kind === 'last'
      ? `${head}en son teklif: ${qLine(quotes[0])}, ${fmtMoney(Math.round(toTry(quotes[0])))}.`
      : `${head}${quotes.length} teklif${f.status ? '' : ` (${byStatus.join(', ')})`}, toplam ${fmtMoney(Math.round(tl))}.\nSon teklif: ${qLine(quotes[0])}.`;
    const cnt = (st: QuoteStatus) => quotes.filter(q => q.status === st).length;
    const stats: Stat[] | undefined = f.kind === 'last' ? undefined : [
      { label: 'Teklif', value: quotes.length.toLocaleString('tr-TR'), tone: 'total' },
      ...(f.status ? [] : [
        { label: 'Onaylandı', value: cnt('onaylandi').toLocaleString('tr-TR'), tone: 'ok' as const },
        { label: 'Beklemede', value: cnt('gonderildi').toLocaleString('tr-TR'), tone: 'wait' as const },
        ...(cnt('iptal') ? [{ label: 'İptal', value: cnt('iptal').toLocaleString('tr-TR'), tone: 'off' as const }] : []),
      ]),
      { label: 'Toplam tutar', value: fmtMoney(Math.round(tl)), tone: 'total' },
    ];
    return { text, lines: [], quotes, stats };
  }

  if (f.kind === 'count' || (f.kind === 'total' && !productSearch)) {
    if (!quotes.length) return { text: `${head}kayıtlarda teklif yok.`, lines: [], quotes: [] };
    const byStatus = sumBy(quotes, q => q.status, () => 1).map(([s, n]) => `${n} ${statusLabel(s as QuoteStatus).toLocaleLowerCase('tr')}`);
    const tl = quotes.reduce((t, q) => t + toTry(q), 0);
    const foreign = quotes.some(q => (q.currency || 'TRY') !== 'TRY' || q.amountUsd || q.amountEur);
    const what = productSearch ? `bu ürünün geçtiği ${quotes.length} teklif` : `${quotes.length} teklif`;
    let text = `${head}${what}${f.status ? '' : ` (${byStatus.join(', ')})`}, toplam ${foreign ? '≈ ' : ''}${fmtMoney(Math.round(tl))}.`;
    if (productSearch) {
      const t = sumBy(lines, lineCur, l => lineTotal(l.item));
      if (t.length) text += `\nBu kalemlerin tutarı (iskontolu, KDV hariç): ${joinMoney(t)}.`;
    }
    return { text, lines: [], quotes };
  }

  if (!productSearch || !lines.length) return null;

  // Aynı adlı ürünler gruplanır (en yeni önce, en çok 5 ürün)
  const groups = new Map<string, AskLine[]>();
  for (const l of recent) {
    const k = foldTr(l.item.productName).replace(/\s+/g, ' ').trim();
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(l);
  }
  const list = [...groups.values()];
  const shown = list.slice(0, 5);
  const more = list.length > 5 ? `\n…ve ${list.length - 5} ürün daha.` : '';
  const many = list.length > 1;
  const who = (l: AskLine) => `${fmtDay(l.quote.createdAt)} · ${l.quote.customerName} · ${l.quote.quoteNumber}`;
  const price = (l: AskLine) => `${fmtMoney(l.item.unitPrice, lineCur(l))}${l.item.discount ? ` (iskonto %${l.item.discount} → net ${fmtMoney(Math.round(lineNet(l.item) * 100) / 100, lineCur(l))})` : ''}`;

  if (f.kind === 'total' || f.kind === 'qty') {
    const rows = shown.map(g => {
      const q = qtyText(sumBy(g, l => l.item.unit, l => l.item.quantity || 0));
      const t = joinMoney(sumBy(g, lineCur, l => lineTotal(l.item)));
      const n = new Set(g.map(l => l.quote.id)).size;
      return `${many ? `• ${g[0].item.productName}: ` : ''}${q}${t ? `, ${t}` : ''} (${n} teklif)`;
    });
    const all = many ? `\nToplam: ${qtyText(sumBy(lines, l => l.item.unit, l => l.item.quantity || 0))}, ${joinMoney(sumBy(lines, lineCur, l => lineTotal(l.item)))}` : '';
    return { text: `${head}${many ? '\n' : ''}${rows.join('\n')}${all}${more}`, lines: recent, quotes: [] };
  }

  // Fiyat soruları: en son, en düşük, en yüksek (net fiyata göre; para birimi en son satırınki)
  const kind = f.kind || 'last';
  const used: AskLine[] = [];
  const rows = shown.map(g => {
    const last = g[0];
    const same = g.filter(l => lineCur(l) === lineCur(last));
    const lo = same.reduce((a, b) => (lineNet(b.item) < lineNet(a.item) ? b : a));
    const hi = same.reduce((a, b) => (lineNet(b.item) > lineNet(a.item) ? b : a));
    const pick = kind === 'min' ? lo : kind === 'max' ? hi : last;
    used.push(pick);
    const label = kind === 'min' ? 'En düşük' : kind === 'max' ? 'En yüksek' : 'En son';
    const range = same.length > 1 && lineNet(lo.item) !== lineNet(hi.item)
      ? ` · ${g.length} teklifte aralık ${fmtMoney(Math.round(lineNet(lo.item) * 100) / 100, lineCur(lo))} – ${fmtMoney(Math.round(lineNet(hi.item) * 100) / 100, lineCur(hi))}` : '';
    return `${many ? `• ${last.item.productName}\n  ` : ''}${label}: ${price(pick)} — ${who(pick)}${range}`;
  });
  // Seçilen satırlar önde, gerisi en yeni önce
  const rest = recent.filter(l => !used.includes(l));
  const label = kind === 'min' ? 'En düşük' : kind === 'max' ? 'En yüksek' : 'En son';
  return { text: `${head}${many ? '\n' : ''}${rows.join('\n')}${more}`, lines: [...used, ...rest], quotes: [], price: label, picked: used.length };
}
