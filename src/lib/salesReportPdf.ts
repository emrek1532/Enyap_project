/**
 * Yıl sonu / dönem raporu PDF'i (v1.70.0): sayfa resmi değil gerçek yazı ve çizim (jsPDF + Plus Jakarta Sans), büyütünce bulanmaz.
 * Kart düzeni (kullanıcı iki örnekten bunu seçti): üstte logo + dönem, kartlarda simge + sonucu söyleyen başlık, altta sayfa no.
 * Ölçüler mm (A4 dik). Kartlar sayfayı doldurur: satır yüksekliği kalan yere göre hesaplanır.
 */
import type { jsPDF } from 'jspdf';
import regularUrl from '@expo-google-fonts/plus-jakarta-sans/400Regular/PlusJakartaSans_400Regular.ttf?url';
import semiUrl from '@expo-google-fonts/plus-jakarta-sans/600SemiBold/PlusJakartaSans_600SemiBold.ttf?url';
import boldUrl from '@expo-google-fonts/plus-jakarta-sans/800ExtraBold/PlusJakartaSans_800ExtraBold.ttf?url';
import { addArimo } from './pdfPageText';
import { openPdf } from './pdfQuote';
import { trNum } from './num';
import { REPORT_ICONS, ReportIcon } from './reportIcons';
import { MONTHS, MonthRow, PartRow, PdfPart, SalesReport, compact, compareRows, deltaShort, pct, ratio, tl, trDate } from './salesReport';

const NAVY = '#102A4E', BLUE = '#0879BF', TEAL = '#07A892', SKY = '#66B3E6', GREY = '#B7C8DB', PALE = '#BBD5EA';
const TEXT = '#33496A', MUTE = '#63768F', EDGE = '#DCE7F2', LINE = '#E8EEF5', SOFT = '#F3F8FD', TRACK = '#E9EFF5';
const GOOD = '#00806C', BAD = '#C2410C', WHITE = '#FFFFFF';
const W = 210, H = 297, L = 9, R = W - 9, CW = R - L, TOP = 20, BOT = 283.5, GAP = 3.2;
const PT = 0.3528; // 1 punto = 0,3528 mm

type Weight = 'normal' | 'semi' | 'bold';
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
    if (this.has(s)) this.pdf.setFont('Jakarta', w); else this.pdf.setFont('Arimo', w === 'normal' ? 'normal' : 'bold');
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
  let s = 12.5; while (s > 9.5 && k.width(title, s, 'bold') > w - 11.5) s -= 0.25;
  k.text(title, x + 11.3, y + (sub ? 3.9 : 5.8), { size: s, w: 'bold', max: w - 11.5 });
  if (sub) k.text(sub, x + 11.3, y + 8, { size: 7.4, color: MUTE, max: w - 11.5 });
  return y + 11.5;
}

interface Col { label: string; x: number; right?: boolean; w?: Weight; color?: string; max?: number }
/** Lacivert başlıklı, zebra satırlı tablo; x'ler mutlak ölçü. Özel hücre `cell` ile çizilir */
function table(k: Kit, x: number, y: number, w: number, cols: Col[], rows: string[][], o: { rh: number; size?: number; foot?: string[]; cell?: (r: number, c: number, cx: number, cy: number) => boolean }) {
  const hh = 6.6, size = o.size || 7.8;
  k.rect(x, y, w, hh, NAVY, 1.6); k.rect(x, y + hh - 2, w, 2, NAVY);
  cols.forEach(c => k.mid(c.label, c.x, y + hh / 2, { size: 7.2, w: 'semi', color: WHITE, align: c.right ? 'right' : 'left' }));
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
  const at = { bar: x + 40, pay: x + 106, n: x + 121, avg: x + 152 }, h = { size: 7.2, w: 'semi' as Weight, color: MUTE };
  k.text(names[0], x, y + 2.4, h); k.text('Pay', at.pay, y + 2.4, { ...h, align: 'right' }); k.text(names[1], at.n, y + 2.4, { ...h, align: 'right' }); k.text(names[2], at.avg, y + 2.4, { ...h, align: 'right' }); k.text('Tutar', r, y + 2.4, { ...h, align: 'right' });
  y += 5.5;
  rows.forEach((v, i) => {
    const cy = y + rh / 2, c = colors[i % colors.length];
    k.line(x, y, r, y, LINE, 0.2);
    k.rect(x, cy - 1.2, 2.4, 2.4, c, 0.7); k.mid(v.label, x + 4.2, cy, { size: 8.4, w: 'semi', max: 34 });
    k.bar(at.bar, cy, 50, v.value / max, c);
    k.mid(pct(ratio(v.value, sum)), at.pay, cy, { size: 8.4, w: 'bold', align: 'right' });
    k.mid(trNum(v.n), at.n, cy, { size: 8.2, color: TEXT, align: 'right' }); k.mid(tl(ratio(v.value, v.n)), at.avg, cy, { size: 8.2, color: TEXT, align: 'right' });
    k.mid(tl(v.value), r, cy, { size: 8.4, w: 'bold', align: 'right' });
    y += rh;
  });
  k.rect(x - 1.5, y, w + 3, rh, SOFT, 0.8); k.line(x - 1.5, y, r + 1.5, y, BLUE, 0.35);
  const cy = y + rh / 2, b = { size: 8.4, w: 'bold' as Weight };
  k.mid('Toplam', x, cy, b); k.mid('%100', at.pay, cy, { ...b, align: 'right' }); k.mid(trNum(n), at.n, cy, { ...b, align: 'right' }); k.mid(tl(sum), r, cy, { ...b, align: 'right' });
  return y + rh;
}

