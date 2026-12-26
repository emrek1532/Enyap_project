/**
 * Mikro teklif listesi (Excel ya da PDF) ↔ sistemdeki teklifler: sistemde olan müşterilerin girilmemiş tekliflerini bulur.
 * Sütunlar başlığa ve içeriğe göre bulunur (Mikro'da rapor sütunları değiştirilebiliyor). Yapay zekâ ve ek sorgu yok.
 */
import { Customer, Quote } from '../types';
import { nameKey } from './cariInfo';
import { foldName } from './customerInsights';
import { GENERIC, matchCustomer, pdfPagesWithItems } from './pdfQuote';
import { isOrderWaiting, revBase, revOf } from './quoteRules';
import { supabase } from './supabase';
import { readXlsxRows } from './xlsxRead';

export interface MikroQuoteRow {
  no: string;
  code?: string;
  title: string;
  /** YYYY-MM-DD */
  date?: string;
  amount?: number;
  currency?: string;
  /** Mikro "Brüt Fiyat": kalemlerin iskontosuz toplamı, dövizler çevrilmeden toplanır */
  gross?: number;
  /** Mikro "Satır sayısı" (kalem) */
  lines?: number;
  /** Teklifi veren / plasiyer (listede varsa) */
  by?: string;
  /** Mikro "Durum": Kapalı = siparişe alınmış, Açık = beklemede */
  closed?: boolean;
  /** Açık ama bir kısmı siparişe alınmış (tamamlanan miktar var) */
  partial?: boolean;
}

/** Sunucudaki son kontrol (`mikro_checks`; cumartesi bildirimleri bundan hesaplanır) */
export interface MikroCheck { by: string; at: string; fileName: string; rows: MikroQuoteRow[] }

