/**
 * Yıl sonu / dönem raporu PDF'i (v1.70.0): sayfa resmi değil gerçek yazı ve çizim (jsPDF + Arimo), büyütünce bulanmaz.
 * Her sayfa tek konu: üstte bölüm adı, altında sonucu söyleyen başlık, sonra grafik ya da tablo.
 * Ölçüler mm (A4 dik), y yazıların taban çizgisidir.
 */
import type { jsPDF } from 'jspdf';
import { addArimo } from './pdfPageText';
import { openPdf } from './pdfQuote';
import { trNum } from './num';
import { MONTHS, PdfPart, SalesReport, compact, compareRows, deltaShort, longDate, pct, ratio, tl, trDate } from './salesReport';

const INK = '#0B2343', TEXT = '#334E6E', MUTE = '#6B7F99', LINE = '#E3EAF2', SOFT = '#F4F7FB';
const BLUE = '#006DBB', PALE = '#BFD3E6', GOOD = '#00806C', BAD = '#C2410C', NAVY = '#0B2343';
const W = 210, H = 297, L = 18, R = W - 18, CW = R - L;
const PT = 0.3528; // 1 punto = 0,3528 mm

type Opt = { size?: number; bold?: boolean; color?: string; align?: 'left' | 'right' | 'center'; max?: number };

/** jsPDF üstünde küçük çizim takımı */
class Kit {
  constructor(public pdf: jsPDF) {}
  font(size: number, bold = false) { this.pdf.setFont('Arimo', bold ? 'bold' : 'normal'); this.pdf.setFontSize(size); }
  width(s: string, size: number, bold = false) { this.font(size, bold); return this.pdf.getTextWidth(s); }
  fit(s: string, max: number, size: number, bold = false) {
    if (this.width(s, size, bold) <= max) return s;
    let t = s; while (t && this.width(`${t.trimEnd()}…`, size, bold) > max) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  }
  text(s: string, x: number, y: number, o: Opt = {}) {
    const size = o.size || 9;
    if (o.max) s = this.fit(s, o.max, size, o.bold);
    this.font(size, o.bold); this.pdf.setTextColor(o.color || INK);
    this.pdf.text(s, x, y, { align: o.align || 'left' });
  }
  /** Satırlara bölerek yazar, son satırın altındaki y'yi döndürür */
  para(s: string, x: number, y: number, w: number, o: Opt & { lead?: number } = {}) {
    const size = o.size || 9, lead = o.lead || size * PT * 1.45;
    this.font(size, o.bold);
    (this.pdf.splitTextToSize(s, w) as string[]).forEach(ln => { this.text(ln, x, y, o); y += lead; });
    return y;
  }
  rect(x: number, y: number, w: number, h: number, color: string, r = 0) {
    if (w <= 0 || h <= 0) return;
    this.pdf.setFillColor(color);
    const k = Math.min(r, w / 2, h / 2);
    if (k > 0.05) this.pdf.roundedRect(x, y, w, h, k, k, 'F'); else this.pdf.rect(x, y, w, h, 'F');
  }
  /** Sütun: üstü yuvarlak, tabanı düz */
  col(x: number, base: number, w: number, h: number, color: string) {
    if (h <= 0) return;
    const r = Math.min(0.9, h / 2, w / 2);
    this.rect(x, base - h, w, h, color, r); if (h > r) this.rect(x, base - h + r, w, h - r, color);
  }
  /** Yatay çubuk: sağ ucu yuvarlak */
  bar(x: number, y: number, w: number, h: number, color: string) {
    const r = Math.min(0.9, w / 2, h / 2);
    this.rect(x, y, w, h, color, r); if (w > r) this.rect(x, y, w - r, h, color);
  }
  line(x1: number, y1: number, x2: number, y2: number, color = LINE, w = 0.2, dash?: number[]) {
    this.pdf.setDrawColor(color); this.pdf.setLineWidth(w); this.pdf.setLineDashPattern(dash || [], 0);
    this.pdf.line(x1, y1, x2, y2); this.pdf.setLineDashPattern([], 0);
  }
}

const ticksOf = (max: number) => {
  if (!(max > 0)) return [0, 1];
  const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw)!;
  const out: number[] = []; for (let v = 0; v < max + step * 0.999; v += step) out.push(v);
  return out;
};