/** Yan yana küçük kutular */
function tiles(k: Kit, y: number, h: number, list: { label: string; value: string; sub: string; color: string }[], o: { bottom?: boolean } = {}) {
  const w = (CW - GAP * (list.length - 1)) / list.length;
  list.forEach((t, i) => {
    const x = L + i * (w + GAP), c = y + h / 2;
    k.card(x, y, w, h, o.bottom ? { bottom: t.color } : { top: t.color });
    k.mid(t.label, x + 3.5, c - 4.3, { size: 7.3, color: MUTE, max: w - 7 });
    let s = 10.8; while (s > 7.5 && k.width(t.value, s, 'bold') > w - 7) s -= 0.2;
    k.mid(t.value, x + 3.5, c + 0.2, { size: s, w: 'bold' });
    k.mid(t.sub, x + 3.5, c + 4.7, { size: 7, color: MUTE, max: w - 7 });
  });
}

const rateColor = (r: number) => (r >= 0.7 ? TEAL : r >= 0.5 ? BLUE : SKY);

/** Hedef satırları: çubuk hedefi geçince çizgi hedefin yerini gösterir */
function goals(k: Kit, x: number, y: number, w: number, h: number, r: SalesReport) {
  const g = r.goal!, list = ([['Satış', r.cur.okAmt, g.sales, TEAL], ['Tahsilat', r.cur.col, g.col, BLUE]] as [string, number, number, string][]).filter(v => v[2] > 0);
  list.forEach(([name, v, t, c], i) => {
    const cy = y + (h / list.length) * (i + 0.5), bx = x + 21, bw = 84, m = Math.max(v, t);
    k.mid(name, x, cy, { size: 8.6, w: 'bold' });
    k.bar(bx, cy, bw, v / m, c, 3.6);
    if (v > t) k.rect(bx + (t / m) * bw - 0.2, cy - 2.6, 0.4, 5.2, NAVY);
    k.mid(pct(ratio(v, t)), bx + bw + 4.5, cy, { size: 11.5, w: 'bold' });
    k.mid(`${tl(v)} / hedef ${tl(t)}`, x + w, cy, { size: 7.4, color: MUTE, align: 'right' });
  });
}