export async function fetchLastMikroCheck(): Promise<MikroCheck | null> {
  const { data, error } = await supabase.from('mikro_checks').select('by, at, file_name, rows').order('at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data ? { by: data.by, at: data.at, fileName: data.file_name || '', rows: data.rows as MikroQuoteRow[] } : null;
}

/** "Patron verdi" işareti: firma (key = müşteri id) ya da tek teklif (key = teklif no) */
export interface BossMark { kind: 'firm' | 'quote'; key: string; name: string; title: string; /** İşaretleyen */ by?: string; byName?: string; at?: string }

export async function fetchBossMarks(): Promise<BossMark[]> {
  const { data, error } = await supabase.from('mikro_boss').select('kind, key, name, title, by, byName:by_name, at').eq('active', true);
  if (error) throw error;
  return (data || []) as BossMark[];
}

export async function setBossMark(m: BossMark, on: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_mikro_boss', { p_kind: m.kind, p_key: m.key, p_name: m.name, p_title: m.title, p_on: on });
  if (error) throw error;
}

/** Sorumlusu bizden biri: firma patronun olsa da eksikse uyarılır (sunucuda private.mikro_check_state ile aynı) */
const isOurs = (r: MikroQuoteRow) => /^(EMRE|SILA)/.test(r.by || '');

/** Kontrolü kaydeder: satırlara müşterinin sistemde olup olmadığı eklenir (k: 's' sistemde, 'u' kesin değil) */
export async function saveMikroCheck(fileName: string, rows: MikroQuoteRow[], res: MikroCompare): Promise<void> {
  const skip = new Set([...res.foreign, ...res.untracked.map(x => x.row)]);
  const unsure = new Set([...res.unsure, ...res.boss.filter(x => x.unsure)].map(x => x.row));
  const cust = new Map([...res.missing, ...res.boss].map(x => [x.row, x.customer.id]));
  const d = rows.map(r => r.date).filter(Boolean).sort();
  const { error } = await supabase.rpc('save_mikro_check', {
    p_file: fileName, p_from: d[0] || null, p_to: d[d.length - 1] || null,
    p_rows: rows.map(r => ({ ...r, c: cust.get(r), k: unsure.has(r) ? 'u' : skip.has(r) ? undefined : 's' })),
  });
  if (error) throw error;
}

export interface MikroCompare {
  /** Sistemdeki müşterinin teklifi, numarası sistemde yok */
  missing: { row: MikroQuoteRow; customer: Customer; /** Aynı müşteride yakın tarihli, Mikro numarasız kayıt */ maybe?: Quote }[];
  /** "Patron verdi" denenler: sistemde yok ama eksik sayılmaz */
  boss: { row: MikroQuoteRow; customer: Customer; mark: BossMark; /** Müşterisi kesin değildi */ unsure?: boolean }[];
  /** Müşteri kayıtlı ama sistemde hiç teklifi yok (ör. patronun teklif verdiği firmalar): eksik sayılmaz */
  untracked: { row: MikroQuoteRow; customer: Customer }[];
  /** Ad benziyor ama kesin değil: numara sistemde yok */
  unsure: { row: MikroQuoteRow; customer: Customer }[];
  /** Numara sistemde var ama başka müşteride (yanlış yazılmış numara olabilir) */
  otherFirm: { row: MikroQuoteRow; quote: Quote }[];
  /** Mikro'da siparişe alınmış (Kapalı), sistemde onaylı değil */
  notApproved: { row: MikroQuoteRow; quote: Quote }[];
  /** Mikro'da Kapalı, sistemde onaylı ama "Siparişe aldım" denmemiş */
  notProcessed: { row: MikroQuoteRow; quote: Quote }[];
  /** İskontosuz toplam Mikro'dakinden belirgin farklı (`sys` = sistemdeki); diğer listelerle birlikte olabilir */
  amountOff: { row: MikroQuoteRow; quote: Quote; sys: number }[];
  /** Sistemde onaylı, Mikro'da hâlâ açık (sipariş Mikro'ya işlenmemiş olabilir) */
  stillOpen: { row: MikroQuoteRow; quote: Quote }[];
  /** Sistemde kayıtlı olanların sayısı */
  found: number;
  /** Müşterisi sistemde olmayanlar (sayılmaz) */
  foreign: MikroQuoteRow[];
}

type Grid = { cells: string[]; /** PDF: bir önceki satıra bitişik mi */ near?: boolean }[];

const NO = /^[^\d]{0,8}0*(\d{4,6})(?:\s*[-/ ]\s*R\d+)?$/i;
const noOf = (s = '') => NO.exec(s.trim())?.[1] || '';
const hasText = (s = '') => s.replace(/[^\p{L}]/gu, '').length >= 3;
const MONEY = /^-?\d{1,3}(\.\d{3})*,\d{2,4}$|^-?\d+([.,]\d{1,4})?$/;
const amountOf = (s = '') => {
  const v = s.replace(/\s|TL|TRY|USD|EUR|[₺$€]/gi, '');
  if (!MONEY.test(v)) return undefined;
  const n = Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v);
  return Number.isFinite(n) ? n : undefined;
};
/** Excel hücresi: uzun küsurat ve 1.7E7 biçimi de okunur */
const numOf = (s = '') => amountOf(s) ?? (s.trim() && Number.isFinite(Number(s)) ? Math.round(Number(s) * 100) / 100 : undefined);
const dateOf = (s = '', serial = false) => {
  const m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/.exec(s) || null;
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const n = Number(s);
  return serial && n > 40000 && n < 60000 ? new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 864e5).toISOString().slice(0, 10) : undefined;
};
const currencyOf = (s = '') => (/usd|dolar|\$/i.test(s) ? 'USD' : /eur|avro|€/i.test(s) ? 'EUR' : /^(tl|try|₺|türk lirası)$/i.test(s.trim()) ? 'TL' : undefined);
const codeKey = (s = '') => { const v = s.trim().replace(/\*$/, ''); return /^\d{4}$/.test(v) ? v.padStart(5, '0') : v; };

const best = (scores: number[], min: number) => {
  let k = -1;
  scores.forEach((s, i) => { if (s >= min && (k < 0 || s > scores[k])) k = i; });
  return k;
};