/** Sütun grafiği: 1-2 seri; `label` serisinin değeri sütunun üstüne yazılır */
function columns(k: Kit, y: number, h: number, labels: string[], series: { color: string; values: number[] }[], o: { label?: number; goal?: number } = {}) {
  const x0 = L + 12, w = R - x0, base = y + h, ticks = ticksOf(Math.max(o.goal || 0, ...series.flatMap(s => s.values))), top = ticks[ticks.length - 1];
  ticks.forEach(t => {
    const ty = base - (t / top) * h;
    k.line(x0, ty, R, ty, t ? LINE : '#B9C7D6', t ? 0.15 : 0.25);
    k.text(t ? compact(t) : '0', x0 - 2, ty + 1, { size: 7, color: MUTE, align: 'right' });
  });
  const gw = w / labels.length, bw = Math.min(6.2, (gw * 0.72) / series.length - 0.5), every = Math.ceil(labels.length / 14);
  const vals: [string, number, number][] = [];
  labels.forEach((lb, i) => {
    const gx = x0 + gw * i + (gw - bw * series.length - 0.6 * (series.length - 1)) / 2;
    series.forEach((s, si) => {
      const v = s.values[i] || 0, bh = (v / top) * h, x = gx + si * (bw + 0.6);
      k.col(x, base, bw, v > 0 ? Math.max(0.5, bh) : 0, s.color);
      if (o.label === si && v > 0 && labels.length <= 14) vals.push([trNum(v / 1e6, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), x + bw / 2, base - bh - 1.5]);
    });
    if (i % every === 0) k.text(lb, x0 + gw * i + gw / 2, base + 4.4, { size: 7.5, color: TEXT, align: 'center' });
  });
  if (o.goal) { const gy = base - (o.goal / top) * h; k.line(x0, gy, R, gy, TEXT, 0.35, [1.8, 1.2]); }
  // Rakam hedef çizgisinin üstüne gelirse altı beyazlanır (çizgi rakamı kesmesin)
  vals.forEach(([t, x, ty]) => { if (o.goal) { const w2 = k.width(t, 7) + 1.6; k.rect(x - w2 / 2, ty - 2.3, w2, 2.9, '#FFFFFF'); } k.text(t, x, ty, { size: 7, bold: true, align: 'center' }); });
  return base + 8;
}

function legend(k: Kit, x: number, y: number, items: { label: string; color: string; dash?: boolean }[]) {
  items.forEach(it => {
    if (it.dash) k.line(x, y - 1, x + 5, y - 1, it.color, 0.4, [1.4, 0.9]); else k.rect(x, y - 2.3, 2.6, 2.6, it.color, 0.6);
    const tx = x + (it.dash ? 6.5 : 4);
    k.text(it.label, tx, y, { size: 8, color: TEXT }); x = tx + k.width(it.label, 8) + 6;
  });
}

interface Col { label: string; w: number; right?: boolean; bold?: boolean; color?: string }
/** Sade tablo: yalnız ince satır çizgileri, zemin yok; sığmayan yazı sütunda kesilir */
function table(k: Kit, y: number, cols: Col[], rows: string[][], o: { rh?: number; size?: number; foot?: string[]; cell?: (r: number, c: number, x: number, y: number) => boolean; colorOf?: (r: number, c: number) => string | undefined } = {}) {
  const rh = o.rh || 6.6, size = o.size || 8.5;
  const at: number[] = []; let x = L; cols.forEach(c => { at.push(x); x += c.w; });
  const put = (cells: string[], ty: number, f: (c: number) => Opt, ri: number) => cells.forEach((s, c) => {
    if (ri >= 0 && o.cell?.(ri, c, at[c], ty)) return;
    k.text(s, cols[c].right ? at[c] + cols[c].w : at[c], ty, { size, align: cols[c].right ? 'right' : 'left', max: cols[c].w - (cols[c].right ? 1 : 2.5), ...f(c) });
  });
  put(cols.map(c => c.label), y, () => ({ size: 7.5, color: MUTE }), -1);
  y += 2.4; k.line(L, y, R, y, '#B9C7D6', 0.25);
  rows.forEach((r, ri) => {
    put(r, y + rh / 2 + size * PT * 0.36, c => ({ bold: cols[c].bold, color: o.colorOf?.(ri, c) || cols[c].color || INK }), ri);
    y += rh; k.line(L, y, R, y, LINE, 0.15);
  });
  if (o.foot) { put(o.foot, y + rh / 2 + size * PT * 0.36, () => ({ bold: true }), -1); y += rh; k.line(L, y, R, y, INK, 0.3); }
  return y;
}

