/**
 * Yıl sonu / dönem raporu PDF'i (v1.70.0): sayfa resmi değil gerçek yazı ve çizim (jsPDF + Plus Jakarta Sans), büyütünce bulanmaz.
 * Kart düzeni (kullanıcının onayladığı "SON" örneği, 28.12.2026): kapakta tam genişlik banner, sayfalarda üstte logo + dönem, kartlarda simge + sonucu söyleyen başlık, altta sayfa no.
 * Ölçüler mm (A4 dik). Kartlar sayfayı doldurur: satır yüksekliği kalan yere göre hesaplanır.
 */
import type { jsPDF } from 'jspdf';
import regularUrl from '@expo-google-fonts/plus-jakarta-sans/400Regular/PlusJakartaSans_400Regular.ttf?url';
import semiUrl from '@expo-google-fonts/plus-jakarta-sans/600SemiBold/PlusJakartaSans_600SemiBold.ttf?url';
import boldUrl from '@expo-google-fonts/plus-jakarta-sans/800ExtraBold/PlusJakartaSans_800ExtraBold.ttf?url';
import thinItalicUrl from '@expo-google-fonts/plus-jakarta-sans/300Light_Italic/PlusJakartaSans_300Light_Italic.ttf?url';
import { addArimo } from './pdfPageText';
import { openPdf } from './pdfQuote';
import { trMoney, trNum } from './num';
import { REPORT_ICONS, ReportIcon } from './reportIcons';
import { MONTHS, MonthRow, PartRow, PdfPart, SalesReport, compact, compareRows, deltaShort, pct, ratio, tl, trDate, winRate } from './salesReport';

const NAVY = '#102A4E', BLUE = '#0879BF', TEAL = '#07A892', SKY = '#66B3E6', GREY = '#B7C8DB', RED = '#DC5F65', PALE = '#BBD5EA';
const TEXT = '#33496A', MUTE = '#63768F', EDGE = '#DCE7F2', LINE = '#E8EEF5', SOFT = '#F3F8FD', TRACK = '#E9EFF5';
const GOOD = '#00806C', BAD = '#C2410C', WHITE = '#FFFFFF';
const W = 210, H = 297, L = 9, R = W - 9, CW = R - L, TOP = 20, BOT = 283.5, GAP = 3.2;
const PT = 0.3528; // 1 punto = 0,3528 mm

type Weight = 'normal' | 'semi' | 'bold' | 'thinItalic';
type Opt = { size?: number; w?: Weight; color?: string; align?: 'left' | 'right' | 'center'; max?: number };

/** jsPDF üstünde küçük çizim takımı */
class Kit {
  constructor(public pdf: jsPDF) {}
  /** Rapor yazı tipinde olmayan harf (ör. "Ø") varsa o yazı Arimo ile basılır */
  private has(s: string) {
    this.pdf.setFont('Jakarta', 'normal');
    const map = (this.pdf.getFont() as unknown as { metadata?: { characterToGlyph?: (c: number) => number } }).metadata;
    return !map?.characterToGlyph || [...s].every(ch => map.characterToGlyph!(ch.codePointAt(0)!) > 0);
  }
  missing(list: string[]) { return list.some(s => !this.has(s)); }
  font(s: string, size: number, w: Weight = 'normal') {
    if (this.has(s)) this.pdf.setFont('Jakarta', w); else this.pdf.setFont('Arimo', w === 'normal' || w === 'thinItalic' ? 'normal' : 'bold');
    this.pdf.setFontSize(size);
  }
  width(s: string, size: number, w: Weight = 'normal') { this.font(s, size, w); return this.pdf.getTextWidth(s); }
  fit(s: string, max: number, size: number, w: Weight = 'normal') {
    if (this.width(s, size, w) <= max) return s;
    let t = s; while (t && this.width(`${t.trimEnd()}…`, size, w) > max) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  }
  text(s: string, x: number, y: number, o: Opt = {}) {
    const size = o.size || 8.5;
    if (o.max) s = this.fit(s, o.max, size, o.w);
    this.font(s, size, o.w); this.pdf.setTextColor(o.color || NAVY);
    this.pdf.text(s, x, y, { align: o.align || 'left' });
  }
  /** Yazıyı satırın ortasına (dikey) basar */
  mid(s: string, x: number, cy: number, o: Opt = {}) { this.text(s, x, cy + (o.size || 8.5) * PT * 0.36, o); }
  lines(s: string, w: number, size: number, wt: Weight = 'normal') { this.font(s, size, wt); return this.pdf.splitTextToSize(s, w) as string[]; }
  para(s: string, x: number, y: number, w: number, o: Opt & { lead?: number } = {}) {
    const size = o.size || 8.5, lead = o.lead || size * PT * 1.5;
    this.lines(s, w, size, o.w).forEach(ln => { this.text(ln, x, y, o); y += lead; });
    return y;
  }
  rect(x: number, y: number, w: number, h: number, color: string, r = 0) {
    if (w <= 0 || h <= 0) return;
    this.pdf.setFillColor(color);
    const k = Math.min(r, w / 2, h / 2);
    if (k > 0.05) this.pdf.roundedRect(x, y, w, h, k, k, 'F'); else this.pdf.rect(x, y, w, h, 'F');
  }
  line(x1: number, y1: number, x2: number, y2: number, color = LINE, w = 0.2, dash?: number[]) {
    this.pdf.setDrawColor(color); this.pdf.setLineWidth(w); this.pdf.setLineDashPattern(dash || [], 0);
    this.pdf.line(x1, y1, x2, y2); this.pdf.setLineDashPattern([], 0);
  }
  /** Kart: hafif gölge, ince kenar, yuvarlak köşe */
  card(x: number, y: number, w: number, h: number, o: { fill?: string; r?: number; top?: string; bottom?: string } = {}) {
    const r = o.r ?? 3;
    this.rect(x + 0.1, y + 0.5, w - 0.2, h, '#EBF1F7', r);
    if (o.top) { this.rect(x, y, w, h, o.top, r); this.rect(x, y + 0.7, w, h - 0.7, o.fill || WHITE, r); }
    if (o.bottom) { this.rect(x, y, w, h, o.bottom, r); this.rect(x, y, w, h - 0.7, o.fill || WHITE, r); }
    if (!o.top && !o.bottom) this.rect(x, y, w, h, o.fill || WHITE, r);
    if (!o.top && !o.bottom) { this.pdf.setDrawColor(EDGE); this.pdf.setLineWidth(0.25); this.pdf.roundedRect(x, y, w, h, r, r, 'S'); }
    else { this.pdf.setDrawColor(EDGE); this.pdf.setLineWidth(0.2); this.pdf.line(x, y + r, x, y + h - r); this.pdf.line(x + w, y + r, x + w, y + h - r); if (o.top) this.pdf.line(x + r, y + h, x + w - r, y + h); else this.pdf.line(x + r, y, x + w - r, y); }
  }
  /** Yatay çubuk (zeminli) */
  bar(x: number, cy: number, w: number, share: number, color: string, h = 2.6) {
    this.rect(x, cy - h / 2, w, h, TRACK, h / 2);
    if (share > 0) this.rect(x, cy - h / 2, Math.max(h * 0.45, Math.min(1, share) * w), h, color, h / 2);
  }
  /** Soldan sağa renk geçişi (ince dilimler) */
  fade(x: number, y: number, w: number, h: number, a: string, b: string, n = 90) {
    const c = (s: string) => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)), p = c(a), q = c(b);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), col = `#${p.map((v, j) => Math.round(v + (q[j] - v) * t).toString(16).padStart(2, '0')).join('')}`;
      this.rect(x + (w * i) / n, y, w / n + (i < n - 1 ? 0.15 : 0), h, col);
    }
  }
  /** Eğri kenarlı dolu şekil: başlangıç + üçüncü derece eğriler (mutlak ölçü) */
  shape(x: number, y: number, seg: number[][], color: string) {
    let px = x, py = y;
    const rel = seg.map(s => { const o = s.map((v, i) => v - (i % 2 ? py : px)); px = s[s.length - 2]; py = s[s.length - 1]; return o; });
    this.pdf.setFillColor(color); this.pdf.lines(rel, x, y, [1, 1], 'F', true);
  }
  icon(name: ReportIcon, x: number, y: number, size: number, color: string) {
    const f = size / 24, { pdf } = this;
    pdf.setDrawColor(color); pdf.setLineWidth(1.9 * f); pdf.setLineCap('round'); pdf.setLineJoin('round');
    REPORT_ICONS[name].forEach(d => outline(d).forEach(pts => {
      if (pts.length < 2) return;
      pdf.lines(pts.slice(1).map(([a, b], i) => [(a - pts[i][0]) * f, (b - pts[i][1]) * f]), x + pts[0][0] * f, y + pts[0][1] * f, [1, 1], 'S');
    }));
    pdf.setLineCap('butt'); pdf.setLineJoin('miter');
  }
  /** Zeminli simge kutusu */
  badge(name: ReportIcon, x: number, y: number, size: number, teal = false, fill?: string) {
    this.rect(x, y, size, size, fill || (teal ? '#E5F6F2' : '#E8F3FC'), size * 0.24);
    this.icon(name, x + size * 0.24, y + size * 0.24, size * 0.52, teal ? GOOD : BLUE);
  }
  tri(x: number, cy: number, up: boolean, color: string) {
    this.pdf.setFillColor(color); const s = 1;
    if (up) this.pdf.triangle(x, cy + s * 0.75, x + 2 * s, cy + s * 0.75, x + s, cy - s * 0.85, 'F'); else this.pdf.triangle(x, cy - s * 0.75, x + 2 * s, cy - s * 0.75, x + s, cy + s * 0.85, 'F');
  }
}