/** Tablodan teklif satırları (test edilebilir olsun diye ayrı) */
export function rowsFromGrid(grid: Grid, quotes: Pick<Quote, 'quoteNumber'>[], customers: Customer[]): MikroQuoteRow[] {
  const nums = quotes.map(q => Number(noOf(revBase(q.quoteNumber)))).filter(Boolean);
  const lo = nums.length ? Math.min(...nums) : 1000, hi = nums.length ? Math.max(...nums) + 3000 : 999999;
  const known = new Set(nums.map(String));
  const codes = new Set(customers.map(c => codeKey(c.mikroCode)).filter(Boolean));
  const inRange = (s: string) => { const n = Number(noOf(s)); return n >= lo && n <= hi; };
  const width = Math.max(0, ...grid.map(r => r.cells.length));
  const cols = Array.from({ length: width }, (_, i) => i);
  const col = (i: number) => grid.map(r => r.cells[i] || '').filter(Boolean);
  const share = (i: number, f: (s: string) => boolean) => { const v = col(i); return v.length ? v.filter(f).length / v.length : 0; };

  // Başlık: içinde "teklif/evrak/sıra no", "cari", "tarih" gibi en çok sütun adı geçen satır
  const HEAD = /unvan|cari|musteri|firma|tarih|evrak|teklif|belge|tutar|toplam|doviz|kod/;
  let head = -1, headHits = 1;
  grid.slice(0, 60).forEach((r, i) => {
    const hits = r.cells.filter(c => c && c.length < 40 && !/\d{3}/.test(c) && HEAD.test(foldName(c))).length;
    if (hits > headHits) { headHits = hits; head = i; }
  });
  const h = cols.map(i => (head >= 0 ? foldName(grid[head].cells[i] || '') : ''));

  const noCol = best(cols.map(i => {
    const r = share(i, inRange);
    if (r < 0.4) return 0;
    const title = /(teklif|evrak|belge).*(no|sira)|^(sira|teklif) ?no|^(sira|no)$/.test(h[i]) ? 1 : /kod|tarih|tutar|toplam/.test(h[i]) ? -1 : 0;
    return r + share(i, s => known.has(noOf(s))) + title - (/teklif|evrak|belge|^sira/.test(h[i]) ? 0 : share(i, s => codes.has(codeKey(s))));
  }), 0.4);
  if (noCol < 0) return [];
  const body = grid.map((r, i) => ({ r, i })).filter(x => x.i > head && inRange(x.r.cells[noCol] || ''));
  const bodyShare = (i: number, f: (s: string) => boolean) => (body.length ? body.filter(x => f(x.r.cells[i] || '')).length / body.length : 0);

  const exact = exactMatcher(customers);
  const others = cols.filter(i => i !== noCol);
  const score = (f: (i: number) => number) => cols.map(i => (others.includes(i) ? f(i) : 0));
  const codeCol = best(score(i => (/kod/.test(h[i]) && !/stok|urun|malzeme|temsilci|plasiyer|satici|proje|depo|sorumlu|isemri/.test(h[i]) ? 0.5 : 0) + 2 * bodyShare(i, s => codes.has(codeKey(s)))), 0.4);
  const nameCol = best(score(i => {
    const text = bodyShare(i, hasText);
    // Her satırda aynı olan ad müşteri değildir (Mikro'daki "Firma unvanı" = bizim firma)
    if (body.length > 3 && new Set(body.map(x => x.r.cells[i])).size === 1) return 0;
    return i === codeCol || text < 0.4 ? 0 : text * 0.5 + 3 * bodyShare(i, s => !!exact(s)) + (/unvan|cari|musteri|firma/.test(h[i]) && !/kod|temsilci|grup/.test(h[i]) ? 1 : 0);
  }), 0.2);
  const dateCol = best(score(i => (/tarih/.test(h[i]) && !/teslim|vade|gecerli|bitis|onay/.test(h[i]) ? 1 : 0) + bodyShare(i, s => !!dateOf(s))), 0.5);
  const head1 = (...res: RegExp[]) => { for (const re of res) { const i = others.find(k => re.test(h[k]) && !/kod/.test(h[k])); if (i !== undefined) return i; } return -1; };
  const amountCol = head1(/genel ?toplam|yekun/, /kdv ?(li|dahil)/, /toplam/, /tutar|meblag/);
  const curCol = head1(/doviz|para bir|cinsi?$/);
  const byCol = head1(/teklifi veren|hazirlayan|plasiyer|temsilci|satici|personel|kullanici|sorumlu/);
  const stateCol = head1(/^durum/);
  const doneCol = head1(/tamamlanan/);
  const grossCol = head1(/^brut/);
  const linesCol = head1(/satir say/);

  const out = new Map<string, MikroQuoteRow>();
  body.forEach(({ r, i }, k) => {
    const g = (c: number) => (c >= 0 ? (r.cells[c] || '').replace(/\s+/g, ' ').trim() : '');
    let title = g(nameCol);
    // PDF'te ünvan alt satıra taşmış olabilir
    const end = body[k + 1]?.i ?? grid.length;
    if (nameCol >= 0) for (let j = i + 1; j < end && grid[j].near && grid[j].cells.filter(Boolean).length === 1 && grid[j].cells[nameCol]; j++) title += ` ${grid[j].cells[nameCol]}`;
    if (!title) title = r.cells.filter((c, x) => x !== noCol && hasText(c || '')).sort((a, b) => b.length - a.length)[0] || '';
    const no = noOf(g(noCol));
    const row: MikroQuoteRow = {
      no, title: title.trim(), code: g(codeCol) || undefined, date: dateOf(g(dateCol), true),
      // PDF'te sağa yaslı tutarlar sütunlara dağılır: satırdaki son kuruşlu rakam
      amount: amountOf(g(amountCol)) ?? (r.near !== undefined ? amountOf([...r.cells].reverse().find(c => /,\d{2}$/.test(c || ''))) : undefined),
      currency: currencyOf(g(curCol)) || currencyOf(g(amountCol)), by: g(byCol) || undefined,
      gross: numOf(g(grossCol)), lines: numOf(g(linesCol)),
      closed: /^kapali/.test(foldName(g(stateCol))) ? true : /^acik/.test(foldName(g(stateCol))) ? false : undefined,
    };
    if (row.closed === false && (amountOf(g(doneCol)) || 0) > 0) row.partial = true;
    const prev = out.get(no);
    if (!prev) out.set(no, row);
    // Liste kalem kalemse aynı numara tekrar eder: tutar satır tutarı olabilir, gösterilmez
    else { if (prev.amount !== row.amount) prev.amount = undefined; if (prev.gross !== row.gross) prev.gross = undefined; }
  });
  return [...out.values()].filter(r => r.title || r.code);
}