/** Yatay çubuk listesi: ad · çubuk · değer */
function bars(k: Kit, y: number, rows: { label: string; value: number; right: string; sub?: string }[], o: { labelW: number; rightW: number; rh?: number; color?: string }) {
  const rh = o.rh || 7.4, max = Math.max(1, ...rows.map(r => r.value)), bx = L + o.labelW, bw = CW - o.labelW - o.rightW - 3;
  rows.forEach(r => {
    const mid = y + rh / 2;
    k.text(r.label, L, mid + 1.1, { size: 8.8, max: o.labelW - 3 });
    k.rect(bx, mid - 1.6, bw, 3.2, SOFT, 0.9);
    k.bar(bx, mid - 1.6, Math.max(0.6, (r.value / max) * bw), 3.2, o.color || BLUE);
    k.text(r.right, R, mid + 1.1, { size: 8.8, bold: true, align: 'right' });
    if (r.sub) k.text(r.sub, R - o.rightW + 1, mid + 1.1, { size: 8, color: MUTE });
    y += rh;
  });
  return y;
}

/** Sayfa içi alt başlık */
const sub = (k: Kit, s: string, y: number, note?: string) => {
  k.text(s, L, y, { size: 11, bold: true });
  if (note) k.text(note, L, y + 4.6, { size: 8, color: MUTE, max: CW });
  return y + (note ? 11 : 7);
};

function cover(k: Kit, r: SalesReport, by: { name: string; title: string }, logo: string | null) {
  const { pdf } = k;
  k.rect(0, 0, W, H, NAVY);
  if (logo) pdf.addImage(logo, 'PNG', L, 22, 50, 9.02);
  // Kapak grafiği: dönemin gerçek aylık satışları
  const ms = r.months.slice(-24), max = Math.max(1, ...ms.map(m => m.okAmt)), gw = CW / ms.length, base = 198;
  if (ms.length > 1) ms.forEach((m, i) => {
    const h = Math.max(0.8, (m.okAmt / max) * 78), w = Math.min(gw * 0.62, 12), x = L + gw * i + (gw - w) / 2;
    k.col(x, base, w, h, m.ym === r.best?.ym ? '#4DB2F0' : '#1F4C7F');
    if (ms.length <= 14) k.text(MONTHS[Number(m.ym.slice(5, 7)) - 1].slice(0, 3), x + w / 2, base + 5.5, { size: 8, color: '#8FB4D6', align: 'center' });
  });
  const [head, tail] = r.period.kind === 'year' ? [String(r.period.year), r.title.replace(`${r.period.year} `, '')] : [r.period.kind === 'custom' ? 'Dönem' : r.title.replace(/ Rapor(u)?$/, ''), 'Satış Raporu'];
  k.text(head, L - (head.length === 4 ? 1 : 0), 74, { size: head.length === 4 ? 76 : 32, bold: true, color: '#FFFFFF', max: CW });
  k.text(tail, L, 90, { size: 25, color: '#CFE3F5' });
  if (ms.length > 1) k.text('Aylık onaylanan satış', L, 104, { size: 8.5, color: '#8FB4D6' });
  k.line(L, 222, R, 222, '#2B5A8E', 0.25);
  const facts: [string, string][] = [['Onaylanan satış', tl(r.cur.okAmt)], ['Tahsilat', tl(r.cur.col)], ['Satış oranı', pct(r.winN)]];
  [L, L + 68, L + 132].forEach((x, i) => {
    k.text(facts[i][0], x, 231, { size: 8.5, color: '#8FB4D6' });
    k.text(facts[i][1], x, 238.5, { size: 14, bold: true, color: '#FFFFFF' });
  });
  if (r.cur.n) k.text(`${trNum(r.cur.n)} teklifin ${trNum(r.cur.okN)} tanesi`, L + 132, 244, { size: 8.5, color: '#8FB4D6' });
  k.text(by.name, L, 268, { size: 10.5, bold: true, color: '#FFFFFF' });
  k.text(by.title, L, 273.5, { size: 8.5, color: '#8FB4D6' });
  k.text(r.text, R, 268, { size: 10.5, bold: true, color: '#FFFFFF', align: 'right' });
  k.text('Tutarlar TL, KDV dahil', R, 273.5, { size: 8.5, color: '#8FB4D6', align: 'right' });
}

export interface ReportPdfOptions { parts?: PdfPart[]; note?: string; by: { name: string; title: string } }