// ---------- Kapak ----------
function cover(k: Kit, r: SalesReport, o: ReportPdfOptions, img: Images) {
  const { pdf } = k, { cur, prev, goal } = r, B = 66;
  k.rect(0, 0, W, B, NAVY);
  if (img.photo) {
    pdf.addImage(img.photo, 'JPEG', W - 107, 0, 107, B);
    // Eğri kenar: önce yeşil, sonra mavi, en üstte lacivert
    const edge = (dx: number, c: string) => k.shape(0, 0, [[0, 0, 124 + dx, 0, 124 + dx, 0], [112 + dx, 14, 114 + dx, 30, 107 + dx, 44], [104 + dx, 52, 99 + dx, 60, 95 + dx, B], [95 + dx, B, 0, B, 0, B]], c);
    edge(0, TEAL); edge(-3.6, BLUE); edge(-7, NAVY);
  }
  if (img.logoDark) pdf.addImage(img.logoDark, 'PNG', L, 8.5, 49, 8.84);
  const big = r.period.kind === 'year';
  if (big) { k.text(String(r.period.kind === 'year' ? r.period.year : ''), L - 0.6, 35, { size: 43, w: 'bold', color: WHITE }); k.text(r.title.replace(/^\d{4} /, ''), L, 45.5, { size: 20, w: 'semi', color: WHITE }); }
  else { const t = r.title.replace(/ Raporu?$/, ''); let s = 27; while (s > 14 && k.width(t, s, 'bold') > 88) s -= 0.5; k.text(t, L, 33, { size: s, w: 'bold', color: WHITE }); k.text('Satış Raporu', L, 43.5, { size: 18, w: 'semi', color: WHITE }); }

  let y = B - 7;
  k.card(L, y, CW, 17.5);
  ([['user', 'Raporu hazırlayan', o.by.name, o.by.title, false], ['calendar', 'Rapor dönemi', r.text, 'Tutarlar TL, KDV dahil', true]] as [ReportIcon, string, string, string, boolean][]).forEach(([ic, a, b, c, t], i) => {
    const x = L + 4.5 + i * (CW / 2);
    k.badge(ic, x, y + 4.4, 8.6, t);
    k.text(a, x + 11.5, y + 5.6, { size: 7, color: MUTE }); k.text(b, x + 11.5, y + 9.9, { size: 10, w: 'bold', max: CW / 2 - 18 }); k.text(c, x + 11.5, y + 13.9, { size: 7, color: MUTE });
  });
  k.line(L + CW / 2, y + 4, L + CW / 2, y + 13.5, EDGE, 0.3);
  y += 17.5 + GAP;

  const facts: [ReportIcon, string, string, string, string][] = [
    ['check', 'Onaylanan satış', tl(cur.okAmt), `${trNum(cur.okN)} teklif satışa döndü`, TEAL],
    ['wallet', 'Tahsilat', tl(cur.col), `${trNum(cur.colN)} tahsilat`, NAVY],
    ['file', 'Verilen teklif', tl(cur.amt), `${trNum(cur.n)} teklif, ${trNum(cur.firms)} firma`, BLUE],
    ['trend', 'Satış oranı', pct(r.winN), `${trNum(cur.n)} teklifin ${trNum(cur.okN)} tanesi`, TEAL],
    ['clock', 'Karar bekleyen', tl(r.open.pendingAmt), `${trNum(r.open.pendingN)} teklif`, BLUE],
    ['receipt', 'Saha harcaması', tl(cur.exp), cur.exp > 0 && cur.okAmt > 0 ? `her 100 TL satışta ${trNum(ratio(cur.exp, cur.okAmt) * 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL` : `${trNum(cur.expN)} kayıt`, NAVY],
  ];
  const fw = (CW - 2 * GAP) / 3, fh = 26.5;
  facts.forEach(([ic, a, b, c, color], i) => {
    const x = L + (i % 3) * (fw + GAP), fy = y + Math.floor(i / 3) * (fh + GAP);
    k.card(x, fy, fw, fh); k.rect(x + 4, fy + fh - 0.75, fw - 8, 0.75, color, 0.35);
    k.badge(ic, x + 4, fy + 3.6, 7, color === TEAL); k.mid(a, x + 13.2, fy + 7.1, { size: 8.6, w: 'semi' });
    let s = 14; while (s > 9 && k.width(b, s, 'bold') > fw - 8) s -= 0.25;
    k.text(b, x + 4, fy + 17.2, { size: s, w: 'bold' }); k.text(c, x + 4, fy + 21.9, { size: 7.4, color: MUTE, max: fw - 8 });
  });
  y += 2 * fh + 2 * GAP;

  // Alttan yukarı: değerlendirme / kısa özet, hedef; kalan yer öne çıkanların
  const note = (o.note || '').trim();
  const paras = note ? note.split(/\n+/).map(s => s.trim()).filter(Boolean) : r.summary.filter(s => /teklif verildi; .*satış oranı|tahsil edildi/.test(s));
  const lead = 4.5, nl = paras.map(p => k.lines(p, CW - 13, 8.6)).reduce((a, l) => a + l.length * lead + 1.4, 0);
  const noteH = paras.length ? 17 + nl : 0, goalH = goal ? 34 : 0;
  let by = BOT;
  if (noteH) {
    by -= noteH; k.card(L, by, CW, noteH);
    let py = head(k, 'text', L + 4.5, by + 4, note ? 'Değerlendirme' : 'Kısaca', '', false) + 2.6;
    paras.forEach(p => { if (!note) k.rect(L + 4.6, py - 2, 1.4, 1.4, BLUE, 0.7); py = k.para(p, L + (note ? 4.6 : 8.2), py, CW - 13, { size: 8.6, color: TEXT, lead }) + 1.4; });
    by -= GAP;
  }
  if (goalH) { by -= goalH; k.card(L, by, CW, goalH); goals(k, L + 4.5, head(k, 'target', L + 4.5, by + 4, 'Hedefe göre', `Uygulamadaki aylık hedef × ${goal!.months} ay`, true) + 0.5, CW - 9, goalH - 17, r); by -= GAP; }
  const hi: [ReportIcon, string, string, string][] = [];
  if (prev && cur.okAmt > 0) hi.push(['swap', `Geçen yılın aynı ${prev.full ? 'dönemine' : 'tarihlerine'} göre satış`, deltaShort(prev.b.okAmt, prev.a.okAmt), `${tl(prev.a.okAmt)} → ${tl(prev.b.okAmt)}`]);
  if (r.won.length) hi.push(['users', 'Satın alan yeni müşteri', `${trNum(r.won.length)} firma`, `${tl(r.won.reduce((a, f) => a + f.okAmt, 0))}, en büyüğü ${r.won[0].short}`]);
  if (r.best?.okAmt && r.months.length > 1) hi.push(['chart', 'En güçlü ay', r.best.label, `${tl(r.best.okAmt)}, ${trNum(r.best.okN)} teklif`]);
  if (r.cities[0]?.okAmt) hi.push(['pin', 'En güçlü şehir', r.cities[0].label, `${tl(r.cities[0].okAmt)}, satıştaki payı ${pct(ratio(r.cities[0].okAmt, cur.okAmt))}`]);
  if (hi.length && by - y > 34) {
    const rowsN = Math.ceil(hi.length / 2), hh = Math.min(by - y, 17 + rowsN * 32); k.card(L, y, CW, hh);
    const hy = head(k, 'star', L + 4.5, y + 4, 'Öne çıkanlar', '', true) + 1, bh = (hh - (hy - y) - 3.5 - (rowsN - 1) * 2.6) / rowsN, bw = (CW - 9 - 2.6) / 2;
    hi.forEach(([ic, a, b, c], i) => {
      const x = L + 4.5 + (i % 2) * (bw + 2.6), ty = hy + Math.floor(i / 2) * (bh + 2.6), cy = ty + bh / 2;
      k.rect(x, ty, bw, bh, SOFT, 2.4); k.badge(ic, x + 4, cy - 4.8, 9.6, i % 2 === 1, WHITE);
      k.mid(a, x + 17, cy - 5.2, { size: 7.4, color: MUTE, max: bw - 20 }); k.mid(b, x + 17, cy, { size: 13.5, w: 'bold', max: bw - 20 }); k.mid(c, x + 17, cy + 5.2, { size: 7.4, color: TEXT, max: bw - 20 });
    });
  }
}