/** PDF yazı parçaları → satır/sütun tablosu */
export function gridFromPdf(pages: { items: { s: string; x: number; y: number; w: number; h: number }[] }[]): Grid {
  const lines: { y: number; page: number; cells: { s: string; x: number; r: number }[] }[] = [];
  pages.forEach((p, page) => {
    const mine: typeof lines = [];
    for (const it of [...p.items].sort((a, b) => b.y - a.y || a.x - b.x)) {
      let l = mine[mine.length - 1];
      if (!l || Math.abs(l.y - it.y) > 3) { l = { y: it.y, page, cells: [] }; mine.push(l); }
      l.cells.push({ s: it.s.trim(), x: it.x, r: it.x + it.w });
    }
    for (const l of mine) {
      const merged: typeof l.cells = [];
      for (const c of l.cells.sort((a, b) => a.x - b.x)) {
        const p0 = merged[merged.length - 1];
        // Kelime kelime çizilmiş yazı tek hücredir; numara ve tarihler ayrı kalır
        if (p0 && c.x - p0.r < 3 && !/^\d{4,}$|^\d{1,2}[./]\d{1,2}[./]\d{4}$/.test(p0.s) && !/^\d{4,}$/.test(c.s)) { p0.s += ` ${c.s}`; p0.r = c.r; } else merged.push({ ...c });
      }
      l.cells = merged;
    }
    lines.push(...mine);
  });
  const starts: number[] = [];
  for (const x of lines.flatMap(l => l.cells.map(c => c.x)).sort((a, b) => a - b)) if (!starts.length || x - starts[starts.length - 1] > 7) starts.push(x);
  const colOf = (x: number) => { let k = 0; while (k + 1 < starts.length && starts[k + 1] <= x + 0.01) k++; return k; };
  return lines.map((l, i) => {
    const cells: string[] = starts.map(() => '');
    for (const c of l.cells) { const k = colOf(c.x); cells[k] = cells[k] ? `${cells[k]} ${c.s}` : c.s; }
    const p = lines[i - 1];
    return { cells, near: !!p && p.page === l.page && p.y - l.y < 14 };
  });
}