export async function drawSalesReport(r: SalesReport, o: ReportPdfOptions): Promise<jsPDF> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({ title: `Enyap Isı ${r.title}`, author: o.by.name, creator: 'Enyap Isı' });
  await addArimo(pdf);
  const k = new Kit(pdf);
  const on = (p: PdfPart) => !o.parts || o.parts.includes(p);
  const logo = await fetch('/logo-dark.png').then(x => (x.ok ? x.blob() : null)).then(b => b && new Promise<string>(res => { const f = new FileReader(); f.onload = () => res(String(f.result)); f.readAsDataURL(b); })).catch(() => null);
  cover(k, r, o.by, logo);

  const page = (section: string, title: string, lead?: string) => {
    pdf.addPage();
    k.text(section, L, 20, { size: 9, bold: true, color: BLUE });
    let y = k.para(title, L, 29, CW, { size: 18, bold: true, lead: 7.6 });
    if (lead) y = k.para(lead, L, y - 0.6, CW, { size: 9.5, color: TEXT });
    return y + 5;
  };
  const { cur, prev, goal } = r;

  // ---- Özet ----
  let y = page('Özet', r.headline.summary);
  k.text('Onaylanan satış', L, y, { size: 9.5, color: MUTE });
  k.text(tl(cur.okAmt), L, y + 12, { size: 32, bold: true });
  y += 19;
  if (prev) {
    const up = prev.b.okAmt >= prev.a.okAmt, d = deltaShort(prev.b.okAmt, prev.a.okAmt), dw = k.width(d, 9.5, true);
    k.text(d, L, y, { size: 9.5, bold: true, color: up ? GOOD : BAD });
    k.text(prev.full ? 'geçen yılın aynı dönemine göre' : `geçen yılın aynı tarihlerine göre (${trDate(prev.curFrom).slice(0, 5)} – ${trDate(prev.curTo).slice(0, 5)}: ${tl(prev.a.okAmt)} → ${tl(prev.b.okAmt)})`, L + dw + 2, y, { size: 9.5, color: TEXT, max: CW - dw - 2 });
    y += 4;
  }
  y += 6; k.line(L, y, R, y); y += 8;
  const facts: [string, string, string][] = [
    ['Verilen teklif', tl(cur.amt), `${trNum(cur.n)} teklif, ${trNum(cur.firms)} firma`],
    ['Satış oranı', pct(r.winN), `${trNum(cur.okN)} teklif satışa döndü`],
    ['Satın alan firma', trNum(cur.okFirms), r.fresh.length ? `${trNum(r.fresh.filter(f => f.okN).length)} tanesi ilk kez aldı` : `${trNum(cur.firms)} firmaya teklif verildi`],
    ['Tahsilat', tl(cur.col), `${trNum(cur.colN)} tahsilat`],
    ['Saha harcaması', tl(cur.exp), `${trNum(cur.expN)} kayıt`],
    ['Karar bekleyen teklif', tl(r.open.pendingAmt), `${trNum(r.open.pendingN)} teklif`],
  ];
  const cx = [L, L + 62, L + 124];
  facts.forEach(([a, b, c], i) => {
    const x = cx[i % 3], yy = y + Math.floor(i / 3) * 21;
    k.text(a, x, yy, { size: 8.5, color: MUTE });
    k.text(b, x, yy + 6.6, { size: 13, bold: true });
    k.text(c, x, yy + 11.4, { size: 8.5, color: TEXT, max: 52 });
  });
  y += 38; k.line(L, y, R, y); y += 9;
  if (goal) {
    y = sub(k, 'Hedefe göre', y, `Uygulamadaki aylık hedef × ${goal.months} ay`);
    ([['Satış', cur.okAmt, goal.sales], ['Tahsilat', cur.col, goal.col]] as [string, number, number][]).filter(g => g[2] > 0).forEach(([a, v, g]) => {
      const rr = ratio(v, g), bw = CW - 24 - 78;
      k.text(a, L, y + 1.1, { size: 9 });
      k.rect(L + 24, y - 1.8, bw, 3.6, '#DCE9F5', 1); k.bar(L + 24, y - 1.8, bw * Math.min(1, rr), 3.6, BLUE);
      k.text(pct(rr), L + 24 + bw + 4, y + 1.2, { size: 10, bold: true });
      k.text(`${tl(v)} / ${compact(g)}`, R, y + 1.1, { size: 8.5, color: TEXT, align: 'right' });
      y += 7.5;
    });
    y += 5;
  }
  y = sub(k, r.period.kind === 'year' ? 'Yılın özeti' : 'Dönemin özeti', y);
  r.summary.forEach(s => { k.rect(L, y - 2.1, 1.6, 1.6, BLUE, 0.4); y = k.para(s, L + 5, y, CW - 5, { size: 9.5, color: TEXT }) + 1.6; });
  if (o.note?.trim()) {
    y += 4;
    k.font(9.5); const lines = (pdf.splitTextToSize(o.note.trim(), CW - 14) as string[]).slice(0, Math.max(1, Math.floor((272 - y - 14) / 4.86)));
    const bh = lines.length * 4.86 + 13;
    k.rect(L, y, CW, bh, SOFT, 2);
    k.text('Değerlendirme', L + 7, y + 7, { size: 9.5, bold: true });
    lines.forEach((ln, i) => k.text(ln, L + 7, y + 12.6 + i * 4.86, { size: 9.5, color: TEXT }));
  }

  // ---- Aylar ----
  if (on('months') && r.months.length > 1) {
    y = page('Aylar', r.headline.months, 'Sütunların üstündeki rakam o ay verilen tekliflerden satışa dönen tutardır (milyon TL).');
    legend(k, L, y, [{ label: 'Onaylanan satış', color: BLUE }, ...(goal?.monthly ? [{ label: `Aylık hedef ${compact(goal.monthly)}`, color: TEXT, dash: true }] : [])]);
    y = columns(k, y + 9, 62, r.months.map(m => (r.months.length <= 14 ? MONTHS[Number(m.ym.slice(5, 7)) - 1].slice(0, 3) : `${m.ym.slice(5, 7)}.${m.ym.slice(2, 4)}`)), [{ color: BLUE, values: r.months.map(m => m.okAmt) }], { label: 0, goal: goal?.monthly });
    if (r.period.kind === 'year') {
      y += 5; k.line(L, y, R, y); y += 7;
      [0, 1, 2, 3].forEach(q => {
        const ms = r.months.filter(m => Math.ceil(Number(m.ym.slice(5, 7)) / 3) === q + 1), v = ms.reduce((a, m) => a + m.okAmt, 0), x = L + q * (CW / 4);
        k.text(`${q + 1}. çeyrek`, x, y, { size: 8.5, color: MUTE });
        k.text(ms.length ? tl(v) : '–', x, y + 6, { size: 10.5, bold: true });
        k.text(ms.length ? `satıştaki payı ${pct(ratio(v, cur.okAmt))}` : '', x, y + 10.6, { size: 8, color: TEXT });
      });
      y += 17;
    }
    y += 6;
    const ms = r.months.slice(-24), rh = ms.length > 14 ? 4.9 : 6.2;
    table(k, y, [{ label: 'Ay', w: 27 }, { label: 'Teklif', w: 13, right: true }, { label: 'Satış', w: 13, right: true }, { label: 'Oran', w: 14, right: true }, { label: 'Teklif tutarı', w: 30, right: true }, { label: 'Onaylanan satış', w: 29, right: true, bold: true }, { label: 'Tahsilat', w: 28, right: true }, { label: 'Harcama', w: 20, right: true }],
      ms.map(m => [m.label, trNum(m.n), trNum(m.okN), m.n ? pct(ratio(m.okN, m.n)) : '–', tl(m.amt).slice(0, -3), tl(m.okAmt).slice(0, -3), tl(m.col).slice(0, -3), tl(m.exp).slice(0, -3)]),
      { rh, size: 8, foot: ms.length === r.months.length ? ['Toplam', trNum(cur.n), trNum(cur.okN), pct(r.winN), tl(cur.amt).slice(0, -3), tl(cur.okAmt).slice(0, -3), tl(cur.col).slice(0, -3), tl(cur.exp).slice(0, -3)] : undefined });
  }

  // ---- Geçen yıl ----
  if (on('compare') && prev) {
    const ya = prev.from.slice(0, 4), yb = prev.curFrom.slice(0, 4);
    y = page('Geçen yılla karşılaştırma', r.headline.compare, prev.full ? `${longDate(prev.from)} – ${longDate(prev.to)} ile ${longDate(prev.curFrom)} – ${longDate(prev.curTo)} karşılaştırıldı.`
      : `Uygulamada ${longDate(r.first)} öncesine ait kayıt yok. Karşılaştırma bu tarihten başlıyor: ${longDate(prev.from)} – ${longDate(prev.to)} ile ${longDate(prev.curFrom)} – ${longDate(prev.curTo)}.`);
    legend(k, L, y, [{ label: `${ya} onaylanan satış`, color: PALE }, { label: `${yb} onaylanan satış`, color: BLUE }]);
    y = columns(k, y + 9, 78, prev.months.map(m => m.label), [{ color: PALE, values: prev.months.map(m => m.a.okAmt) }, { color: BLUE, values: prev.months.map(m => m.b.okAmt) }], { label: 1 });
    y += 9;
    const rows = compareRows(prev);
    table(k, y, [{ label: '', w: 54 }, { label: ya, w: 44, right: true, color: TEXT }, { label: yb, w: 44, right: true, bold: true }, { label: 'Değişim', w: 32, right: true, bold: true }], rows.map(x => [x.label, x.a, x.b, x.d]),
      { rh: 8.4, size: 9.5, colorOf: (ri, c) => (c === 3 ? (rows[ri].good === null ? TEXT : rows[ri].good ? GOOD : BAD) : undefined) });
  }

  // ---- Müşteriler ----
  if (on('firms') && r.buyers.length) {
    y = page('Müşteriler', r.headline.firms, 'Onaylanan satışa göre sıralı; yeni müşteriler adın yanında işaretli.');
    const list = r.buyers.slice(0, 20), max = list[0].okAmt, bx = L + 100;
    const rest = r.buyers.slice(20);
    y = table(k, y, [{ label: '', w: 7, color: MUTE }, { label: 'Firma', w: 68 }, { label: 'Teklif / satış', w: 22, right: true, color: TEXT }, { label: '', w: 32 }, { label: 'Onaylanan satış', w: 31, right: true, bold: true }, { label: 'Pay', w: 14, right: true, color: TEXT }],
      list.map((f, i) => [String(i + 1), f.name, `${trNum(f.n)} / ${trNum(f.okN)}`, '', tl(f.okAmt), pct(ratio(f.okAmt, cur.okAmt))]),
      { rh: 9, size: 8.8, cell: (ri, c, x, ty) => {
        if (c === 3) { k.bar(bx, ty - 2.6, Math.max(0.5, (list[ri].okAmt / max) * 27), 3.2, BLUE); return true; }
        if (c !== 1) return false;
        // Firma adı kesilmez: sığmayan ikinci satıra iner
        k.font(8.4); const ls = pdf.splitTextToSize(list[ri].name, list[ri].isNew ? 57 : 65) as string[];
        ls.slice(0, 2).forEach((ln, i) => k.text(ln, x, ty + (ls.length > 1 ? i * 3.5 - 1.7 : 0), { size: 8.4 }));
        if (list[ri].isNew) { const n = Math.min(ls.length, 2) - 1; k.text('Yeni', x + k.width(ls[n], 8.4) + 2, ty + (n ? 1.8 : 0), { size: 7.5, bold: true, color: GOOD }); }
        return true;
      } });
    if (rest.length) k.text(`Diğer ${trNum(rest.length)} firma: ${tl(rest.reduce((a, f) => a + f.okAmt, 0))}`, R, y + 6, { size: 8.5, color: TEXT, align: 'right' });
    if (r.hidden.n) k.text(`Sıralamaya alınmayan ${trNum(r.hidden.n)} firma: ${tl(r.hidden.amt)}`, R, y + (rest.length ? 11 : 6), { size: 8.5, color: TEXT, align: 'right' });
    if (r.fresh.length) k.text(`İlk kez teklif verilen ${trNum(r.fresh.length)} firma, ${trNum(r.fresh.filter(f => f.okN).length)} tanesi satın aldı: ${tl(r.fresh.reduce((a, f) => a + f.okAmt, 0))}`, L, y + 6, { size: 8.5, color: TEXT });
  }

  // ---- Şehirler ----
  if (on('places') && r.cities.length) {
    y = page('Şehirler', r.headline.cities);
    const list = r.cities.filter(c => c.okAmt > 0).slice(0, 10);
    y = sub(k, 'Şehirlere göre onaylanan satış', y, 'Çubuğun yanında: verilen teklif ve satışa dönen adet');
    y = bars(k, y - 2, list.map(c => ({ label: c.label, value: c.okAmt, right: tl(c.okAmt), sub: `${trNum(c.n)} teklif, ${trNum(c.okN)} satış` })), { labelW: 36, rightW: 72 });
    if (r.cityRates.length > 1) {
      y += 9;
      y = sub(k, 'Şehirlere göre satış oranı', y, '1 milyon TL altındaki işler, adet olarak; en az 10 teklif verilen şehirler');
      r.cityRates.slice(0, 10).forEach(c => {
        const rr = ratio(c.okN, c.n), bx = L + 36, bw = 66, mid = y + 2;
        k.text(c.label, L, mid + 1.1, { size: 9, max: 34 });
        k.rect(bx, mid - 2, bw, 4, '#DCE9F5', 1); if (rr > 0) k.bar(bx, mid - 2, bw * rr, 4, BLUE);
        k.text(pct(rr), bx + bw + 4, mid + 1.3, { size: 10, bold: true });
        k.text(`${trNum(c.n)} teklif, ${trNum(c.okN)} satış`, R, mid + 1.1, { size: 8.5, color: TEXT, align: 'right' });
        y += 8;
      });
    }
  }

  // ---- Ürünler ----
  if (on('products') && r.products.byValue.length) {
    y = page('Ürünler', r.headline.products, 'Onaylanan tekliflerin kalemlerinden; tutarlar KDV dahil.');
    const list = (title: string, note: string, l: typeof r.products.byValue, qtyFirst: boolean) => {
      y = sub(k, title, y, note);
      y = table(k, y, [{ label: '', w: 7, color: MUTE }, { label: 'Ürün', w: 98 }, { label: qtyFirst ? 'Adet' : 'Miktar', w: 24, right: true, bold: qtyFirst, color: qtyFirst ? undefined : TEXT }, { label: 'Teklif', w: 13, right: true, color: TEXT }, { label: 'Tutar', w: 32, right: true, bold: !qtyFirst, color: qtyFirst ? TEXT : undefined }],
        l.map((p, i) => [String(i + 1), p.label, `${trNum(p.qty, { maximumFractionDigits: 2 })}${qtyFirst ? '' : ` ${p.unit}`}`, trNum(p.n), tl(p.value)]), { rh: 7.8, size: 8.6 }) + 11;
    };
    list('Tutara göre en çok satan 10 ürün', 'En çok ciro getiren ürünler', r.products.byValue, false);
    if (r.products.byQty.length) list('Adede göre en çok satan 10 ürün', 'Yalnız birimi adet olan kalemler', r.products.byQty, true);
  }

  // ---- Satışa dönmeyenler ----
  if (on('lost') && cur.n) {
    y = page('Satışa dönmeyen teklifler', r.headline.sizes, 'Küçük ve orta boy işlerle büyük projelerin satış oranı ayrı okunmalı; tutar olarak kaybın büyük kısmı en üst gruptan gelir.'.replace(/;.*$/, r.sizes[3].n && ratio(r.sizes[3].amt - r.sizes[3].okAmt, cur.amt - cur.okAmt) > 0.5 ? `; satışa dönmeyen tutarın ${pct(ratio(r.sizes[3].amt - r.sizes[3].okAmt, cur.amt - cur.okAmt))} kısmı 1 milyon TL üstü işlerde.` : '.'));
    y = sub(k, 'İş büyüklüğüne göre satış oranı', y, 'Her satır: verilen tekliflerin adet olarak ne kadarı satışa döndü');
    r.sizes.forEach(s => {
      const rr = ratio(s.okN, s.n), bx = L + 46, bw = 56, mid = y + 4;
      k.text(s.label, L, mid + 1.1, { size: 9 });
      k.rect(bx, mid - 2, bw, 4, '#DCE9F5', 1); k.bar(bx, mid - 2, bw * rr, 4, BLUE);
      k.text(s.n ? pct(rr) : '–', bx + bw + 4, mid + 1.3, { size: 10, bold: true });
      k.text(`${trNum(s.n)} teklif, ${trNum(s.okN)} satış`, bx + bw + 17, mid + 1.1, { size: 8.5, color: TEXT });
      k.text(tl(s.okAmt).slice(0, -3), R, mid + 1.1, { size: 8.5, align: 'right' });
      y += 9;
    });
    y += 9;
    const op = r.open;
    y = sub(k, 'Teklifler şu an ne durumda?', y, 'Tutara göre, dönemde verilen bütün teklifler');
    const parts = [{ label: 'Satışa döndü', n: cur.okN, v: cur.okAmt, c: BLUE }, { label: 'Karar bekliyor', n: op.pendingN, v: op.pendingAmt, c: '#6FB1E0' }, { label: 'Beklenmiyor', n: op.passiveN, v: op.passiveAmt, c: '#C3CEDA' }, { label: 'İptal', n: op.cancelledN, v: op.cancelledAmt, c: '#C2410C' }].filter(p => p.n);
    let x = L; const tot = Math.max(1, cur.amt), usable = CW - 0.7 * (parts.length - 1);
    parts.forEach(p => { const w = Math.max(0.6, (p.v / tot) * usable); k.rect(x, y - 1, w, 8, p.c, 1); x += w + 0.7; });
    y += 13;
    parts.forEach((p, i) => {
      const px = L + i * (CW / 4);
      k.rect(px, y - 2.3, 2.6, 2.6, p.c, 0.6);
      k.text(p.label, px + 4, y, { size: 8.5, color: TEXT });
      k.text(tl(p.v), px, y + 5.4, { size: 9.5, bold: true, max: CW / 4 - 2 });
      k.text(`${trNum(p.n)} teklif, ${pct(p.v / tot)}`, px, y + 9.8, { size: 8, color: MUTE });
    });
    y += 21;
    if (op.reasons.length) {
      y = sub(k, 'Artık beklenmeyen tekliflerin nedeni', y, op.reasons.some(g => !g.known) ? '"Diğer": ayrı bir neden yazılmamış teklifler' : undefined);
      table(k, y, [{ label: 'Neden', w: 74 }, { label: 'Teklif', w: 24, right: true }, { label: 'Tutar', w: 48, right: true, bold: true }, { label: 'Pay', w: 28, right: true, color: TEXT }],
        op.reasons.slice(0, 7).map(g => [g.label, trNum(g.n), tl(g.value), pct(ratio(g.value, op.passiveAmt))]), { rh: 7, size: 9, colorOf: ri => (op.reasons[ri].known ? undefined : MUTE) });
    }
  }

  // ---- Tahsilat ve harcama ----
  if (on('money') && (cur.col > 0 || cur.exp > 0)) {
    y = page('Tahsilat ve harcama', r.headline.money, 'Tahsilat önceki dönemin alacağını ve teklifsiz satışları da içerebilir; satışla birebir karşılaştırılmaz.');
    if (r.months.length > 1) {
      legend(k, L, y, [{ label: 'Aylık tahsilat (milyon TL)', color: BLUE }]);
      y = columns(k, y + 9, 50, r.months.map(m => (r.months.length <= 14 ? MONTHS[Number(m.ym.slice(5, 7)) - 1].slice(0, 3) : `${m.ym.slice(5, 7)}.${m.ym.slice(2, 4)}`)), [{ color: BLUE, values: r.months.map(m => m.col) }], { label: 0 }) + 7;
    }
    y = sub(k, 'Ödeme şekline göre tahsilat', y);
    y = bars(k, y - 2, r.methods.slice(0, 6).map(m => ({ label: m.label, value: m.value, right: tl(m.value), sub: `${trNum(m.n)} kayıt, ${pct(ratio(m.value, cur.col))}` })), { labelW: 36, rightW: 68 }) + 8;
    if (r.categories.length) {
      y = sub(k, r.headline.expense, y, `Toplam ${tl(cur.exp)}, ${trNum(cur.expN)} kayıt. Yakıt, konaklama ve yemek gibi saha giderleri.`);
      bars(k, y - 2, r.categories.slice(0, 7).map(m => ({ label: m.label, value: m.value, right: tl(m.value), sub: `${trNum(m.n)} kayıt, ${pct(ratio(m.value, cur.exp))}` })), { labelW: 36, rightW: 68, color: '#5B7FA6' });
    }
  }

  // ---- Gelecek dönem ----
  if (on('plan') && r.plan.length) {
    y = page('Gelecek dönem', r.planTitle, 'Bu raporun rakamlarından ve sahadaki tespitlerden çıkan noktalar.');
    r.plan.forEach((p, i) => {
      k.text(String(i + 1), L, y + 1, { size: 20, bold: true, color: PALE });
      k.text(p.title, L + 12, y - 0.6, { size: 11.5, bold: true });
      y = k.para(p.text, L + 12, y + 5, CW - 12, { size: 9.8, color: TEXT }) + 7.5;
    });
    y = Math.max(y + 2, 222);
    k.line(L, y, R, y); y += 7;
    k.text('Rakamlar nasıl hesaplandı?', L, y, { size: 9, bold: true }); y += 5;
    r.notes.forEach(n => { y = k.para(n, L, y, CW, { size: 7.8, color: MUTE, lead: 3.8 }) + 0.9; });
  }

  // Alt bilgi
  const N = pdf.getNumberOfPages();
  for (let i = 2; i <= N; i++) {
    pdf.setPage(i);
    k.text(`Enyap Isı Sistemleri · ${r.title}`, L, H - 11, { size: 7.5, color: MUTE });
    k.text(`${i} / ${N}`, R, H - 11, { size: 7.5, color: MUTE, align: 'right' });
  }
  return pdf;
}

/** PDF dosyası + ekrandaki önizleme için sayfa resimleri (önizleme PDF'in kendisinden çizilir) */
export async function buildSalesReportPdf(r: SalesReport, o: ReportPdfOptions, preview = true) {
  const pdf = await drawSalesReport(r, o);
  const buf = pdf.output('arraybuffer');
  const file = new File([buf], `Enyap ${r.title}${r.period.kind === 'custom' ? ` ${trDate(r.from)}-${trDate(r.to)}` : ''}.pdf`, { type: 'application/pdf' });
  const pages: string[] = [];
  if (preview) {
    const doc = await openPdf(buf.slice(0));
    try {
      for (let p = 1; p <= doc.numPages; p++) {
        const pg = await doc.getPage(p), vp = pg.getViewport({ scale: 2.2 });
        const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        await pg.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: vp }).promise;
        pages.push(c.toDataURL('image/jpeg', 0.9)); c.width = c.height = 0; pg.cleanup();
      }
    } finally { doc.loadingTask.destroy(); }
  }
  return { file, pages, title: r.title };
}