export interface ReportPdfOptions { parts?: PdfPart[]; note?: string; by: { name: string; title: string } }
interface Images { logo?: string; logoDark?: string; photo?: string }

const dataUrl = (url: string) => fetch(url).then(x => (x.ok ? x.blob() : null)).then(b => (b ? new Promise<string>((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result)); f.onerror = rej; f.readAsDataURL(b); }) : undefined)).catch(() => undefined);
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
  await Promise.all(([['normal', regularUrl], ['semi', semiUrl], ['bold', boldUrl]] as const).map(async ([style, url]) => {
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
  const [, logo, logoDark, photo] = await Promise.all([addJakarta(pdf), crop('/teklif-logo.jpg', 0, 0, 1, 2264 / 687), dataUrl('/logo-dark.png'), crop('/hero-enyap-2.webp', 0.545, 0, 0.415, 107 / 66)]);
  const k = new Kit(pdf);
  if (k.missing([...r.products.byValue, ...r.products.byQty].map(p => p.label).concat(r.firms.map(f => f.name), r.cities.map(c => c.label), r.categories.map(c => c.label), o.note || '', o.by.name, o.by.title))) await addArimo(pdf);
  const on = (p: PdfPart) => !o.parts || o.parts.includes(p);
  cover(k, r, o, { logo, logoDark, photo });

  const page = () => {
    pdf.addPage();
    if (logo) pdf.addImage(logo, 'JPEG', L, 5.2, 27.7, 8.4);
    k.text(r.title, R, 8.6, { size: 9.6, w: 'bold', align: 'right' }); k.text(r.text, R, 12.8, { size: 7.6, color: MUTE, align: 'right' });
    k.fade(L, 15.4, CW, 0.8, BLUE, TEAL);
    return TOP;
  };
  const { cur, prev, goal, open: op } = r, IX = L + 4.5, IW = CW - 9;
  const many = r.months.length;

  /** İş büyüklüğüne göre satış oranı kartı */
  const sizesCard = (y: number, h: number) => {
    k.card(L, y, CW, h);
    const y0 = head(k, 'target', IX, y + 4, r.headline.sizes, 'Verilen tekliflerin adet olarak ne kadarı satışa döndü; sağda onaylanan satış', true) + 1, rh = (h - (y0 - y) - 3) / r.sizes.length;
    r.sizes.forEach((s, i) => {
      const cy = y0 + rh * (i + 0.5), rr = ratio(s.okN, s.n);
      k.mid(s.label, IX, cy, { size: 8.4, w: 'semi' }); k.bar(IX + 42, cy, 60, rr, TEAL, 3);
      k.mid(s.n ? pct(rr) : '–', IX + 117, cy, { size: 10, w: 'bold', align: 'right' });
      k.mid(`${trNum(s.n)} teklif, ${trNum(s.okN)} satış`, IX + 152, cy, { size: 7.8, color: MUTE, align: 'right' });
      k.mid(tl(s.okAmt), IX + IW, cy, { size: 8.4, w: 'bold', align: 'right' });
    });
  };
  const sizesWithPrev = on('compare') && !!prev;

  // ---- Aylar ----
  if (on('months') && many > 1) {
    let y = page();
    const best = r.months.indexOf(r.best!), hq = r.period.kind === 'year' ? 20 : 0, ch = many > 14 ? 76 : 88;
    k.card(L, y, CW, ch);
    let cy = head(k, 'chart', IX, y + 4, r.headline.months, 'Sütunun üstündeki rakam: o ay verilen tekliflerden satışa dönen tutar (milyon TL)');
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
    head(k, 'calendar', IX, y + 4, 'Aylık özet', `Tutarlar TL. Satış oranı: satışa dönen teklif / verilen teklif (adet)${many > rows.length ? `. Son ${rows.length} ay` : ''}`, true);
    const line = (label: string, m: { n: number; okN: number; amt: number; okAmt: number; col: number; exp: number }) => [label, trNum(m.n), trNum(m.okN), pct(ratio(m.okN, m.n)), tl(m.amt), tl(m.okAmt), tl(m.col), tl(m.exp)];
    table(k, IX, y0, IW, [{ label: 'Ay', x: IX + 2.5, w: 'semi' }, { label: 'Teklif', x: IX + 33, right: true, color: TEXT }, { label: 'Satış', x: IX + 44, right: true, color: TEXT }, { label: 'Satış oranı', x: IX + 64, right: true, w: 'bold' }, { label: 'Teklif tutarı', x: IX + 98, right: true, color: TEXT }, { label: 'Onaylanan satış', x: IX + 128, right: true, w: 'bold' }, { label: 'Tahsilat', x: IX + 158, right: true, color: TEXT }, { label: 'Harcama', x: IX + IW - 2.5, right: true, color: TEXT }],
      rows.map(m => line(m.label, m)), { rh, size: 7.6, foot: line('Toplam', cur), cell: (ri, c, _x, ty) => {
        if (c !== 3) return false;
        const m = ri < 0 ? cur : rows[ri], rr = ratio(m.okN, m.n);
        k.mid(m.n ? pct(rr) : '–', IX + 56, ty, { size: 7.6, w: 'bold', align: 'right' }); k.bar(IX + 57.5, ty, 7, rr, rateColor(rr), 1.6); return true;
      } });
  }

  // ---- Geçen yıl ----
  if (sizesWithPrev && prev) {
    let y = page();
    const ya = prev.from.slice(0, 4), yb = prev.curFrom.slice(0, 4), rows = compareRows(prev), sh = 58, h = BOT - y - sh - GAP, rh = 8.1, th = 6.6 + rows.length * rh;
    k.card(L, y, CW, h);
    let cy = head(k, 'swap', IX, y + 4, r.headline.compare, `Karşılaştırılan tarihler: ${trDate(prev.from)} – ${trDate(prev.to)} ile ${trDate(prev.curFrom)} – ${trDate(prev.curTo)}${prev.full ? '' : ' (uygulamadaki ilk teklif tarihinden)'}`);
    legend(k, IX, cy + 1, [{ label: `${ya} onaylanan satış`, color: PALE }, { label: `${yb} onaylanan satış`, color: BLUE }]);
    cy += 4.5; const ty = y + h - th - 4;
    columns(k, IX, cy, IW, ty - cy - 2.5, prev.months.map(m => (prev.months.length > 7 ? m.label.slice(0, 3) : m.label)), [{ color: PALE, values: prev.months.map(m => m.a.okAmt) }, { color: BLUE, values: prev.months.map(m => m.b.okAmt) }]);
    table(k, IX, ty, IW, [{ label: 'Gösterge', x: IX + 2.5, w: 'semi' }, { label: ya, x: IX + 104, right: true, color: TEXT }, { label: yb, x: IX + 146, right: true, w: 'bold' }, { label: 'Değişim', x: IX + IW - 2.5, right: true }], rows.map(x => [x.label, x.a, x.b, x.d]),
      { rh, size: 8.2, cell: (ri, c, cx, my) => {
        if (c !== 3) return false;
        const x = rows[ri], good = x.good === null ? TEXT : x.good ? GOOD : BAD, tw = k.width(x.d, 7.8, 'bold'), pw = tw + 7.5;
        k.rect(cx - pw + 1, my - 2.6, pw, 5.2, x.good === null ? TRACK : x.good ? '#E5F6F2' : '#FDEEE6', 2.6);
        if (/^[+−]/.test(x.d)) k.tri(cx - tw - 3.8, my, x.d.startsWith('+'), good); k.mid(x.d, cx - 0.8, my, { size: 7.8, w: 'bold', color: good, align: 'right' }); return true;
      } });
    y += h + GAP; sizesCard(y, sh);
  }

  // ---- Müşteriler ----
  if (on('firms') && r.buyers.length) {
    const y = page(), list = r.buyers.slice(0, 30), rest = r.buyers.slice(30), seen = new Map<string, number>();
    r.buyers.forEach(f => seen.set(f.short, (seen.get(f.short) || 0) + 1));
    const y0 = head(k, 'users', L, y, r.headline.firms, `Onaylanan satışa göre ${rest.length ? `ilk ${list.length} firma` : 'sıralı'}${r.won.length ? '; yeni müşteriler işaretli' : ''}`, false, CW) + 0.5;
    const rh = Math.min(8.6, (BOT - 6 - y0 - 6.6) / list.length);
    const end = table(k, L, y0, CW, [{ label: '#', x: L + 4, w: 'semi', color: MUTE }, { label: 'Firma', x: L + 9, w: 'semi' }, { label: 'Şehir', x: L + 57, color: TEXT, max: 24 }, { label: 'Teklif', x: L + 91, right: true, color: TEXT }, { label: 'Satış', x: L + 102, right: true, color: TEXT }, { label: 'Satış oranı', x: L + 121, right: true }, { label: 'Onaylanan satış', x: L + 151, right: true, w: 'bold' }, { label: 'Pay', x: L + 161, right: true, color: TEXT }, { label: 'Tahsilat', x: R - 2.5, right: true, color: TEXT }],
      list.map((f, i) => [String(i + 1), f.name, f.city || '–', trNum(f.n), trNum(f.okN), '', tl(f.okAmt), pct(ratio(f.okAmt, cur.okAmt)), f.col > 0 ? tl(f.col) : '–']), { rh, size: 7.8, cell: (ri, c, cx, ty) => {
        const f = list[ri];
        if (c === 0) { k.mid(String(ri + 1), cx, ty, { size: 7.4, w: 'semi', color: MUTE, align: 'center' }); return true; }
        if (c === 1) {
          // İki firmanın kısa adı aynıysa tam adı yazılır
          const s = k.fit(seen.get(f.short)! > 1 ? f.name : f.short, f.isNew ? 38 : 46, 8, 'semi'); k.mid(s, cx, ty, { size: 8, w: 'semi' });
          if (f.isNew) { const nx = cx + k.width(s, 8, 'semi') + 1.8; k.rect(nx, ty - 1.8, 7.4, 3.6, '#E5F6F2', 1.2); k.mid('Yeni', nx + 3.7, ty, { size: 6.4, w: 'bold', color: GOOD, align: 'center' }); }
          return true;
        }
        if (c === 5) { const rr = ratio(f.okN, f.n); k.mid(pct(rr), L + 113, ty, { size: 7.8, w: 'bold', align: 'right' }); k.bar(L + 114.5, ty, 7.5, rr, rateColor(rr), 1.6); return true; }
        return false;
      } });
    const foot = [rest.length ? `Diğer ${trNum(rest.length)} firma: ${tl(rest.reduce((a, f) => a + f.okAmt, 0))}` : '', r.hidden.n ? `Sıralamaya alınmayan ${trNum(r.hidden.n)} firma: ${tl(r.hidden.amt)}` : ''].filter(Boolean).join('   ·   ');
    if (foot) k.text(foot, R - 2.5, end + 4.2, { size: 7.6, w: 'semi', color: TEXT, align: 'right' });
  }

  // ---- Şehirler ----
  if (on('places') && r.cities.length) {
    let y = page();
    y = head(k, 'pin', L, y, r.headline.cities, 'Onaylanan satışa göre sıralı; satış oranı adet olarak', false, CW) + 0.5;
    const top3 = r.cities.filter(c => c.okAmt > 0).slice(0, 3);
    if (top3.length === 3) { tiles(k, y, 21, top3.map((c, i) => ({ label: `${i + 1}. ${c.label}`, value: tl(c.okAmt), sub: `${trNum(c.n)} teklif, ${trNum(c.okN)} satış, satıştaki payı ${pct(ratio(c.okAmt, cur.okAmt))}`, color: [TEAL, BLUE, SKY][i] })), { bottom: true }); y += 21 + GAP; }
    const rates = r.cityRates.slice(0, 10), rr2 = Math.ceil(rates.length / 2), ch = rates.length > 1 ? 18 + rr2 * 7 : 0;
    const list = r.cities.slice(0, 18), rh = Math.min(9, (BOT - y - 6.6 - (ch ? ch + GAP : 0) - 0.5) / list.length);
    y = table(k, L, y, CW, [{ label: '#', x: L + 4 }, { label: 'Şehir', x: L + 9, w: 'semi' }, { label: 'Teklif', x: L + 68, right: true, color: TEXT }, { label: 'Satış', x: L + 82, right: true, color: TEXT }, { label: 'Teklif tutarı', x: L + 118, right: true, color: TEXT }, { label: 'Onaylanan satış', x: L + 153, right: true, w: 'bold' }, { label: 'Satış oranı', x: R - 2.5, right: true }],
      list.map(c => ['', c.label, trNum(c.n), trNum(c.okN), tl(c.amt), tl(c.okAmt), '']), { rh, size: 8, cell: (ri, c, cx, ty) => {
        if (c === 0) { k.mid(String(ri + 1), cx, ty, { size: 7.4, w: 'semi', color: MUTE, align: 'center' }); return true; }
        if (c !== 6) return false;
        const v = ratio(list[ri].okN, list[ri].n); k.mid(pct(v), L + 167, ty, { size: 8, w: 'bold', align: 'right' }); k.bar(L + 169.5, ty, 20, v, rateColor(v), 2); return true;
      } });
    if (ch) {
      y += GAP + 0.5; const ch2 = Math.min(BOT - y, 18 + rr2 * 9); k.card(L, y, CW, ch2);
      const y0 = head(k, 'target', IX, y + 4, 'Küçük ve orta boy işlerde satış oranı', '1 milyon TL altındaki işler, adet olarak; en az 10 teklif verilen şehirler', true) + 0.5, h2 = (ch2 - (y0 - y) - 2.5) / rr2, cw = (IW - 8) / 2;
      rates.forEach((c, i) => {
        const x = IX + (i % 2) * (cw + 8), cy = y0 + h2 * (Math.floor(i / 2) + 0.5), v = ratio(c.okN, c.n);
        k.mid(c.label, x, cy, { size: 8.2, w: 'semi', max: 26 }); k.bar(x + 28, cy, 24, v, TEAL, 2.4); k.mid(pct(v), x + 62, cy, { size: 8.4, w: 'bold', align: 'right' });
        k.mid(`${trNum(c.n)} teklif, ${trNum(c.okN)} satış`, x + cw, cy, { size: 7.2, color: MUTE, align: 'right' });
      });
    }
  }

  // ---- Ürünler ----
  if (on('products') && r.products.byValue.length) {
    let y = page();
    const sets = ([[r.products.byValue, 'Tutara göre en çok satan 10 ürün', 'Onaylanan tekliflerin kalemlerinden, KDV dahil TL', TEAL, false], [r.products.byQty, 'Adede göre en çok satan 10 ürün', 'Yalnız birimi adet olan kalemler', BLUE, true]] as [typeof r.products.byValue, string, string, string, boolean][]).filter(s => s[0].length);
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
    let y = page();
    const parts = [{ label: 'Satışa döndü', sub: 'Müşteri onayladı', n: cur.okN, v: cur.okAmt, c: TEAL }, { label: 'Karar bekliyor', sub: 'Müşterinin cevabı bekleniyor', n: op.pendingN, v: op.pendingAmt, c: BLUE }, { label: 'Beklenmiyor', sub: 'Takipten çıkan teklifler', n: op.passiveN, v: op.passiveAmt, c: GREY }, { label: 'İptal', sub: 'Siparişten sonra iptal', n: op.cancelledN, v: op.cancelledAmt, c: NAVY }].filter(p => p.n);
    const reasons = [...op.reasons].slice(0, 7), a1 = r.ages.length, a2 = reasons.length, sz = sizesWithPrev ? 0 : 50;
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
      k.mid(tl(p.v), x + 4.4, cy + 7, { size: 9.4, w: 'bold', max: IW / 4 - 6 }); k.mid(`${trNum(p.n)} teklif, tutarın ${pct(ratio(p.v, cur.amt))}`, x + 4.4, cy + 11.3, { size: 7, color: MUTE }); k.mid(p.sub, x + 4.4, cy + 15, { size: 7, color: MUTE });
    });
    y += 68 + GAP;
    if (a1) {
      const h = 17 + detailH(a1, rh) + 3.5; k.card(L, y, CW, h);
      detail(k, IX, head(k, 'hourglass', IX, y + 4, `Karar bekleyen ${trNum(op.pendingN)} teklif`, 'Teklifin verildiği günden bugüne geçen süreye göre') + 1.5, IW, r.ages, ['Ne kadar süredir', 'Teklif', 'Ortalama teklif'], [TEAL, BLUE, SKY, NAVY], rh); y += h + GAP;
    }
    if (a2) {
      const h = 17 + detailH(a2, rh) + 3.5; k.card(L, y, CW, h);
      detail(k, IX, head(k, 'help', IX, y + 4, 'Neden beklenmiyor?', `Takipten çıkan ${trNum(op.passiveN)} teklif.${op.reasons.some(g => !g.known) ? ' "Diğer": ayrı bir neden yazılmamış teklifler' : ''}`, true) + 1.5, IW, reasons, ['Neden', 'Teklif', 'Ortalama teklif'], [BLUE, NAVY, TEAL, SKY, GREY], rh); y += h + GAP;
    }
    if (sz) sizesCard(y, sz);
  }

  // ---- Tahsilat ve harcama ----
  if (on('money') && (cur.col > 0 || cur.exp > 0)) {
    let y = page();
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
    let y = page();
    const ICONS: [RegExp, ReportIcon][] = [[/depo/i, 'store'], [/nakliye/i, 'truck'], [/bekleyen/i, 'clock'], [/büyük iş/i, 'target'], [/müşteri/i, 'users'], [/ertelenen/i, 'calendar'], [/şehir|fırsat/i, 'pin'], [/hedef/i, 'trend']];
    const main = r.base ? r.plan.filter(p => !/^Satış hedefi/.test(p.title)) : r.plan;
    if (r.base) {
      k.fade(L, y, CW, 21, NAVY, BLUE);
      k.icon('trend', L + 6, y + 6.7, 7.6, WHITE);
      k.text(r.period.kind === 'year' ? `${r.period.year + 1} satış hedefi` : 'Yeni satış hedefi', L + 18, y + 10, { size: 14.5, w: 'bold', color: WHITE }); k.text('Yeni hedef bu iki rakama göre belirlenebilir.', L + 18, y + 15, { size: 7.8, color: '#D5E6F5' });
      ([['Tamamlanan ayların ortalaması', r.base.avg], ['Son 6 ayın ortalaması', r.base.last6]] as [string, number][]).forEach(([a, v], i) => { const x = L + 98 + i * 49; k.rect(x - 4, y + 5, 0.5, 11, '#5FD9C6'); k.text(a, x, y + 8.6, { size: 7.4, color: '#D5E6F5' }); k.text(tl(v), x, y + 14.6, { size: 12, w: 'bold', color: WHITE }); });
      y += 21 + GAP;
    }
    const noteL = r.notes.map(n => k.lines(n, CW - 2, 7).length), noteH = 6.5 + noteL.reduce((a, n) => a + n * 3.5 + 0.7, 0);
    const cw = (IW - 3) / 2, wide = (i: number) => (i === main.length - 1 && i % 2 === 0 ? IW : cw), need = main.map((p, i) => 12.5 + k.lines(p.text, wide(i) - 18, 8.6).length * 4.6 + 2.5), rowsN = Math.ceil(main.length / 2);
    const rowH = Array.from({ length: rowsN }, (_, i) => Math.max(need[i * 2], need[i * 2 + 1] || 0)), sum = rowH.reduce((a, b) => a + b, 0);
    const spare = Math.max(0, BOT - y - noteH - 4 - 17 - 3.5 - 3 * (rowsN - 1) - sum), add = Math.min(4, spare / Math.max(1, rowsN));
    const h = 17 + sum + add * rowsN + 3 * (rowsN - 1) + 4; k.card(L, y, CW, h, { fill: '#F8FBFE' });
    let ty = head(k, 'bulb', IX, y + 4, r.planTitle, 'Bu raporun rakamlarından ve sahadaki tespitlerden') + 1.5;
    main.forEach((p, i) => {
      const rowI = Math.floor(i / 2), bh = rowH[rowI] + add, x = IX + (i % 2) * (cw + 3);
      k.card(x, ty, wide(i), bh, { r: 2.4 }); k.badge(ICONS.find(([re]) => re.test(p.title))?.[1] || 'star', x + 4, ty + 4.2, 8.6, i % 4 === 1 || i % 4 === 2);
      k.text(p.title, x + 15.5, ty + 8, { size: 9.8, w: 'bold', max: wide(i) - 18 }); k.para(p.text, x + 15.5, ty + 13.2, wide(i) - 18, { size: 8.6, color: TEXT, lead: 4.6 });
      if (i % 2 || i === main.length - 1) ty += bh + 3;
    });
    y = Math.max(y + h + 6, BOT - noteH + 2);
    k.text('Rakamlar nasıl hesaplandı?', L + 1, y, { size: 8.4, w: 'bold' }); y += 4.6;
    r.notes.forEach(n => { y = k.para(n, L + 1, y, CW - 2, { size: 7, color: MUTE, lead: 3.5 }) + 0.7; });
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