export async function readMikroQuotes(file: File, quotes: Quote[], customers: Customer[]): Promise<MikroQuoteRow[]> {
  const buf = await file.arrayBuffer();
  const sig = new Uint8Array(buf.slice(0, 4));
  let grid: Grid;
  if (sig[0] === 0x25 && sig[1] === 0x50) {
    grid = gridFromPdf(await pdfPagesWithItems(buf));
    if (!grid.length) throw new Error('PDF\'te yazı yok (resim olarak kaydedilmiş). Mikro\'dan Excel olarak alıp yükleyin.');
  } else if (sig[0] === 0x50 && sig[1] === 0x4b) {
    grid = readXlsxRows(buf).map(r => ({ cells: Array.from(r, c => (c == null ? '' : String(c).trim())) }));
  } else throw new Error('Bu dosya eski Excel (.xls) biçiminde. Excel\'de açıp "Farklı kaydet → .xlsx" yapın ya da PDF yükleyin.');
  const rows = rowsFromGrid(grid, quotes, customers);
  if (!rows.length) {
    logUnread(file.name, grid);
    throw new Error('Dosyada teklif numarası sütunu bulunamadı. Listede teklif no, cari ünvanı (varsa cari kodu) ve tarih olmalı.');
  }
  return rows;
}

/** Okunamayan listenin ilk satırları (okuyucuyu bu düzene göre düzeltebilmek için) */
function logUnread(name: string, grid: Grid) {
  supabase.from('activities').insert({
    id: `diag-mikroteklif-${Date.now()}`, action: 'Mikro teklif listesi okunamadı (tanı)',
    description: `v${__APP_VERSION__} · ${name} · ${grid.length} satır\n${grid.slice(0, 15).map(r => r.cells.join(' | ')).join('\n')}`.slice(0, 4000),
    author: 'isparta', timestamp: new Date().toISOString(), badge_color: 'slate',
  }).then(() => undefined, () => undefined);
}

/** Ünvan ↔ müşteri kesin eşleşme: birebir ya da biri diğerinin (listede kesilmiş) başı */
function exactMatcher(customers: Customer[]) {
  const keys = customers.flatMap(c => [c.mikroTitle, c.name].filter(Boolean).map(n => ({ k: nameKey(n!), c })));
  const full = new Map(keys.map(x => [x.k, x.c]));
  const cache = new Map<string, Customer | undefined>();
  return (title: string): Customer | undefined => {
    const t = nameKey(title);
    if (t.length < 4) return undefined;
    if (cache.has(t)) return cache.get(t);
    let hit = full.get(t);
    if (!hit) {
      const near = new Set(keys.filter(x => Math.min(x.k.length, t.length) >= 12 && (x.k.startsWith(t) || t.startsWith(x.k))).map(x => x.c));
      if (near.size === 1) hit = [...near][0]; // iki müşteriye birden uyuyorsa kesin değil
    }
    cache.set(t, hit);
    return hit;
  };
}

const words = (s: string) => foldName(s).split(/[^a-z0-9]+/).filter(w => w.length >= 3);
/** Müşteri adının ayırt edici kelimeleri ünvanda tam geçiyor mu ("Arma" ↔ "ARMAĞAN" benzer sayılmasın) */
const sameWords = (title: string, name: string) => {
  const t = new Set(words(title)), key = words(name).filter(w => !GENERIC.has(w));
  return key.length ? key.every(w => t.has(w)) : nameKey(title).startsWith(nameKey(name));
};

/** Bundan büyük fark uyarılır (sunucuda private.mikro_amount_off ile aynı) */
const AMOUNT_GAP = 0.05;
/** Mikro "Brüt Fiyat" ile aynı hesap: miktar × liste fiyatı, dövizler çevrilmeden */
const grossOf = (q: Quote) => (q.items || []).reduce((t, i) => t + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0), 0);

const DAY = 864e5;