/** Simge yolunu tarayıcıya ölçtürüp noktalara çevirir (yay ve eğriler dahil) */
const outlines = new Map<string, [number, number][][]>();
function outline(d: string) {
  const hit = outlines.get(d); if (hit) return hit;
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d);
  const len = p.getTotalLength(), n = Math.max(2, Math.ceil(len / 0.4)), step = len / n;
  const out: [number, number][][] = [[]];
  for (let i = 0; i <= n; i++) {
    const { x, y } = p.getPointAtLength(i * step), cur = out[out.length - 1], last = cur[cur.length - 1];
    if (last && Math.hypot(x - last[0], y - last[1]) > step * 1.6 + 0.05) out.push([[x, y]]); else cur.push([x, y]);
  }
  // Çok kısa çizgi (nokta) görünsün
  if (len < 0.3) out[0] = [[out[0][0][0], out[0][0][1]], [out[0][0][0] + 0.02, out[0][0][1]]];
  outlines.set(d, out);
  return out;
}

const ticksOf = (max: number) => {
  if (!(max > 0)) return [0, 1];
  const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw)!;
  const out: number[] = []; for (let v = 0; v < max + step * 0.999; v += step) out.push(v);
  return out;
};
const monthLabel = (m: MonthRow, n: number) => (n <= 14 ? MONTHS[Number(m.ym.slice(5, 7)) - 1].slice(0, 3) : `${m.ym.slice(5, 7)}.${m.ym.slice(2, 4)}`);
const mn = (v: number) => trNum(v / 1e6, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

interface Serie { color: string; label?: string; values: number[]; top?: number }
/** Sütun grafiği: 1-2 seri, değerler sütunun üstünde (milyon), `top` en yüksek sütun, `goal` hedef çizgisi */
function columns(k: Kit, x: number, y: number, w: number, h: number, labels: string[], series: Serie[], goal?: number) {
  const x0 = x + 11, pw = w - 11, base = y + h - 5.5, ph = h - 9, ticks = ticksOf(Math.max(goal || 0, ...series.flatMap(s => s.values))), top = ticks[ticks.length - 1];
  ticks.forEach(t => {
    const ty = base - (t / top) * ph;
    k.line(x0, ty, x0 + pw, ty, t ? LINE : '#AFC2D6', t ? 0.2 : 0.3);
    k.mid(t ? compact(t) : '0', x0 - 2, ty, { size: 7, color: MUTE, align: 'right' });
  });
  const n = labels.length, gw = pw / n, bw = Math.min(n > 7 ? 8 : 10, (gw * 0.68) / series.length), every = Math.ceil(n / 16);
  const vals: [string, number, number, string][] = [];
  labels.forEach((lb, i) => {
    const gx = x0 + gw * i + (gw - bw * series.length - 0.8 * (series.length - 1)) / 2;
    series.forEach((s, si) => {
      const v = s.values[i] || 0, bh = (v / top) * ph, bx = gx + si * (bw + 0.8); if (!(v > 0)) return;
      const c = s.top === i ? NAVY : s.color, r = Math.min(1.1, bh / 2);
      k.rect(bx, base - bh, bw, bh, c, r); if (bh > r) k.rect(bx, base - bh + r, bw, bh - r, c);
      if (n <= 14) vals.push([mn(v), bx + bw / 2, base - bh - 1.6, series.length > 1 && si === 0 ? MUTE : NAVY]);
    });
    if (i % every === 0) k.text(lb, x0 + gw * i + gw / 2, base + 4.6, { size: 7.6, w: 'semi', align: 'center' });
  });
  if (goal) { const gy = base - (goal / top) * ph; k.line(x0, gy, x0 + pw, gy, TEAL, 0.45, [1.8, 1.2]); }
  // Rakam hedef çizgisine denk gelirse altı beyazlanır
  vals.forEach(([t, vx, vy, c]) => {
    if (goal) { const w2 = k.width(t, 7.6, 'bold') + 1.2, gy = base - (goal / top) * ph; if (gy > vy - 3.2 && gy < vy + 1) k.rect(vx - w2 / 2, vy - 2.5, w2, 3.1, WHITE); }
    k.text(t, vx, vy, { size: 7.6, w: 'bold', color: c, align: 'center' });
  });
}

function legend(k: Kit, x: number, cy: number, items: { label: string; color: string; dash?: boolean }[]) {
  items.forEach(it => {
    if (it.dash) k.rect(x, cy - 0.4, 4.4, 0.8, it.color, 0.4); else k.rect(x, cy - 1.3, 2.6, 2.6, it.color, 0.7);
    x += it.dash ? 6 : 4.2; k.mid(it.label, x, cy, { size: 7.8, w: 'semi', color: TEXT }); x += k.width(it.label, 7.8, 'semi') + 6;
  });
}

/** Kart başlığı: simge, başlık, açıklama. Altındaki y'yi döndürür */
function head(k: Kit, icon: ReportIcon, x: number, y: number, title: string, sub: string, teal = false, w = CW - 9) {
  k.badge(icon, x, y, 8.6, teal);
  let s = 13.4; while (s > 9.5 && k.width(title, s, 'bold') > w - 11.5) s -= 0.25;
  k.text(title, x + 11.3, y + (sub ? 3.9 : 5.8), { size: s, w: 'bold', max: w - 11.5 });
  if (sub) {
    let z = 8.7; while (z > 7 && k.width(sub, z) > w - 11.5) z -= 0.1;
    k.text(sub, x + 11.3, y + 8.3, { size: z, color: MUTE, max: w - 11.5 });
  }
  return y + 11.5;
}

interface Col { label: string; x: number; right?: boolean; w?: Weight; color?: string; max?: number }
/** Lacivert başlıklı, zebra satırlı tablo; x'ler mutlak ölçü. Özel hücre `cell` ile çizilir */
function table(k: Kit, x: number, y: number, w: number, cols: Col[], rows: string[][], o: { rh: number; size?: number; foot?: string[]; cell?: (r: number, c: number, cx: number, cy: number) => boolean }) {
  const hh = 6.6, size = o.size || 8.6;
  k.rect(x, y, w, hh, NAVY, 1.6); k.rect(x, y + hh - 2, w, 2, NAVY);
  cols.forEach(c => k.mid(c.label, c.x, y + hh / 2, { size: 8, w: 'semi', color: WHITE, align: c.right ? 'right' : 'left' }));
  y += hh;
  rows.forEach((r, ri) => {
    if (ri % 2) k.rect(x, y, w, o.rh, SOFT);
    const cy = y + o.rh / 2;
    cols.forEach((c, ci) => { if (!o.cell?.(ri, ci, c.x, cy)) k.mid(r[ci], c.x, cy, { size, w: c.w, color: c.color || NAVY, align: c.right ? 'right' : 'left', max: c.max }); });
    y += o.rh;
    if (ri < rows.length - 1) k.line(x, y, x + w, y, LINE, 0.15);
  });
  if (o.foot) {
    k.rect(x, y, w, o.rh + 0.4, SOFT); k.line(x, y, x + w, y, BLUE, 0.4);
    cols.forEach((c, ci) => { if (!o.cell?.(-1, ci, c.x, y + o.rh / 2)) k.mid(o.foot![ci], c.x, y + o.rh / 2, { size, w: 'bold', align: c.right ? 'right' : 'left' }); });
    y += o.rh;
  }
  return y;
}

/** Ayrıntılı döküm: renk, ad, çubuk, pay, kayıt sayısı, ortalama, tutar + toplam satırı */
const detailH = (n: number, rh: number) => 5.5 + (n + 1) * rh;
function detail(k: Kit, x: number, y: number, w: number, rows: PartRow[], names: [string, string, string], colors: string[], rh: number) {
  const r = x + w, max = Math.max(...rows.map(v => v.value), 1), sum = rows.reduce((a, v) => a + v.value, 0), n = rows.reduce((a, v) => a + v.n, 0);
  const at = { bar: x + 40, pay: x + 106, n: x + 121, avg: x + 152 }, h = { size: 8, w: 'semi' as Weight, color: MUTE };
  k.text(names[0], x, y + 2.4, h); k.text('Pay', at.pay, y + 2.4, { ...h, align: 'right' }); k.text(names[1], at.n, y + 2.4, { ...h, align: 'right' }); k.text(names[2], at.avg, y + 2.4, { ...h, align: 'right' }); k.text('Tutar', r, y + 2.4, { ...h, align: 'right' });
  y += 5.5;
  rows.forEach((v, i) => {
    const cy = y + rh / 2, c = colors[i % colors.length];
    k.line(x, y, r, y, LINE, 0.2);
    k.rect(x, cy - 1.2, 2.4, 2.4, c, 0.7); k.mid(v.label, x + 4.2, cy, { size: 9, w: 'semi', max: 34 });
    k.bar(at.bar, cy, 50, v.value / max, c);
    k.mid(pct(ratio(v.value, sum)), at.pay, cy, { size: 9, w: 'bold', align: 'right' });
    k.mid(trNum(v.n), at.n, cy, { size: 8.8, color: TEXT, align: 'right' }); k.mid(tl(ratio(v.value, v.n)), at.avg, cy, { size: 8.8, color: TEXT, align: 'right' });
    k.mid(tl(v.value), r, cy, { size: 9, w: 'bold', align: 'right' });
    y += rh;
  });
  k.rect(x - 1.5, y, w + 3, rh, SOFT, 0.8); k.line(x - 1.5, y, r + 1.5, y, BLUE, 0.35);
  const cy = y + rh / 2, b = { size: 9, w: 'bold' as Weight };
  k.mid('Toplam', x, cy, b); k.mid('%100', at.pay, cy, { ...b, align: 'right' }); k.mid(trNum(n), at.n, cy, { ...b, align: 'right' }); k.mid(tl(sum), r, cy, { ...b, align: 'right' });
  return y + rh;
}

/** Yan yana küçük kutular */
function tiles(k: Kit, y: number, h: number, list: { label: string; value: string; sub: string; color: string }[], o: { bottom?: boolean } = {}) {
  const w = (CW - GAP * (list.length - 1)) / list.length;
  list.forEach((t, i) => {
    const x = L + i * (w + GAP), c = y + h / 2;
    k.card(x, y, w, h, o.bottom ? { bottom: t.color } : { top: t.color });
    k.mid(t.label, x + 3.5, c - 4.3, { size: 8.2, color: MUTE, max: w - 7 });
    let s = 11.4; while (s > 7.5 && k.width(t.value, s, 'bold') > w - 7) s -= 0.2;
    k.mid(t.value, x + 3.5, c + 0.2, { size: s, w: 'bold' });
    k.mid(t.sub, x + 3.5, c + 4.7, { size: 7.9, color: MUTE, max: w - 7 });
  });
}

const rateColor = (r: number) => (r >= 0.5 ? TEAL : r >= 0.25 ? BLUE : SKY);

/** Hedef satırları: çubuk hedefi geçince çizgi hedefin yerini gösterir */
function goals(k: Kit, x: number, y: number, w: number, h: number, r: SalesReport) {
  const g = r.goal!, list = ([['Satış', r.cur.okAmt, g.sales, TEAL], ['Tahsilat', r.cur.col, g.col, BLUE]] as [string, number, number, string][]).filter(v => v[2] > 0);
  list.forEach(([name, v, t, c], i) => {
    const cy = y + (h / list.length) * (i + 0.5), bx = x + 21, bw = 84, m = Math.max(v, t);
    k.mid(name, x, cy, { size: 8.6, w: 'bold' });
    k.bar(bx, cy, bw, v / m, c, 3.6);
    if (v > t) k.rect(bx + (t / m) * bw - 0.2, cy - 2.6, 0.4, 5.2, NAVY);
    k.mid(pct(ratio(v, t)), bx + bw + 4.5, cy, { size: 11.5, w: 'bold' });
    k.mid(`${tl(v)} / hedef ${tl(t)}`, x + w, cy, { size: 7.7, color: MUTE, align: 'right' });
  });
}

// ---------- Kapak ----------
const BANNER = 81;
function cover(k: Kit, r: SalesReport, o: ReportPdfOptions, banner?: string) {
  const { cur, prev, goal } = r;
  k.rect(0, 0, W, BANNER, NAVY);
  if (banner) k.pdf.addImage(banner, 'JPEG', 0, 0, W, BANNER);
  let ts = 27; while (ts > 15 && k.width(r.title, ts, 'bold') > 108) ts -= 0.5;
  k.text(r.title, L, 32.6, { size: ts, w: 'bold', color: WHITE }); k.text('Teklif, satış, tahsilat ve saha harcaması özeti', L, 40.4, { size: 10.6, color: '#D3E6F6' });
  ([['HAZIRLAYAN', o.by.name, o.by.title, TEAL, L], ['DÖNEM', r.text, 'Tutarlar TL, KDV dahil', '#6DB9E8', 89.5]] as [string, string, string, string, number][]).forEach(([a, b, c, color, x]) => {
    k.rect(x, 57.7, 0.8, 16.6, color);
    k.text(a, x + 4.5, 60.8, { size: 8.2, w: 'semi', color: '#9FD0F2' }); k.text(b, x + 4.5, 67.2, { size: 13.2, w: 'bold', color: WHITE, max: 74 }); k.text(c, x + 4.5, 73, { size: 9, color: '#D3E6F6', max: 74 });
  });
  let y = BANNER + GAP + 0.6;

  const facts: [ReportIcon, string, string, string, string][] = [
    ['check', 'Onaylanan satış', tl(cur.okAmt), `${trNum(cur.okN)} teklif satışa döndü`, TEAL],
    ['wallet', 'Tahsilat', tl(cur.col), `${trNum(cur.colN)} tahsilat`, NAVY],
    ['file', 'Verilen teklif', tl(cur.amt), `${trNum(cur.n)} teklif`, BLUE],
    ['trend', 'Satış oranı', pct(r.winAmt), 'teklif tutarının satışa dönen kısmı', TEAL],
    ['clock', 'Karar bekleyen', tl(r.open.pendingAmt), `${trNum(r.open.pendingN)} teklif`, BLUE],
    ['receipt', 'Saha harcaması', tl(cur.exp), cur.exp > 0 && cur.okAmt > 0 ? `her 100 TL satışta ${trNum(ratio(cur.exp, cur.okAmt) * 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL` : `${trNum(cur.expN)} kayıt`, NAVY],
  ];
  const fw = (CW - 2 * GAP) / 3, fh = 28.4;
  facts.forEach(([ic, a, b, c, color], i) => {
    const x = L + (i % 3) * (fw + GAP), fy = y + Math.floor(i / 3) * (fh + GAP);
    k.card(x, fy, fw, fh); k.rect(x + 4, fy + fh - 0.75, fw - 8, 0.75, color, 0.35);
    k.badge(ic, x + 4, fy + 3.6, 7.4, color === TEAL); k.mid(a, x + 13.6, fy + 7.3, { size: 9.6, w: 'semi' });
    let s = 15.5; while (s > 9 && k.width(b, s, 'bold') > fw - 8) s -= 0.25;
    k.text(b, x + 4, fy + 18.4, { size: s, w: 'bold' }); k.text(c, x + 4, fy + 23.6, { size: 8.6, color: MUTE, max: fw - 8 });
  });
  y += 2 * fh + 2 * GAP;

  // Kullanıcının değerlendirmesi yazıldıysa en altta; kalan yer öne çıkanların
  const paras = (o.note || '').split(/\n+/).map(s => s.trim()).filter(Boolean), lead = 4.5;
  let by = BOT;
  if (paras.length) {
    const h = 17 + paras.reduce((a, p) => a + k.lines(p, CW - 10, 8.6).length * lead + 1.4, 0);
    by -= h; k.card(L, by, CW, h);
    let py = head(k, 'text', L + 4.5, by + 4, 'Değerlendirme', '') + 2.6;
    paras.forEach(p => { py = k.para(p, L + 4.6, py, CW - 10, { size: 8.6, color: TEXT, lead }) + 1.4; });
    by -= GAP;
  }
  const over = (f: (m: MonthRow) => number, t: number) => (r.months.length > 1 && t > 0 ? `${r.months.filter(m => f(m) >= t).length} ay aylık hedefin üstünde` : '');
  const dayMonth = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`, top = r.cities[0];
  const hi: [ReportIcon, string, string, string, string][] = [];
  if (prev && cur.okAmt > 0) hi.push(['swap', `Geçen yılın aynı ${prev.full ? 'dönemine' : 'tarihlerine'} göre satış`, deltaShort(prev.b.okAmt, prev.a.okAmt), `${tl(prev.a.okAmt)} → ${tl(prev.b.okAmt)}`, `${dayMonth(prev.curFrom)} – ${dayMonth(prev.curTo)} arası, iki yılda da`]);
  if (goal?.sales) hi.push(['target', 'Satış hedefi', `${pct(ratio(cur.okAmt, goal.sales))} tamamlandı`, `Hedef ${tl(goal.sales)}`, over(m => m.okAmt, goal.monthly)]);
  if (r.best?.okAmt && r.months.length > 1) hi.push(['chart', 'En güçlü ay', r.best.label, `${tl(r.best.okAmt)} · ${trNum(r.best.okN)} teklif`, `dönem satışının ${pct(ratio(r.best.okAmt, cur.okAmt))} kadarı`]);
  if (r.won.length) hi.push(['users', `${trNum(r.won.length)} yeni firmaya satış`, tl(r.won.reduce((a, f) => a + f.okAmt, 0)), `En büyüğü ${r.won[0].short}`, tl(r.won[0].okAmt)]);
  if (top?.okAmt) hi.push(['pin', 'En güçlü şehir', top.label, `${tl(top.okAmt)} · payı ${pct(ratio(top.okAmt, cur.okAmt))}`, `${trNum(top.n)} teklifin ${trNum(top.okN)} tanesi satışa döndü`]);
  if (goal?.col) hi.push(['wallet', 'Tahsilat hedefi', `${pct(ratio(cur.col, goal.col))} tamamlandı`, `Hedef ${tl(goal.col)}`, over(m => m.col, goal.monthlyCol)]);
  const maxRows = Math.max(0, Math.floor((by - y - 19 + 2.6) / 24.6)); hi.splice(maxRows * 2);
  if (hi.length) {
    const rowsN = Math.ceil(hi.length / 2), hh = Math.min(by - y, 19 + rowsN * 41); k.card(L, y, CW, hh);
    const hy = head(k, 'star', L + 4.5, y + 4, 'Öne çıkanlar', 'Dönemin en önemli sonuçları; ayrıntıları sonraki sayfalarda.', true) + 1, bh = (hh - (hy - y) - 3.5 - (rowsN - 1) * 2.6) / rowsN, bw = (CW - 9 - 2.6) / 2;
    hi.forEach(([ic, a, b, c, d], i) => {
      const x = L + 4.5 + (i % 2) * (bw + 2.6), cy = hy + Math.floor(i / 2) * (bh + 2.6) + bh / 2, up = d ? 0 : 2.2;
      k.rect(x, cy - bh / 2, bw, bh, SOFT, 2.4); k.badge(ic, x + 4, cy - 6, 12, i % 2 === 1, WHITE);
      k.mid(a, x + 20, cy - 9 + up, { size: 9.2, color: MUTE, max: bw - 22 }); k.mid(b, x + 20, cy - 2.4 + up, { size: 16, w: 'bold', max: bw - 22 });
      k.mid(c, x + 20, cy + 4.4 + up, { size: 9, color: TEXT, max: bw - 22 }); if (d) k.mid(d, x + 20, cy + 9.2, { size: 9, color: TEXT, max: bw - 22 });
    });
  }
}

/**
 * Kapak fotoğrafı, lacivert geçiş ve logo tek düz JPEG'e çizilir. PDF'e saydam katman koyma:
 * tabletteki görüntüleyici saydam geçişi pembe gösteriyordu.
 */
async function coverBanner(): Promise<string | undefined> {
  try {
    const load = async (src: string) => { const im = new Image(); im.src = src; await im.decode(); return im; };
    const [photo, logo] = await Promise.all([load('/hero-teklifler-2.webp'), load('/logo-dark.png')]);
    const c = document.createElement('canvas'), z = 3, w = 794, h = 306; c.width = w * z; c.height = h * z;
    const g = c.getContext('2d')!; g.scale(z, z);
    const fill = (x1: number, y1: number, x2: number, y2: number, stops: [number, string][], y = 0, hh = h) => { const f = g.createLinearGradient(x1, y1, x2, y2); stops.forEach(s => f.addColorStop(s[0], s[1])); g.fillStyle = f; g.fillRect(0, y, w, hh); };
    g.fillStyle = '#102D50'; g.fillRect(0, 0, w, h); g.drawImage(photo, 0, 0, h * photo.naturalWidth / photo.naturalHeight, h);
    fill(0, h, 0, 0, [[0, 'rgba(9,30,56,.93)'], [0.28, 'rgba(9,30,56,.78)'], [0.47, 'rgba(9,30,56,0)']]);
    fill(0, 0, w, 0, [[0, 'rgb(12,39,71)'], [0.3, 'rgba(13,42,77,.95)'], [0.5, 'rgba(14,52,94,.45)'], [0.72, 'rgba(14,60,110,.05)']]);
    g.drawImage(logo, 34, 30, 40 * logo.naturalWidth / logo.naturalHeight, 40);
    g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(34, 201, w - 68, 1);
    fill(0, 0, w, 0, [[0, '#08B39F'], [0.6, '#087BC1'], [1, '#6DB9E8']], h - 5, 5);
    const out = c.toDataURL('image/jpeg', 0.93); c.width = c.height = 0;
    return out;
  } catch { return undefined; }
}

export interface ReportPdfOptions { parts?: PdfPart[]; note?: string; by: { name: string; title: string } }

/** Görselin bir bölümünü JPEG'e çevirir (sx, sw: genişliğin oranı) */
async function crop(url: string, sx: number, sy: number, sw: number, aspect: number, bg?: string): Promise<string | undefined> {
  try {
    const im = new Image(); im.src = url; await im.decode();
    const w = im.naturalWidth * sw, h = Math.min(im.naturalHeight, w / aspect), c = document.createElement('canvas');
    c.width = Math.round(w); c.height = Math.round(h);
    const g = c.getContext('2d')!; if (bg) { g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); }
    g.drawImage(im, im.naturalWidth * sx, im.naturalHeight * sy, w, h, 0, 0, c.width, c.height);
    const out = c.toDataURL('image/jpeg', 0.93); c.width = c.height = 0;
    return out;
  } catch { return undefined; }
}

async function addJakarta(pdf: jsPDF) {
  await Promise.all(([['normal', regularUrl], ['semi', semiUrl], ['bold', boldUrl], ['thinItalic', thinItalicUrl]] as const).map(async ([style, url]) => {
    const res = await fetch(url); if (!res.ok) throw new Error(`${url} ${res.status}`);
    const b = new Uint8Array(await res.arrayBuffer()); let bin = '';
    for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
    pdf.addFileToVFS(`Jakarta-${style}.ttf`, btoa(bin)); pdf.addFont(`Jakarta-${style}.ttf`, 'Jakarta', style);
  }));
}

export async function drawSalesReport(r: SalesReport, o: ReportPdfOptions): Promise<jsPDF> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({ title: `Enyap Isı ${r.title}`, author: o.by.name, creator: 'Enyap Isı' });
  const [, logo, banner] = await Promise.all([addJakarta(pdf), crop('/teklif-logo.jpg', 0, 0, 1, 2264 / 687), coverBanner()]);
  const k = new Kit(pdf);
  if (k.missing([...r.products.byValue, ...r.products.byQty].map(p => p.label).concat(r.firms.map(f => f.name), r.cities.map(c => c.label), r.categories.map(c => c.label), o.note || '', o.by.name, o.by.title))) await addArimo(pdf);
  const on = (p: PdfPart) => !o.parts || o.parts.includes(p);
  cover(k, r, o, banner);

  /** Yeni sayfa: üst bant; sayfanın konusu logo ile rapor adının ortasında */
  const page = (title: string) => {
    pdf.addPage();
    if (logo) pdf.addImage(logo, 'JPEG', L, 5.2, 27.7, 8.4);
    k.text(r.title, R, 8.6, { size: 9.6, w: 'bold', align: 'right' }); k.text(r.text, R, 12.8, { size: 7.6, color: MUTE, align: 'right' });
    k.fade(L, 15.4, CW, 0.8, BLUE, TEAL);
    k.text(title, W / 2, 11.2, { size: 13, w: 'bold', color: BLUE, align: 'center' });
    return TOP;
  };
  const { cur, prev, goal, open: op } = r, IX = L + 4.5, IW = CW - 9;
  const many = r.months.length;

  /** İş büyüklüğüne göre satış oranı kartı */
  const noAmount = cur.n - r.sizes.reduce((a, s) => a + s.n, 0);
  const sizesCard = (y: number, h: number) => {
    k.card(L, y, CW, h);
    const y0 = head(k, 'target', IX, y + 4, r.headline.sizes, `Teklif tutarı büyüdükçe satışa dönme oranı nasıl değişiyor?${noAmount > 0 ? ` Tutarı girilmemiş ${trNum(noAmount)} teklif hariç.` : ''}`, true) + 1, rh = (h - (y0 - y) - 3) / r.sizes.length;
    r.sizes.forEach((s, i) => {
      const cy = y0 + rh * (i + 0.5), rr = winRate(s);
      k.mid(s.label, IX, cy, { size: 8.4, w: 'semi' }); k.bar(IX + 42, cy, 60, rr, TEAL, 3);
      k.mid(s.n ? pct(rr) : '–', IX + 117, cy, { size: 10, w: 'bold', align: 'right' });
      k.mid(`${trNum(s.n)} teklifte`, IX + 145, cy, { size: 7.8, color: MUTE, align: 'right' });
      k.mid(tl(s.okAmt), IX + IW, cy, { size: 8.4, w: 'bold', align: 'right' });
    });
  };

  // ---- Aylar ----
  if (on('months') && many > 1) {
    let y = page('Aylara Göre Satış');
    const best = r.months.indexOf(r.best!), hq = r.period.kind === 'year' ? 20 : 0, ch = many > 14 ? 76 : 88;
    k.card(L, y, CW, ch);
    let cy = head(k, 'chart', IX, y + 4, r.headline.months, `Her sütun, o ay verilen tekliflerin satışa dönen tutarını gösterir (milyon TL).${goal?.monthly ? ' Kesik çizgi aylık hedeftir.' : ''}`);
    legend(k, IX, cy + 1, [{ label: 'Onaylanan satış', color: BLUE }, { label: 'En güçlü ay', color: NAVY }, ...(goal?.monthly ? [{ label: `Aylık hedef ${compact(goal.monthly)} TL`, color: TEAL, dash: true }] : [])]);
    cy += 4.5; columns(k, IX, cy, IW, y + ch - cy - 1.5, r.months.map(m => monthLabel(m, many)), [{ color: BLUE, values: r.months.map(m => m.okAmt), top: best }], goal?.monthly);
    y += ch + GAP;
    if (hq) {
      const qs = [0, 1, 2, 3].map(q => r.months.filter(m => Math.floor((Number(m.ym.slice(5, 7)) - 1) / 3) === q)).filter(l => l.length);
      tiles(k, y, hq, qs.map((l, i) => { const v = l.reduce((a, m) => a + m.okAmt, 0); return { label: `${i + 1}. çeyrek`, value: tl(v), sub: `satıştaki payı ${pct(ratio(v, cur.okAmt))}`, color: [SKY, TEAL, BLUE, NAVY][i] }; }));
      y += hq + GAP;
    }
    const rows = r.months.slice(-30), h = BOT - y, y0 = y + 15.5, rh = Math.min(9.4, (h - 15.5 - 6.6 - 4) / (rows.length + 1));
    k.card(L, y, CW, 15.5 + 6.6 + rh * (rows.length + 1) + 4);
    head(k, 'calendar', IX, y + 4, 'Aylık özet', `Satış oranı: onaylanan satışın verilen teklif tutarına oranı. Tutarlar TL${many > rows.length ? `. Son ${rows.length} ay` : ''}`, true);
    const line = (label: string, m: { n: number; okN: number; amt: number; okAmt: number; col: number; exp: number }) => [label, trNum(m.n), trNum(m.okN), m.amt > 0 ? pct(winRate(m)) : '–', trMoney(m.amt), trMoney(m.okAmt), trMoney(m.col), trMoney(m.exp)];
    table(k, IX, y0, IW, [{ label: 'Ay', x: IX + 2.5, w: 'semi' }, { label: 'Teklif', x: IX + 36, right: true, color: TEXT }, { label: 'Satış', x: IX + 45, right: true, color: TEXT }, { label: 'Satış oranı', x: IX + 63, right: true, w: 'bold' }, { label: 'Teklif tutarı', x: IX + 91, right: true, color: TEXT }, { label: 'Onaylanan satış', x: IX + 122, right: true, w: 'bold' }, { label: 'Tahsilat', x: IX + 153, right: true, color: TEXT }, { label: 'Harcama', x: IX + IW - 2.5, right: true, color: TEXT }],
      rows.map(m => line(m.label, m)), { rh, size: 8.6, foot: line('Toplam', cur) });
  }

  // ---- Geçen yıl ----
  if (on('compare') && prev) {
    let y = page('Geçen Yılla Karşılaştırma');
    const ya = prev.from.slice(0, 4), yb = prev.curFrom.slice(0, 4), rows = compareRows(prev), sh = goal ? 36 : 0, h = BOT - y - (sh ? sh + GAP : 0), rh = 8.4, th = 6.6 + rows.length * rh;
    k.card(L, y, CW, h);
    let cy = head(k, 'swap', IX, y + 4, r.headline.compare, prev.full ? `İki yılın aynı günleri yan yana: ${trDate(prev.from)} – ${trDate(prev.to)} ile ${trDate(prev.curFrom)} – ${trDate(prev.curTo)}. Grafik milyon TL.` : `Kayıtlar ${trDate(prev.from)} tarihinde başlıyor; iki yılda da ${trDate(prev.curFrom).slice(0, 5)} – ${trDate(prev.curTo).slice(0, 5)} arası. Grafik milyon TL.`);
    legend(k, IX, cy + 1, [{ label: `${ya} onaylanan satış`, color: PALE }, { label: `${yb} onaylanan satış`, color: BLUE }]);
    cy += 4.5; const ty = y + h - th - 4;
    columns(k, IX, cy, IW, ty - cy - 2.5, prev.months.map(m => (prev.months.length > 7 ? m.label.slice(0, 3) : m.label)), [{ color: PALE, values: prev.months.map(m => m.a.okAmt) }, { color: BLUE, values: prev.months.map(m => m.b.okAmt) }]);
    table(k, IX, ty, IW, [{ label: 'Gösterge', x: IX + 2.5, w: 'semi' }, { label: ya, x: IX + 104, right: true, color: TEXT }, { label: yb, x: IX + 146, right: true, w: 'bold' }, { label: 'Değişim', x: IX + IW - 2.5, right: true }], rows.map(x => [x.label, x.a, x.b, x.d]),
      { rh, size: 9, cell: (ri, c, cx, my) => {
        if (c !== 3) return false;
        const x = rows[ri], good = x.good === null ? TEXT : x.good ? GOOD : BAD, tw = k.width(x.d, 7.8, 'bold'), pw = tw + 7.5;
        k.rect(cx - pw + 1, my - 2.6, pw, 5.2, x.good === null ? TRACK : x.good ? '#E5F6F2' : '#FDEEE6', 2.6);
        if (/^[+−]/.test(x.d)) k.tri(cx - tw - 3.8, my, x.d.startsWith('+'), good); k.mid(x.d, cx - 0.8, my, { size: 7.8, w: 'bold', color: good, align: 'right' }); return true;
      } });
    if (goal) {
      y += h + GAP; k.card(L, y, CW, sh);
      goals(k, IX, head(k, 'target', IX, y + 4, 'Hedefe göre', `Hedefin ne kadarına ulaşıldı? Dikey çizgi dönem hedefini (aylık hedef × ${goal.months}) gösterir.`, true) + 0.5, IW, sh - 18, r);
    }
  }

  // ---- Müşteriler ----
  if (on('firms') && r.buyers.length) {
    const y = page('Müşterilere Göre Satış'), list = r.buyers.slice(0, 30), rest = r.buyers.slice(30), seen = new Map<string, number>();
    r.buyers.forEach(f => seen.set(f.short, (seen.get(f.short) || 0) + 1));
    const y0 = head(k, 'users', L, y, r.headline.firms, `${rest.length ? `Öne çıkan ${list.length} firma, satışa` : 'Satışa'} göre sıralı. Pay: toplam satıştaki yüzdesi. "Yeni": bu dönemde kazanılan firma. Tutarlar TL.`, false, CW) + 0.5;
    // Listede olmayanların toplamı tek satırda: tablo dönem toplamına ulaşsın (neden listede olmadıkları yazılmaz)
    const left = { n: cur.n - list.reduce((a, f) => a + f.n, 0), amt: cur.amt - list.reduce((a, f) => a + f.amt, 0), okN: cur.okN - list.reduce((a, f) => a + f.okN, 0), okAmt: cur.okAmt - list.reduce((a, f) => a + f.okAmt, 0) };
    // Kullanıcı istedi: satış ile tahsilatın neden tutmadığı sayfanın sonunda kırmızı yıldızla yazılır
    const why = "* Onaylanan satış ile tahsilat arasında kur farkı olabilir. Fatura tarihleri sistemde bilinmediği için dövizli teklifler, onaylandıkları günün kuruyla TL'ye çevrilir; fatura ise kesildiği günün kuruyla düzenlenir. Bu nedenle iki tutar birebir tutmayabilir.";
    const extra = left.n > 0, rh = Math.min(8.6, (BOT - y0 - 6.6 - 0.6 - 11) / (list.length + (extra ? 2 : 1)));
    const line = (a: string, b: string, c: string, v: { n: number; amt: number; okN: number; okAmt: number }, col: string) => [a, b, c, trNum(v.n), trNum(v.okN), v.amt > 0 ? pct(winRate(v)) : '–', trMoney(v.okAmt), pct(ratio(v.okAmt, cur.okAmt)), col];
    table(k, L, y0, CW, [{ label: '#', x: L + 4, w: 'semi', color: MUTE }, { label: 'Firma', x: L + 10, w: 'semi' }, { label: 'Şehir', x: L + 61, color: TEXT, max: 26 }, { label: 'Teklif', x: L + 95, right: true, color: TEXT }, { label: 'Satış', x: L + 104, right: true, color: TEXT }, { label: 'Satış oranı', x: L + 122, right: true }, { label: 'Onaylanan satış', x: L + 151, right: true, w: 'bold' }, { label: 'Pay', x: L + 163, right: true, color: TEXT }, { label: 'Tahsilat', x: R - 1.5, right: true, color: TEXT }],
      [...list.map((f, i) => line(String(i + 1), f.name, f.city || '–', f, f.col > 0 ? trMoney(f.col) : '–')), ...(extra ? [line('', 'Listede olmayan diğer firmalar', '', left, '')] : [])], { rh, size: 8.7, foot: line('', 'Toplam', '', cur, ''), cell: (ri, c, cx, ty) => {
        const f = list[ri]; if (!f) return false;
        if (c === 0) { if (ri < 3) k.rect(cx - 2.4, ty - 2.4, 4.8, 4.8, BLUE, 1.2); k.mid(String(ri + 1), cx, ty, { size: 7.4, w: 'semi', color: ri < 3 ? WHITE : MUTE, align: 'center' }); return true; }
        if (c !== 1) return false;
        // İki firmanın kısa adı aynıysa tam adı yazılır
        const s = k.fit(seen.get(f.short)! > 1 ? f.name : f.short, f.isNew ? 40 : 49, 9, 'semi'); k.mid(s, cx, ty, { size: 9, w: 'semi' });
        if (f.isNew) { const nx = cx + k.width(s, 9, 'semi') + 1.8; k.rect(nx, ty - 1.9, 7.8, 3.8, '#E5F6F2', 1.2); k.mid('Yeni', nx + 3.9, ty, { size: 6.8, w: 'bold', color: GOOD, align: 'center' }); }
        return true;
      } });
    k.para(why, L, BOT - 4.6, CW, { size: 8, w: 'thinItalic', color: RED });
  }

  // ---- Şehirler ----
  if (on('places') && r.cities.length) {
    let y = page('Şehirlere Göre Satış');
    y = head(k, 'pin', L, y, r.headline.cities, 'Hangi şehre ne kadar teklif verildi, ne kadarı satışa döndü? Satışa göre sıralı, tutarlar TL.', false, CW) + 0.5;
    const top3 = r.cities.filter(c => c.okAmt > 0).slice(0, 3);
    if (top3.length === 3) { tiles(k, y, 21, top3.map((c, i) => ({ label: `${i + 1}. şehir: ${c.label}`, value: tl(c.okAmt), sub: `${trNum(c.n)} teklif, ${trNum(c.okN)} satış, satıştaki payı ${pct(ratio(c.okAmt, cur.okAmt))}`, color: [TEAL, BLUE, SKY][i] })), { bottom: true }); y += 21 + GAP; }
    const rates = r.cityRates.slice(0, 10), rr2 = Math.ceil(rates.length / 2), ch = rates.length > 1 ? 18 + rr2 * 7 : 0;
    const list = r.cities.slice(0, 18), rh = Math.min(10, (BOT - y - 6.6 - (ch ? ch + GAP : 0) - 0.5) / list.length);
    y = table(k, L, y, CW, [{ label: '#', x: L + 4 }, { label: 'Şehir', x: L + 9, w: 'semi' }, { label: 'Teklif', x: L + 68, right: true, color: TEXT }, { label: 'Satış', x: L + 82, right: true, color: TEXT }, { label: 'Teklif tutarı', x: L + 118, right: true, color: TEXT }, { label: 'Onaylanan satış', x: L + 153, right: true, w: 'bold' }, { label: 'Satış oranı', x: R - 2.5, right: true }],
      list.map(c => ['', c.label, trNum(c.n), trNum(c.okN), trMoney(c.amt), trMoney(c.okAmt), '']), { rh, size: 9, cell: (ri, c, cx, ty) => {
        if (c === 0) { k.mid(String(ri + 1), cx, ty, { size: 7.4, w: 'semi', color: MUTE, align: 'center' }); return true; }
        if (c !== 6) return false;
        const v = winRate(list[ri]); k.mid(pct(v), L + 167, ty, { size: 9, w: 'bold', align: 'right' }); k.bar(L + 169.5, ty, 20, v, rateColor(v), 2); return true;
      } });
    if (ch) {
      y += GAP + 0.5; const ch2 = Math.min(BOT - y, 18 + rr2 * 9); k.card(L, y, CW, ch2);
      const y0 = head(k, 'target', IX, y + 4, 'Küçük ve orta boy işlerde satış oranı', 'Büyük projeler oranı bozmasın diye yalnız 1 milyon TL altındaki teklifler; en az 10 teklif verilen şehirler.', true) + 0.5, h2 = (ch2 - (y0 - y) - 2.5) / rr2, cw = (IW - 8) / 2;
      rates.forEach((c, i) => {
        const x = IX + (i % 2) * (cw + 8), cy = y0 + h2 * (Math.floor(i / 2) + 0.5), v = winRate(c);
        k.mid(c.label, x, cy, { size: 8.2, w: 'semi', max: 26 }); k.bar(x + 28, cy, 24, v, TEAL, 2.4); k.mid(pct(v), x + 62, cy, { size: 8.4, w: 'bold', align: 'right' });
        k.mid(`${trNum(c.n)} teklifte`, x + cw, cy, { size: 7.2, color: MUTE, align: 'right' });
      });
    }
  }

  // ---- Ürünler ----
  if (on('products') && r.products.byValue.length) {
    let y = page('Ürünlere Göre Satış');
    const sets = ([[r.products.byValue, 'En çok satan ürünler (tutar bazında)', 'En çok ciro getiren 10 ürün; onaylanan tekliflerin kalemlerinden, KDV dahil.', TEAL, false], [r.products.byQty, 'En çok satan ürünler (miktar bazında)', 'En çok adet satılan 10 ürün; yalnız birimi adet olan kalemler sayılır.', BLUE, true]] as [typeof r.products.byValue, string, string, string, boolean][]).filter(s => s[0].length);
    const avail = (BOT - y - GAP * (sets.length - 1) - 17.5 * sets.length) / sets.reduce((a, s) => a + s[0].length, 0), rh = Math.min(11.6, avail);
    sets.forEach(([list, title, sub, color, qty]) => {
      const h = 17.5 + rh * list.length, max = qty ? list[0].qty : list[0].value; k.card(L, y, CW, h);
      let ty = head(k, 'box', IX, y + 4, title, sub, !qty) + 0.6;
      list.forEach((p, i) => {
        const cy = ty + rh / 2, amount = `${trNum(p.qty, { maximumFractionDigits: 2 })} ${p.unit}`, right = qty ? amount : tl(p.value), info = `${qty ? tl(p.value) : amount} · ${trNum(p.n)} teklif`;
        k.rect(IX, cy - 2.7, 5.4, 5.4, i < 3 ? color : TRACK, 1.4); k.mid(String(i + 1), IX + 2.7, cy, { size: 7.4, w: 'bold', color: i < 3 ? WHITE : NAVY, align: 'center' });
        const rw = k.width(right, 8.6, 'bold'), iw = k.width(info, 7.2), name = k.fit(p.label, IW - 8 - rw - iw - 7, 8.2, 'semi');
        k.mid(name, IX + 8, cy - 1.7, { size: 8.2, w: 'semi' }); k.mid(info, IX + 8 + k.width(name, 8.2, 'semi') + 2.5, cy - 1.7, { size: 7.2, color: MUTE });
        k.mid(right, IX + IW, cy - 1.7, { size: 8.6, w: 'bold', align: 'right' });
        k.bar(IX + 8, cy + 2.4, IW - 8, (qty ? p.qty : p.value) / max, color, 1.7);
        ty += rh;
      });
      y += h + GAP;
    });
  }

  // ---- Teklif durumu ----
  if (on('lost') && cur.n) {
    let y = page('Tekliflerin Durumu');
    const parts = [{ label: 'Satışa döndü', sub: 'Müşteri onayladı', n: cur.okN, v: cur.okAmt, c: TEAL }, { label: 'Karar bekliyor', sub: 'Müşteri karar verecek', n: op.pendingN, v: op.pendingAmt, c: BLUE }, { label: 'Satışı beklenmiyor', sub: 'Takipten çıkan teklifler', n: op.passiveN, v: op.passiveAmt, c: GREY }].filter(p => p.n);
    const reasons = [...op.reasons].slice(0, 7), a1 = r.ages.length, a2 = reasons.length, sz = 50;
    const fixed = 68 + (a1 ? 17 + 5.5 + 3.5 + GAP : 0) + (a2 ? 17 + 5.5 + 3.5 + GAP : 0) + (sz ? sz + GAP : 0), rh = Math.min(13.5, (BOT - y - fixed) / Math.max(1, (a1 ? a1 + 1 : 0) + (a2 ? a2 + 1 : 0)));
    k.card(L, y, CW, 68);
    let cy = head(k, 'pie', IX, y + 4, 'Teklifler şu an ne durumda?', `Dönemde verilen ${trNum(cur.n)} teklif, toplam ${tl(cur.amt)}`) + 0.5;
    ([['Tutara göre', (p: typeof parts[number]) => ratio(p.v, cur.amt)], ['Adede göre', (p: typeof parts[number]) => ratio(p.n, cur.n)]] as [string, (p: typeof parts[number]) => number][]).forEach(([name, f]) => {
      k.text(name, IX, cy + 2, { size: 7.6, w: 'semi', color: TEXT });
      let x = IX; const usable = IW - 0.8 * (parts.length - 1), raw = parts.map(p => Math.max(0.012, f(p))), tot = raw.reduce((a, b) => a + b, 0);
      parts.forEach((p, i) => { const w = (raw[i] / tot) * usable; k.rect(x, cy + 3.8, w, 7.6, p.c, 1.2); if (f(p) > 0.045) k.mid(pct(f(p)), x + w / 2, cy + 7.6, { size: 8.6, w: 'bold', color: p.c === GREY ? NAVY : WHITE, align: 'center' }); x += w + 0.8; });
      cy += 13.8;
    });
    parts.forEach((p, i) => {
      const x = IX + i * (IW / 4);
      k.rect(x, cy + 1.2, 2.6, 2.6, p.c, 0.7); k.mid(p.label, x + 4.4, cy + 2.5, { size: 8.4, w: 'semi' });
      k.mid(tl(p.v), x + 4.4, cy + 7, { size: 9.4, w: 'bold', max: IW / 4 - 6 }); k.mid(`${trNum(p.n)} teklif, tutarın ${pct(ratio(p.v, cur.amt))}`, x + 4.4, cy + 11.3, { size: 7.8, color: MUTE, max: IW / 4 - 5 }); k.mid(p.sub, x + 4.4, cy + 15.3, { size: 7.8, color: MUTE, max: IW / 4 - 5 });
    });
    y += 68 + GAP;
    if (a1) {
      const h = 17 + detailH(a1, rh) + 3.5; k.card(L, y, CW, h);
      detail(k, IX, head(k, 'hourglass', IX, y + 4, `Karar bekleyen ${trNum(op.pendingN)} teklif`, 'Teklifin verildiği günden bugüne geçen süreye göre') + 1.5, IW, r.ages, ['Ne kadar süredir', 'Teklif', 'Ortalama teklif'], [TEAL, BLUE, SKY, NAVY], rh); y += h + GAP;
    }
    if (a2) {
      const h = 17 + detailH(a2, rh) + 3.5; k.card(L, y, CW, h);
      detail(k, IX, head(k, 'help', IX, y + 4, 'Satışı neden beklenmiyor?', `Takipten çıkan ${trNum(op.passiveN)} teklif.`, true) + 1.5, IW, reasons, ['Neden', 'Teklif', 'Ortalama teklif'], [BLUE, NAVY, TEAL, SKY, GREY], rh); y += h + GAP;
    }
    sizesCard(y, BOT - y > sz + 30 ? sz + 12 : BOT - y);
  }

  // ---- Tahsilat ve harcama ----
  if (on('money') && (cur.col > 0 || cur.exp > 0)) {
    let y = page('Tahsilat ve Saha Harcaması');
    const pay = r.methods.slice(0, 7), cat = r.categories.slice(0, 9), chart = many > 1 && cur.col > 0;
    const block = (n: number) => (n ? 17 + 5.5 + 3.5 + GAP : 0), chH = chart ? 72 : 0, tH = chart ? 20 : 0;
    const rh = Math.min(9.5, (BOT + GAP - y - (chart ? chH + tH + 2 * GAP : 0) - block(pay.length) - block(cat.length)) / Math.max(1, (pay.length ? pay.length + 1 : 0) + (cat.length ? cat.length + 1 : 0)));
    const subCol = 'Önceki dönemin alacağını ve teklifsiz satışları da içerebilir; satışla birebir karşılaştırılmaz';
    if (chart) {
      const top = r.months.reduce((b, m, i) => (m.col > r.months[b].col ? i : b), 0), gm = goal?.monthlyCol || 0;
      k.card(L, y, CW, chH);
      let cy = head(k, 'wallet', IX, y + 4, r.headline.money, subCol);
      legend(k, IX, cy + 1, [{ label: 'Aylık tahsilat (milyon TL)', color: BLUE }, { label: 'En yüksek ay', color: NAVY }, ...(gm ? [{ label: `Aylık hedef ${compact(gm)} TL`, color: TEAL, dash: true }] : [])]);
      cy += 4.5; columns(k, IX, cy, IW, y + chH - cy - 1.5, r.months.map(m => monthLabel(m, many)), [{ color: BLUE, values: r.months.map(m => m.col), top }], gm || undefined);
      y += chH + GAP;
      const over = r.months.filter(m => gm && m.col >= gm).length;
      tiles(k, y, tH, [{ label: 'Toplam tahsilat', value: tl(cur.col), sub: `${trNum(cur.colN)} tahsilat`, color: TEAL }, { label: 'Aylık ortalama', value: tl(cur.col / many), sub: `${many} ayın ortalaması`, color: BLUE }, { label: 'En yüksek ay', value: r.months[top].label, sub: tl(r.months[top].col), color: SKY }, ...(gm ? [{ label: 'Hedefi geçen ay', value: `${over} ay`, sub: `aylık ${compact(gm)} TL ve üstü`, color: NAVY }] : [])]);
      y += tH + GAP;
    }
    if (pay.length) {
      const h = 17 + detailH(pay.length, rh) + 3.5; k.card(L, y, CW, h);
      detail(k, IX, head(k, 'wallet', IX, y + 4, chart ? 'Ödeme şekline göre tahsilat' : r.headline.money, chart ? 'Pay: toplam tahsilat tutarı içindeki yüzde' : subCol) + 1.5, IW, pay, ['Ödeme şekli', 'Kayıt', 'Ortalama kayıt'], [BLUE, TEAL, NAVY, SKY, GREY], rh); y += h + GAP;
    }
    if (cat.length) {
      const h = 17 + detailH(cat.length, rh) + 3.5; k.card(L, y, CW, h);
      detail(k, IX, head(k, 'receipt', IX, y + 4, r.headline.expense, 'Yakıt, konaklama ve yemek gibi saha giderleri', true) + 1.5, IW, cat, ['Harcama türü', 'Kayıt', 'Ortalama kayıt'], [TEAL, BLUE, NAVY, SKY, '#7FD6C7', GREY], rh);
    }
  }

  // ---- Gelecek dönem ----
  if (on('plan') && r.plan.length) {
    let y = page(r.period.kind === 'year' ? `${r.period.year + 1} Hedef ve Önerilerim` : 'Önümüzdeki Dönem');
    const ICONS: [RegExp, ReportIcon][] = [[/tek sipariş/i, 'swap'], [/depo/i, 'store'], [/nakliye/i, 'truck'], [/bekleyen/i, 'clock'], [/büyük iş/i, 'target'], [/müşteri/i, 'users'], [/ertelenen/i, 'calendar'], [/şehir|fırsat/i, 'pin'], [/hedef/i, 'trend']];
    const main = r.base ? r.plan.filter(p => !/^Satış hedefi/.test(p.title)) : r.plan;
    if (r.base) {
      k.fade(L, y, CW, 21, NAVY, BLUE);
      k.icon('trend', L + 6, y + 6.7, 7.6, WHITE);
      k.text(r.period.kind === 'year' ? `${r.period.year} aylık satışım` : 'Aylık satışım', L + 18, y + 10, { size: 14.5, w: 'bold', color: WHITE }); k.text(`${r.period.kind === 'year' ? `${r.period.year + 1}` : 'Yeni'} hedefimi bu rakamlara göre belirleyeceğim.`, L + 18, y + 15, { size: 7.8, color: '#D5E6F5' });
      ([[`${r.base.allText} (${r.base.allN} ay) ortalaması`, r.base.avg], [`Son 6 ay (${r.base.last6Text}) ortalaması`, r.base.last6]] as [string, number][]).forEach(([a, v], i) => { const x = L + 98 + i * 49; k.rect(x - 4, y + 5, 0.5, 11, '#5FD9C6'); k.text(a, x, y + 8.6, { size: 7.4, color: '#D5E6F5' }); k.text(`${tl(v)} / ay`, x, y + 14.6, { size: 12, w: 'bold', color: WHITE }); });
      y += 21 + GAP;
    }
    const noteL = r.notes.map(n => k.lines(n, CW - 2, 7.8).length), noteH = 6.5 + noteL.reduce((a, n) => a + n * 3.8 + 0.7, 0);
    const cw = (IW - 3) / 2, wide = (i: number) => (i === main.length - 1 && i % 2 === 0 ? IW : cw), need = main.map((p, i) => 12.5 + k.lines(p.text, wide(i) - 18, 9.4).length * 4.8 + 2.5), rowsN = Math.ceil(main.length / 2);
    const rowH = Array.from({ length: rowsN }, (_, i) => Math.max(need[i * 2], need[i * 2 + 1] || 0)), sum = rowH.reduce((a, b) => a + b, 0);
    const spare = Math.max(0, BOT - y - noteH - 4 - 17 - 3.5 - 3 * (rowsN - 1) - sum), add = Math.min(9, spare / Math.max(1, rowsN));
    const h = 17 + sum + add * rowsN + 3 * (rowsN - 1) + 4; k.card(L, y, CW, h, { fill: '#F8FBFE' });
    let ty = head(k, 'bulb', IX, y + 4, r.planTitle, 'Bu raporun rakamlarından ve sahadaki tespitlerimden çıkan önceliklerim.') + 1.5;
    main.forEach((p, i) => {
      const rowI = Math.floor(i / 2), bh = rowH[rowI] + add, x = IX + (i % 2) * (cw + 3);
      k.card(x, ty, wide(i), bh, { r: 2.4 }); k.badge(ICONS.find(([re]) => re.test(p.title))?.[1] || 'star', x + 4, ty + 4.2, 8.6, i % 4 === 1 || i % 4 === 2);
      k.text(p.title, x + 15.5, ty + 8, { size: 9.8, w: 'bold', max: wide(i) - 18 }); k.para(p.text, x + 15.5, ty + 13.2, wide(i) - 18, { size: 9.4, color: TEXT, lead: 4.8 });
      if (i % 2 || i === main.length - 1) ty += bh + 3;
    });
    y = Math.max(y + h + 6, BOT - noteH + 2);
    k.text('Rakamlar nasıl hesaplandı?', L + 1, y, { size: 8.4, w: 'bold' }); y += 4.6;
    r.notes.forEach(n => { y = k.para(n, L + 1, y, CW - 2, { size: 7.8, color: MUTE, lead: 3.8 }) + 0.7; });
  }

  // Alt bilgi
  const N = pdf.getNumberOfPages();
  for (let i = 1; i <= N; i++) {
    pdf.setPage(i);
    k.line(L, 287, R, 287, EDGE, 0.25);
    k.text('Enyap Isı Sistemleri', L, 291.4, { size: 7.4, w: 'bold' }); k.text(` · ${r.title} · ${r.text}`, L + k.width('Enyap Isı Sistemleri', 7.4, 'bold'), 291.4, { size: 7.4, color: MUTE });
    k.text(`Sayfa ${i} / ${N}`, R, 291.4, { size: 7.4, w: 'semi', color: TEXT, align: 'right' });
  }
  return pdf;
}

/** Dosya adı (kullanıcı istedi): "Emre KARAKAYA Yılsonu Raporu 2026"; diğer dönemlerde raporun kendi adı */
export const reportFileTitle = (r: Pick<SalesReport, 'title' | 'period' | 'from' | 'to'>) => (r.period.kind === 'year' && / Yıl Sonu /.test(r.title) ? `Yılsonu Raporu ${r.period.year}` : `${r.title}${r.period.kind === 'custom' ? ` ${trDate(r.from)}-${trDate(r.to)}` : ''}`);

/** PDF dosyası + ekrandaki önizleme için sayfa resimleri (önizleme PDF'in kendisinden çizilir) */
export async function buildSalesReportPdf(r: SalesReport, o: ReportPdfOptions, preview = true) {
  const pdf = await drawSalesReport(r, o);
  const buf = pdf.output('arraybuffer');
  const file = new File([buf], `${o.by.name} ${reportFileTitle(r)}.pdf`, { type: 'application/pdf' });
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