export function compareMikroQuotes(rows: MikroQuoteRow[], quotes: Quote[], customers: Customer[], marks: BossMark[] = []): MikroCompare {
  const byNo = new Map<string, Quote[]>();
  for (const q of quotes) { const n = noOf(revBase(q.quoteNumber)); if (n && !/^EK-/i.test(q.quoteNumber)) (byNo.get(n) || byNo.set(n, []).get(n)!).push(q); }
  // Aynı numaranın eski sürümü ayrı kayıtsa: onaylı olan, yoksa en yeni revize
  const pick = (no: string) => byNo.get(no)?.sort((a, b) => Number(b.status === 'onaylandi') - Number(a.status === 'onaylandi') || revOf(b.quoteNumber) - revOf(a.quoteNumber))[0];
  const byCode = new Map(customers.filter(c => c.mikroCode).map(c => [codeKey(c.mikroCode), c]));
  const byName = new Map(customers.map(c => [nameKey(c.name), c]));
  const exact = exactMatcher(customers);
  const similar = (title: string, name: string) => !!matchCustomer(title, [name]) || !!matchCustomer(name, [title]);

  // Bu listede sistemde bulunan teklifler, Mikro ünvanının hangi müşteri olduğunu da söyler
  const learned = new Map<string, Customer>();
  for (const r of rows) {
    const q = pick(r.no), c = q && byName.get(nameKey(q.customerName));
    if (c && similar(r.title, c.name)) learned.set(nameKey(r.title), c);
  }
  const sure = (r: MikroQuoteRow) => (r.code && byCode.get(codeKey(r.code))) || exact(r.title) || learned.get(nameKey(r.title));

  const bossQuote = new Map(marks.filter(m => m.kind === 'quote').map(m => [m.key, m]));
  const bossFirm = new Map(marks.filter(m => m.kind === 'firm').map(m => [m.key, m]));
  const tracked = new Set(quotes.map(q => nameKey(q.customerName)));
  const out: MikroCompare = { missing: [], boss: [], untracked: [], unsure: [], otherFirm: [], notApproved: [], notProcessed: [], amountOff: [], stillOpen: [], found: 0, foreign: [] };
  for (const row of rows) {
    const c = sure(row);
    const q = pick(row.no);
    if (q) {
      out.found++;
      if (c && nameKey(q.customerName) !== nameKey(c.name) && !similar(row.title, q.customerName)) { out.otherFirm.push({ row, quote: q }); continue; }
      const sys = grossOf(q);
      if (row.gross && sys && Math.abs(row.gross - sys) > AMOUNT_GAP * row.gross) out.amountOff.push({ row, quote: q, sys });
      if (row.closed && q.status !== 'onaylandi') out.notApproved.push({ row, quote: q });
      else if (row.closed && isOrderWaiting(q)) out.notProcessed.push({ row, quote: q });
      else if (row.closed === false && q.status === 'onaylandi') out.stillOpen.push({ row, quote: q });
      continue;
    }
    if (c && !tracked.has(nameKey(c.name))) { out.untracked.push({ row, customer: c }); continue; }
    if (c) {
      const mark = bossQuote.get(row.no) || (isOurs(row) ? undefined : bossFirm.get(c.id));
      if (mark) { out.boss.push({ row, customer: c, mark }); continue; }
      const t = row.date ? Date.parse(row.date) : NaN;
      const maybe = quotes.find(x => !noOf(revBase(x.quoteNumber.replace(/^EK-.*/i, '-'))) && nameKey(x.customerName) === nameKey(c.name) && Math.abs(Date.parse(x.createdAt) - t) <= 7 * DAY);
      out.missing.push({ row, customer: c, maybe });
      continue;
    }
    // Kodu olan satır, kodu bilinen başka bir müşteriye adından bağlanmaz
    const name = row.title && matchCustomer(row.title, customers.filter(x => (!row.code || !x.mikroCode) && sameWords(row.title, x.name)).map(x => x.name));
    const guess = name ? customers.find(x => x.name === name) : undefined;
    if (guess && bossQuote.has(row.no)) out.boss.push({ row, customer: guess, mark: bossQuote.get(row.no)!, unsure: true });
    else if (guess) out.unsure.push({ row, customer: guess }); else out.foreign.push(row);
  }
  const desc = (a: { row: MikroQuoteRow }, b: { row: MikroQuoteRow }) => Number(b.row.no) - Number(a.row.no);
  out.missing.sort(desc); out.boss.sort(desc); out.untracked.sort(desc); out.unsure.sort(desc); out.otherFirm.sort(desc); out.notApproved.sort(desc); out.notProcessed.sort(desc); out.amountOff.sort(desc); out.stillOpen.sort(desc);
  return out;
}
