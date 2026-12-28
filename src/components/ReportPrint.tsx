import { trMoney } from '../lib/num';
import { forShare } from '../lib/shareName';
import { fitText } from '../lib/fitText';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Send, X } from 'lucide-react';

/**
 * PDF raporları (Raporlar sayfası, Tahsilat/Harcama dökümü).
 * Rapor HTML olarak A4 sayfalarına dizilir, her sayfa resme çevrilip PDF'e eklenir.
 * Sayfa bölme gerçek yükseklik ölçülerek yapılır (tablolar sayfa sonunda bölünür, başlık tekrarlanır).
 * Renkler uygulamanınkiler: lacivert #173F73, mavi #006DBB, turkuaz #00B49A.
 */

export type Tone = 'blue' | 'teal' | 'navy' | 'sky' | 'amber' | 'rose' | 'slate';
const TONE: Record<Tone, { c: string; bg: string }> = {
  blue: { c: '#006DBB', bg: '#EAF5FC' },
  teal: { c: '#00B49A', bg: '#E6F7F4' },
  navy: { c: '#173F73', bg: '#EEF2F8' },
  sky: { c: '#5DA9D6', bg: '#EEF6FB' },
  amber: { c: '#D97706', bg: '#FEF6E7' },
  rose: { c: '#E11D48', bg: '#FDECEF' },
  slate: { c: '#5E7491', bg: '#F1F5F9' },
};

/** PDF'e basılacak bir tablo bölümü */
export interface PrintSection {
  heading: string;
  note?: string;
  columns: { label: string; align?: 'left' | 'right'; /** Hücre tek satır (alt satıra düşmez) */ nowrap?: boolean;
    /** Sabit sütun genişliği (px; sayfa 718 px). Biri verilirse tablo sabit düzende çizilir, genişliksiz sütunlar kalanı paylaşır */ width?: number;
    /** Tek satır; sütuna sığmayan yazı sütunun sonunda kesilip "…" eklenir (width ile) */ clip?: boolean }[];
  rows: string[][];
  foot?: string[];
  /** "%66,2" gibi oran sütunları renkli rozet olarak çizilir */
  rateCols?: number[];
  /** Satırların başına sıra numarası */
  rank?: boolean;
  /** Bölüm yeni sayfadan başlar */
  breakBefore?: boolean;
  /** Sıkı tablo: küçük yazı, dar boşluk (tek satır kalan uzun sütunlar sığsın) */
  compact?: boolean;
}

/** PDF'teki grafikler */
export type PrintChart =
  | { type: 'columns'; title: string; subtitle?: string; wide?: boolean; months: string[]; series: { label: string; color: string; values: number[] }[];
      /** Ay etiketlerinin altında renkli yüzde satırı (ör. satış oranı); tutar ekseninden ayrı okunur */
      rates?: { label: string; values: (number | null)[] } }
  | { type: 'share'; title: string; subtitle?: string; center?: string; centerSub?: string; parts: { label: string; value: number; color: string }[] }
  | { type: 'bars'; title: string; subtitle?: string; color: string; half?: boolean; rows: { label: string; value: number; sub?: string; /** Sağda tutar yerine yazılacak değer (ör. "120 adet") */ text?: string }[] };

/** Özet kutusu: [etiket, değer, alt satır] ya da renk ve aylık küçük çizgiyle */
export type PrintKpi = [string, string, string?] | { label: string; value: string; sub?: string; tone?: Tone; spark?: number[] };

export interface PrintDoc {
  title: string;
  period: string;
  /** Kapakta başlığın altındaki kısa açıklama */
  subtitle?: string;
  summary?: PrintKpi[];
  /** Özetin altında "Öne çıkanlar" kutusu */
  highlights?: { text: string; tone?: Tone }[];
  /** Öne çıkanların altında "Öneriler" kutusu (yapılacaklar) */
  suggestions?: { title: string; text: string }[];
  /** Grafiklerin ardından "Harcama · Tasarruf Önerileri" kutusu */
  costTips?: { title: string; text: string }[];
  /** Özetin altında, tablolardan önce çizilen grafikler */
  charts?: PrintChart[];
  sections: PrintSection[];
  fileName: string;
  /** Sığmayan bir blok yüzünden sayfa altı boş kalacaksa sonraki bloklardan tamamı sığanlar öne alınır (sıra değişebilir) */
  fillGaps?: boolean;
  /** Önerilerden sonra, grafiklerden önce basılan önemli tablolar (ör. geçen yılla karşılaştırma) */
  leadSections?: PrintSection[];
  /** Alttaki "Enyap Isı Teklif & Takip" yazısını gizle (sayfa numarası kalır) */
  hideFooter?: boolean;
}

/** Her raporda görünen hazırlayan bilgisi */
export const PREPARER = { name: 'Emre KARAKAYA', title: 'Makine Mühendisi · Bölge Satış Sorumlusu' };

// A4 içerik alanı 190 × 277 mm; sayfa 718 px genişlikte çizilir
const PAGE_W = 718;
const PAGE_H = Math.floor((PAGE_W * 277) / 190);
const FOOT_H = 30;
/** PDF sayfa resminin çözünürlük katı (3 → A4'te ~290 dpi) */
const PDF_SCALE = 3;

const CSS = `
.rp-doc{color:#0B2343;font-family:Arial,Arimo,'Liberation Sans',Helvetica,sans-serif;font-size:11px;line-height:1.38;background:#fff;
  -webkit-print-color-adjust:exact;print-color-adjust:exact}
.rp-doc *{box-sizing:border-box}
.rp-page{position:relative;width:${PAGE_W}px;height:${PAGE_H}px;overflow:hidden;background:#fff}
.rp-blk{padding-bottom:12px}
.rp-cover{position:relative;height:205px;border-radius:14px;overflow:hidden;background:#0b2a4c url('/hero-teklifler-2.webp') right center/cover no-repeat;color:#fff}
.rp-cover .ov{position:absolute;inset:0;background:linear-gradient(90deg,rgba(9,33,62,0.97) 0%,rgba(11,42,76,0.9) 42%,rgba(11,42,76,0.35) 75%,rgba(11,42,76,0.1) 100%)}
.rp-cover .in{position:absolute;left:22px;top:22px;display:flex;flex-direction:column;gap:12px;max-width:420px}
.rp-cover .in img{height:34px;width:auto;display:block;align-self:flex-start}
.rp-cover h1{margin:0;font-size:25px;font-weight:800;letter-spacing:-0.01em;color:#fff;line-height:1.1}
.rp-cover .rp-sub{margin-top:4px;font-size:11px;color:#BFD9F2}
.rp-cover .bot{position:absolute;left:22px;right:22px;bottom:16px;display:flex;gap:26px;padding-top:11px;border-top:1px solid rgba(255,255,255,0.22)}
.rp-cover .bot>div{padding-left:11px;border-left:3px solid var(--c)}
.rp-cover .bot i{display:block;font-style:normal;font-size:8.5px;font-weight:800;letter-spacing:0.09em;text-transform:uppercase;color:#8FC3EC}
.rp-cover .bot b{display:block;font-size:13.5px;font-weight:800;margin-top:2px;color:#fff}
.rp-cover .bot span{display:block;font-size:9.5px;color:#C9DDF1;margin-top:1px}
.rp-run{display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #006DBB;padding:0 2px 7px}
.rp-run img{height:24px;display:block}
.rp-run b{font-size:12px;font-weight:800;color:#173F73}
.rp-run span{font-size:10px;color:#5E7491;margin-left:8px;font-weight:400}
.rp-kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.rp-kpi{position:relative;border:1px solid var(--b);border-radius:12px;padding:10px 11px 9px 15px;background:var(--bg);overflow:hidden;min-height:74px;display:flex;gap:6px;align-items:flex-end}
.rp-kpi .tx{flex:1;min-width:0}
.rp-kpi .sp{flex-shrink:0;width:70px;height:26px;margin-bottom:1px}
.rp-kpi .sp img{display:block;width:70px;height:26px}
.rp-kpi:before{content:'';position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--c);opacity:.8}
.rp-kpi .k{display:flex;align-items:center;gap:6px;font-size:9px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:var(--c)}
.rp-kpi .k i{width:7px;height:7px;border-radius:50%;background:var(--c);display:inline-block}
.rp-kpi .v{display:block;font-size:17px;font-weight:800;margin-top:4px;color:#0B2343;white-space:nowrap;font-variant-numeric:tabular-nums}
.rp-kpi .s{display:block;font-size:9.5px;color:#5E7491;margin-top:2px}
.rp-hl{border:1px solid #CDE6E0;background:#F3FBF9;border-radius:12px;padding:10px 12px 8px}
.rp-hl h3{margin:0 0 6px;font-size:12px;font-weight:800;color:#0B2343;display:flex;align-items:center;gap:6px}
.rp-hl h3 i{width:16px;height:16px;border-radius:5px;background:#00B49A;display:inline-block}
.rp-hl ul{margin:0;padding:0;list-style:none;display:grid;grid-template-columns:1fr 1fr;gap:4px 14px}
.rp-hl li{position:relative;padding-left:13px;font-size:10.5px;color:#17365D}
.rp-hl li:before{content:'';position:absolute;left:0;top:4px;width:7px;height:7px;border-radius:2px;background:var(--c)}
.rp-hl li b{color:#0B2343}
.rp-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.rp-ch{border:1px solid #E2EAF3;border-radius:12px;padding:10px 12px 10px;background:#fff}
.rp-ch.wide{grid-column:1/-1}
.rp-ch h3{margin:0;font-size:12.5px;font-weight:800;color:#0B2343}
.rp-ch .st{font-size:9.5px;color:#5E7491;margin:1px 0 6px}
.rp-leg{display:flex;flex-wrap:wrap;gap:2px 12px;font-size:9.5px;color:#334E6E;margin-bottom:4px}
.rp-leg span{white-space:nowrap}
.rp-leg i{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:4px;vertical-align:-1px}
.rp-leg b{font-weight:800;color:#0B2343}
.rp-donut{display:flex;align-items:center;gap:12px}
.rp-donut .lg{flex:1;min-width:0}
.rp-li{display:flex;align-items:flex-start;gap:6px;font-size:10px;padding:3px 0;border-bottom:1px solid #EEF2F7}
.rp-li:last-child{border-bottom:none}
.rp-li i{width:9px;height:9px;border-radius:3px;flex-shrink:0;margin-top:2px}
.rp-li .x{flex:1;min-width:0}
.rp-li .x span{display:block;color:#17365D;line-height:1.25}
.rp-li .x b{display:block;font-weight:800;white-space:nowrap;font-variant-numeric:tabular-nums;color:#0B2343;line-height:1.25}
.rp-li em{font-style:normal;font-weight:700;color:#5E7491;white-space:nowrap;text-align:right;font-variant-numeric:tabular-nums}
.rp-sg{border:1px solid #F3D9A8;background:#FFFBF2;border-radius:12px;padding:10px 12px 8px}
.rp-sg h3{margin:0 0 6px;font-size:12px;font-weight:800;color:#0B2343;display:flex;align-items:center;gap:6px}
.rp-sg h3 i{width:16px;height:16px;border-radius:5px;background:#D97706;display:inline-block}
.rp-sg ol{margin:0;padding:0;list-style:none}
.rp-sg li{display:flex;gap:8px;padding:4px 0;border-top:1px solid #F6E7C8;font-size:10.5px;color:#17365D}
.rp-sg li:first-child{border-top:none}
.rp-sg li .n{width:18px;height:18px;border-radius:6px;background:#D97706;color:#fff;font-size:9.5px;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0}
.rp-sg li b{color:#0B2343}
.rp-bar{display:flex;align-items:center;gap:8px;padding:4px 0}
.rp-bar .n{width:18px;height:18px;border-radius:6px;background:#EEF2F8;color:#173F73;font-size:9.5px;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0}
.rp-bar .n.top{background:var(--c);color:#fff}
.rp-bar .b{flex:1;min-width:0}
.rp-bar .t{display:flex;justify-content:space-between;gap:8px;font-size:10.5px}
.rp-bar .t span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#0B2343;font-weight:700}
.rp-bar .t em{font-style:normal;font-weight:400;color:#5E7491;font-size:9px;margin-left:5px}
.rp-bar .t b{white-space:nowrap;font-weight:800;font-variant-numeric:tabular-nums}
.rp-track{height:6px;background:#EEF2F7;border-radius:4px;margin-top:3px;overflow:hidden}
.rp-track b{display:block;height:100%;border-radius:4px}
.rp-empty{color:#5E7491;font-style:italic;padding:6px 0}
.rp-sh{display:flex;align-items:baseline;gap:8px;margin:0 0 6px}
.rp-sh h2{margin:0;font-size:13.5px;font-weight:800;color:#0B2343;padding-left:9px;border-left:4px solid #006DBB;line-height:1.15}
.rp-sh p{margin:0;font-size:9.5px;color:#5E7491}
.rp-tb{width:100%;border-collapse:separate;border-spacing:0;font-variant-numeric:tabular-nums;border:1px solid #E2EAF3;border-radius:10px;overflow:hidden}
.rp-tb th{background:#173F73;color:#fff;font-size:9.5px;font-weight:700;padding:6px 7px;text-align:left;white-space:nowrap}
.rp-tb td{padding:5px 7px;border-top:1px solid #EEF2F7;font-size:10.3px;vertical-align:top}
.rp-tb tbody tr:nth-child(even) td{background:#F7FAFD}
.rp-tb .r{text-align:right;white-space:nowrap}
.rp-tb .nw{white-space:nowrap;overflow:hidden}
.rp-dt{white-space:nowrap}.rp-dt i{display:inline-block;width:.58em;text-align:center;font-style:normal}.rp-dt i.p{width:.3em}
.rp-tb.sm th{padding:6px 5px}
.rp-tb.sm td{padding:5px 5px;font-size:9.4px}
.rp-tb tfoot td{background:#EAF5FC;font-weight:800;border-top:2px solid #006DBB;color:#0B2343}
.rp-tb .rk{width:22px;color:#5E7491;font-weight:700}
.rp-pill{display:inline-block;min-width:44px;text-align:center;border-radius:20px;padding:1px 6px;font-weight:800;font-size:9.5px}
.rp-foot{position:absolute;left:0;right:0;bottom:0;height:${FOOT_H}px;display:flex;align-items:flex-end;justify-content:space-between;
  font-size:9.5px;color:#5E7491;border-top:1px solid #E2EAF3;padding:6px 2px 0}
.rp-foot b{color:#173F73}
`;

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const tlFull = (n: number) => `${trMoney(n)} ₺`;
/** Yalnız grafik eksenlerinde kısaltma */
const tlAxis = (n: number) => n >= 1e6 ? `${(n / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} Mn`
  : n >= 1e3 ? `${Math.round(n / 1e3).toLocaleString('tr-TR')} B` : `${Math.round(n)}`;
const pctTxt = (a: number, b: number) => `%${b > 0 ? Math.round((a / b) * 100) : 0}`;

const niceTicks = (max: number, count = 4) => {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || raw;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.999; v += step) out.push(v);
  return out;
};

/** Küçük eğilim çizgisi (özet kutuları) */
function sparkSvg(values: number[], color: string): string {
  const v = values.slice(-12);
  if (v.length < 2 || !v.some(n => n > 0)) return '';
  const W = 70, H = 26, max = Math.max(...v), min = Math.min(0, ...v);
  const x = (i: number) => (i / (v.length - 1)) * W;
  const y = (n: number) => H - 2 - ((n - min) / Math.max(1e-9, max - min)) * (H - 5);
  const pts = v.map((n, i) => `${x(i).toFixed(1)},${y(n).toFixed(1)}`);
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><polygon points="0,${H} ${pts.join(' ')} ${W},${H}" fill="${color}" fill-opacity="0.12"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(v.length - 1).toFixed(1)}" cy="${y(v[v.length - 1]).toFixed(1)}" r="2.4" fill="${color}"/></svg>`;
}

/** Aylık sütun grafiği (ızgara, eksen, isteğe bağlı yüzde çizgisi) */
function columnsSvg(c: Extract<PrintChart, { type: 'columns' }>, W: number): string {
  const H = (c.wide ? 165 : 180) + (c.rates ? 16 : 0), top = 8, bottom = 22 + (c.rates ? 16 : 0), left = 40, right = 6;
  const n = Math.max(1, c.months.length), gw = (W - left - right) / n, k = c.series.length;
  const ticks = niceTicks(Math.max(0, ...c.series.flatMap(s => s.values)));
  const yMax = ticks[ticks.length - 1] || 1;
  const ih = H - top - bottom;
  const y = (v: number) => top + ih * (1 - v / yMax);
  const bw = Math.max(3, Math.min(16, (gw * 0.7 - 2 * (k - 1)) / k));
  const every = Math.max(1, Math.ceil(n / (W > 500 ? 14 : 7)));
  let s = '';
  ticks.forEach(t => {
    s += `<line x1="${left}" x2="${W - right}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" stroke="${t ? '#EEF2F7' : '#B8C7D9'}" stroke-width="1"/>`;
    s += `<text x="${left - 5}" y="${(y(t) + 3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="#5E7491">${tlAxis(t)}</text>`;
  });
  c.months.forEach((m, i) => {
    const gx = left + gw * i + (gw - (bw * k + 2 * (k - 1))) / 2;
    c.series.forEach((se, si) => {
      const v = se.values[i] || 0;
      if (v > 0) {
        const h = Math.max(1.5, ih * (v / yMax));
        s += `<rect x="${(gx + si * (bw + 2)).toFixed(1)}" y="${(top + ih - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(3, bw / 2).toFixed(1)}" fill="${se.color}"/>`;
      }
    });
    const cx = (left + gw * i + gw / 2).toFixed(1);
    if (i % every === 0) s += `<text x="${cx}" y="${top + ih + 15}" text-anchor="middle" font-size="8.5" fill="#5E7491">${esc(m)}</text>`;
    const p = c.rates?.values[i];
    if (c.rates && p !== null && p !== undefined) {
      const t = TONE[p >= 70 ? 'teal' : p >= 50 ? 'blue' : 'amber'];
      s += `<rect x="${(Number(cx) - 15).toFixed(1)}" y="${top + ih + 20}" width="30" height="13" rx="6.5" fill="${t.bg}"/>`;
      s += `<text x="${cx}" y="${top + ih + 29.5}" text-anchor="middle" font-size="8.5" font-weight="700" fill="${t.c}">%${Math.round(p)}</text>`;
    }
  });
  if (c.rates) s += `<text x="${left - 5}" y="${top + ih + 29.5}" text-anchor="end" font-size="8" fill="#5E7491">oran</text>`;
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Arial,Helvetica,sans-serif">${s}</svg>`;
}

/** Halka grafik */
function donutSvg(parts: { value: number; color: string }[], center: string, centerSub: string): string {
  const S = 118, R = 56, r = 37, C = S / 2;
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  let a0 = -Math.PI / 2, s = '';
  const pt = (rad: number, a: number) => `${(C + rad * Math.cos(a)).toFixed(2)} ${(C + rad * Math.sin(a)).toFixed(2)}`;
  if (parts.length === 1) {
    s = `<circle cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="${parts[0].color}" stroke-width="${R - r}"/>`;
  } else parts.forEach(p => {
    const a1 = a0 + (p.value / total) * Math.PI * 2;
    const big = a1 - a0 > Math.PI ? 1 : 0;
    s += `<path d="M${pt(R, a0)} A${R} ${R} 0 ${big} 1 ${pt(R, a1)} L${pt(r, a1)} A${r} ${r} 0 ${big} 0 ${pt(r, a0)} Z" fill="${p.color}" stroke="#fff" stroke-width="1.5"/>`;
    a0 = a1;
  });
  return `<svg width="${S}" height="${S}" viewBox="0 0 ${S} ${S}" font-family="Arial,Helvetica,sans-serif">${s}
    <text x="${C}" y="${C + 2}" text-anchor="middle" font-size="${center.length > 6 ? 13 : 16}" font-weight="800" fill="#0B2343">${esc(center)}</text>
    <text x="${C}" y="${C + 15}" text-anchor="middle" font-size="8.5" fill="#5E7491">${esc(centerSub)}</text></svg>`;
}

const chartHead = (title: string, sub?: string) => `<h3>${esc(title)}</h3>${sub ? `<div class="st">${esc(sub)}</div>` : '<div class="st"></div>'}`;

function chartHtml(c: PrintChart, full: boolean): string {
  const inner = full ? PAGE_W - 26 : (PAGE_W - 10) / 2 - 26;
  if (c.type === 'columns') {
    const leg = `<div class="rp-leg">${c.series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.label)}: <b>${tlFull(s.values.reduce((a, b) => a + b, 0))}</b></span>`).join('')}${c.rates ? `<span><i style="background:#E6F7F4;border:1px solid #00B49A"></i>${esc(c.rates.label)} (altta, ay ay)</span>` : ''}</div>`;
    return `<div class="rp-ch${full ? ' wide' : ''}">${chartHead(c.title, c.subtitle)}${leg}${columnsSvg(c, inner)}</div>`;
  }
  if (c.type === 'share') {
    const parts = c.parts.filter(p => p.value > 0);
    const total = parts.reduce((a, p) => a + p.value, 0);
    if (!total) return `<div class="rp-ch">${chartHead(c.title, c.subtitle)}<div class="rp-empty">Bu dönemde kayıt yok.</div></div>`;
    const top = parts.slice(0, 7);
    const rest = parts.slice(7).reduce((a, p) => a + p.value, 0);
    if (rest > 0) top.push({ label: 'Diğer', value: rest, color: '#B8C7D9' });
    return `<div class="rp-ch">${chartHead(c.title, c.subtitle)}<div class="rp-donut">${donutSvg(top, c.center || pctTxt(top[0].value, total), c.centerSub || top[0].label)}
      <div class="lg">${top.map(p => `<div class="rp-li"><i style="background:${p.color}"></i><div class="x"><span>${esc(p.label)}</span><b>${tlFull(p.value)}</b></div><em>${pctTxt(p.value, total)}</em></div>`).join('')}</div></div></div>`;
  }
  const max = Math.max(1, ...c.rows.map(r => r.value));
  const body = c.rows.length ? c.rows.map((r, i) => `<div class="rp-bar" style="--c:${c.color}"><div class="n${i < 3 ? ' top' : ''}">${i + 1}</div><div class="b">
    <div class="t"><span>${esc(r.label)}${r.sub ? `<em>${esc(r.sub)}</em>` : ''}</span><b>${r.text ? esc(r.text) : tlFull(r.value)}</b></div>
    <div class="rp-track"><b style="background:${c.color};width:${Math.max(1.5, (r.value / max) * 100).toFixed(1)}%"></b></div></div></div>`).join('')
    : '<div class="rp-empty">Bu dönemde kayıt yok.</div>';
  return `<div class="rp-ch${full ? ' wide' : ''}">${chartHead(c.title, c.subtitle)}${body}</div>`;
}

const rateTone = (cell: string): Tone | null => {
  const m = /^%([\d.,]+)/.exec(cell.trim());
  if (!m) return null;
  const v = Number(m[1].replace(/\./g, '').replace(',', '.'));
  return v >= 70 ? 'teal' : v >= 50 ? 'blue' : v > 0 ? 'amber' : 'slate';
};

function kpiHtml(k: PrintKpi, i: number): string {
  const o = Array.isArray(k) ? { label: k[0], value: k[1], sub: k[2], tone: undefined, spark: undefined } : k;
  const t = TONE[o.tone || (['blue', 'teal', 'sky', 'navy', 'amber', 'slate'] as Tone[])[i % 6]];
  const sp = o.spark ? sparkSvg(o.spark, t.c) : '';
  // Küçük çizgi resim olarak eklenir (html2canvas konumlanmış SVG'yi atlayabiliyor)
  const spImg = sp ? `<div class="sp"><img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(sp.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '))}" alt=""/></div>` : '';
  return `<div class="rp-kpi" style="--c:${t.c};--bg:${t.c}0F;--b:${t.c}38"><div class="tx"><span class="k"><i></i>${esc(o.label)}</span><span class="v">${esc(o.value)}</span>${o.sub ? `<span class="s">${esc(o.sub)}</span>` : ''}</div>${spImg}</div>`;
}

type Block = { html: string; table?: { sec: PrintSection }; breakBefore?: boolean };

const metaItems = (doc: PrintDoc) => `<div style="--c:#00B49A"><i>Hazırlayan</i><b>${esc(PREPARER.name)}</b><span>${esc(PREPARER.title)}</span></div>
  <div style="--c:#5DA9D6"><i>Dönem</i><b>${esc(doc.period)}</b><span>Rapor kapsamı</span></div>`;
function coverHtml(doc: PrintDoc): string {
  // Kapak tek parça: logo ve başlık üstte, hazırlayan / dönem altta (aynı banner içinde)
  return `<div class="rp-cover"><div class="ov"></div><div class="in"><img src="/logo-dark.png" alt="ENYAP"/>
    <div><h1>${esc(doc.title)}</h1><div class="rp-sub">${esc(doc.subtitle || 'Enyap Isı Sistemleri Pazarlama Ltd. Şti.')}</div></div></div>
    <div class="bot">${metaItems(doc)}</div></div>`;
}
const runHtml = (doc: PrintDoc) => `<div class="rp-run"><img src="/teklif-logo.jpg" alt="Enyap"/><div><b>${esc(doc.title)}</b><span>${esc(doc.period)}</span></div></div>`;

const FONT = "Arial,Arimo,'Liberation Sans',Helvetica,sans-serif";
// Tarihler sütunda kaymasın: PDF (html2canvas) tabular-nums'u uygulamıyor, her rakam sabit genişlikte kutuya konur
const DATE_RE = /^\d{2}\.\d{2}\.\d{4}$/;
const fixedDate = (d: string) => `<span class="rp-dt">${[...d].map(ch => `<i${ch === '.' ? ' class="p"' : ''}>${ch}</i>`).join('')}</span>`;
// Tutarlar da (220.000,00 TL) aynı şekilde: rakamlar sabit genişlikte, sağa hizalı sütunda alt alta oturur
const MONEY_RE = /^-?[\d.]+,\d{2}(\s+\D{1,4})?$/;
const fixedMoney = (m: string) => {
  const k = m.search(/\s/);
  const num = k < 0 ? m : m.slice(0, k), unit = k < 0 ? '' : m.slice(k);
  return `<span class="rp-dt">${[...num].map(ch => /\d/.test(ch) ? `<i>${ch}</i>` : `<i class="p">${esc(ch)}</i>`).join('')}${esc(unit)}</span>`;
};
const fixedCell = (c: string) => DATE_RE.test(c) ? fixedDate(c) : MONEY_RE.test(c) ? fixedMoney(c) : esc(c);
function tableHtml(sec: PrintSection, rows: string[][], opts: { title: boolean; foot: boolean; offset: number }): string {
  const right = (i: number) => sec.columns[i]?.align === 'right';
  const cell = (c: string, i: number) => {
    const col = sec.columns[i];
    if (col?.clip && col.width) c = fitText(c, col.width - (sec.compact ? 10 : 14) - 3, `${sec.compact ? 9.4 : 10.3}px ${FONT}`);
    const t = sec.rateCols?.includes(i) ? rateTone(c) : null;
    const v = t ? `<span class="rp-pill" style="background:${TONE[t].bg};color:${TONE[t].c}">${esc(c)}</span>` : fixedCell(c);
    return `<td${right(i) ? ' class="r"' : col?.nowrap || col?.clip ? ' class="nw"' : ''}>${v}</td>`;
  };
  const head = opts.title ? `<div class="rp-sh"><h2>${esc(sec.heading)}</h2>${sec.note ? `<p>${esc(sec.note)}</p>` : ''}</div>` : '';
  const th = `<thead><tr>${sec.rank ? '<th class="rk">#</th>' : ''}${sec.columns.map((c, i) => `<th${right(i) ? ' class="r"' : ''}>${esc(c.label)}</th>`).join('')}</tr></thead>`;
  const body = rows.map((r, ri) => `<tr>${sec.rank ? `<td class="rk">${opts.offset + ri + 1}</td>` : ''}${r.map(cell).join('')}</tr>`).join('');
  const foot = opts.foot && sec.foot ? `<tfoot><tr>${sec.rank ? '<td></td>' : ''}${sec.foot.map((c, i) => `<td${right(i) ? ' class="r"' : ''}>${fixedCell(c)}</td>`).join('')}</tr></tfoot>` : '';
  const fixed = sec.columns.some(c => c.width);
  const cols = fixed ? `<colgroup>${sec.rank ? '<col style="width:26px"/>' : ''}${sec.columns.map(c => `<col${c.width ? ` style="width:${c.width}px"` : ''}/>`).join('')}</colgroup>` : '';
  return `${head}<table class="rp-tb${sec.compact ? ' sm' : ''}"${fixed ? ' style="table-layout:fixed"' : ''}>${cols}${th}<tbody>${body}</tbody>${foot}</table>`;
}

/** Raporun blokları: kapak, özet, öne çıkanlar, grafik satırları, tablolar */
function reportBlocks(doc: PrintDoc): Block[] {
  const out: Block[] = [{ html: coverHtml(doc) }];
  if (doc.summary?.length) out.push({ html: `<div class="rp-kpis">${doc.summary.map(kpiHtml).join('')}</div>` });
  if (doc.highlights?.length) out.push({ html: `<div class="rp-hl"><h3><i></i>Öne çıkanlar</h3><ul>${doc.highlights.map(h => `<li style="--c:${TONE[h.tone || 'blue'].c}">${h.text}</li>`).join('')}</ul></div>` });
  if (doc.suggestions?.length) out.push({ html: `<div class="rp-sg"><h3><i></i>Öneriler</h3><ol>${doc.suggestions.map((g, i) => `<li><span class="n">${i + 1}</span><span><b>${esc(g.title)}:</b> ${esc(g.text)}</span></li>`).join('')}</ol></div>` });
  // Yarım genişlikteki grafikler ikişer yan yana
  const charts = doc.charts || [];
  const isFull = (c: PrintChart) => (c.type === 'columns' && !!c.wide) || (c.type === 'bars' && !c.half);
  let pair: PrintChart[] = [];
  // Eşi kalmayan yarım grafik tam genişlikte çizilir (yanı boş kalmasın)
  const flushPair = () => { if (pair.length) out.push({ html: `<div class="rp-grid">${pair.map(c => chartHtml(c, pair.length === 1)).join('')}</div>` }); pair = []; };
  const tableBlock = (sec: PrintSection): Block => (sec.rows.length
    ? { html: '', table: { sec }, breakBefore: sec.breakBefore }
    : { html: `<div class="rp-sh"><h2>${esc(sec.heading)}</h2></div><div class="rp-empty">Bu dönemde kayıt yok.</div>`, breakBefore: sec.breakBefore });
  (doc.leadSections || []).forEach(sec => out.push(tableBlock(sec)));
  charts.forEach(c => {
    if (isFull(c)) { flushPair(); out.push({ html: `<div class="rp-grid">${chartHtml(c, true)}</div>` }); }
    else { pair.push(c); if (pair.length === 2) flushPair(); }
  });
  flushPair();
  if (doc.costTips?.length) out.push({ html: `<div class="rp-sg"><h3><i></i>Harcama · Tasarruf Önerileri</h3><ol>${doc.costTips.map((g, i) => `<li><span class="n">${i + 1}</span><span><b>${esc(g.title)}:</b> ${esc(g.text)}</span></li>`).join('')}</ol></div>` });
  doc.sections.forEach(sec => out.push(tableBlock(sec)));
  return out;
}

/** Blokları ölçüp A4 sayfalarına yerleştirir (tablolar satır satır bölünür) */
function layoutPages(doc: PrintDoc, host: HTMLElement): string[] {
  const measure = (html: string) => {
    const d = document.createElement('div');
    d.className = 'rp-blk';
    d.innerHTML = html;
    host.appendChild(d);
    const h = d.offsetHeight;
    d.remove();
    return h;
  };
  const room = PAGE_H - FOOT_H - 6;
  const run = `<div class="rp-blk">${runHtml(doc)}</div>`;
  const runH = measure(runHtml(doc));
  const pages: string[][] = [[]];
  let used = 0;
  const page = () => pages[pages.length - 1];
  const newPage = () => { pages.push([run]); used = runH; };
  const put = (html: string, h: number) => { page().push(`<div class="rp-blk">${html}</div>`); used += h; };

  const blocks = reportBlocks(doc);
  const done = blocks.map(() => false);
  const fullH = new Map<number, number>();
  const heightOf = (j: number) => {
    if (!fullH.has(j)) { const b = blocks[j]; fullH.set(j, measure(b.table ? tableHtml(b.table.sec, b.table.sec.rows, { title: true, foot: true, offset: 0 }) : b.html)); }
    return fullH.get(j)!;
  };
  // Sığmayan blok yüzünden sayfanın altı boş kalmasın: sonraki bloklardan tamamı sığanlar öne alınır
  const fillGap = (from: number) => {
    if (!doc.fillGaps) return;
    for (let j = from; j < blocks.length && room - used > 90; j++) {
      const b = blocks[j];
      if (done[j] || b.breakBefore || b.table) continue;
      const h = heightOf(j);
      if (used + h > room) continue;
      put(b.table ? tableHtml(b.table.sec, b.table.sec.rows, { title: true, foot: true, offset: 0 }) : b.html, h);
      done[j] = true;
    }
  };

  for (let bi = 0; bi < blocks.length; bi++) {
    if (done[bi]) continue;
    const b = blocks[bi];
    done[bi] = true;
    if (b.breakBefore && used > runH + 1) newPage();
    if (!b.table) {
      const h = heightOf(bi);
      if (used + h > room && page().length > 1) { fillGap(bi + 1); newPage(); }
      put(b.html, h);
      continue;
    }
    // Tablo: satır yükseklikleri bir kez ölçülür
    const sec = b.table.sec;
    const probe = document.createElement('div');
    probe.className = 'rp-blk';
    probe.innerHTML = tableHtml(sec, sec.rows, { title: true, foot: true, offset: 0 });
    host.appendChild(probe);
    const trs = [...probe.querySelectorAll('tbody tr')] as HTMLElement[];
    const rowH = trs.map(tr => tr.offsetHeight);
    const total = probe.offsetHeight;
    const footH = (probe.querySelector('tfoot') as HTMLElement | null)?.offsetHeight || 0;
    probe.remove();
    const base = total - rowH.reduce((a, x) => a + x, 0) - footH; // başlık + thead + boşluk
    const thH = measure(tableHtml(sec, [], { title: false, foot: false, offset: 0 }));
    // Tablo tek sayfaya sığıyorsa bölünmez: bu sayfada yer yoksa tamamı yeni sayfaya geçer
    // (boşluk doldurulan raporda sayfanın üçte birinden fazlası boş kalacaksa tablo bölünür)
    if (used + total > room && runH + total <= room && page().length > 1 && !(doc.fillGaps && room - used > room / 3)) { fillGap(bi + 1); newPage(); }
    let i = 0, first = true;
    while (i < sec.rows.length) {
      const fixed = first ? base : thH;
      let n = 0, h = fixed;
      while (i + n < sec.rows.length && used + h + rowH[i + n] + (i + n + 1 === sec.rows.length ? footH : 0) <= room) { h += rowH[i + n]; n++; }
      // Sayfa sonunda tek başına başlık ya da 2 satır kalmasın
      if (n < Math.min(3, sec.rows.length - i) && page().length > 1) { newPage(); continue; }
      if (n === 0) n = 1;
      // Bölünen tablonun sonraki sayfaya 1-2 satırı kalmasın
      const rest = sec.rows.length - (i + n);
      if (rest > 0 && rest < 3 && n > 3) { n -= 3 - rest; h = fixed + rowH.slice(i, i + n).reduce((a, x) => a + x, 0); }
      const last = i + n >= sec.rows.length;
      put(tableHtml(sec, sec.rows.slice(i, i + n), { title: first, foot: last, offset: i }), h + (last ? footH : 0));
      i += n; first = false;
      if (!last) newPage();
    }
  }
  const N = pages.length;
  return pages.map((p, i) => `${p.join('')}<div class="rp-foot"><span>${doc.hideFooter ? '' : '<b>Enyap Isı Sistemleri</b> · '}${esc(doc.title)} · ${esc(doc.period)}</span><span>Sayfa <b>${i + 1}</b> / ${N}</span></div>`);
}

/** Hazırlanmış rapor: PDF dosyası + önizleme için sayfa resimleri */
export interface BuiltReport { file: File; pages: string[]; title: string }

/** Raporu A4 PDF olarak hazırlar (gönderilmez); önizleme için sayfa resimleri de döner */
export async function buildReportPdf(doc: PrintDoc): Promise<BuiltReport> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas-pro'), import('jspdf')]);
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({ title: doc.title, author: 'Enyap Isı Sistemleri', creator: 'Enyap Isı Teklif & Takip' });
  const previews: string[] = [];
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  // Ölçüm ve çizim ekran dışında yapılır
  const host = document.createElement('div');
  host.className = 'rp-doc';
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${PAGE_W}px;background:#fff`;
  document.body.appendChild(host);
  try {
    // Logo yüklenmeden ölçülürse kapak yüksekliği yanlış çıkar
    await Promise.all(['/teklif-logo.jpg', '/logo-dark.png', '/hero-teklifler-2.webp'].map(src => new Promise<void>(res => { const img = new Image(); img.onload = img.onerror = () => res(); img.src = src; })));
    const pages = layoutPages(doc, host);
    for (let p = 0; p < pages.length; p++) {
      const box = document.createElement('div');
      box.className = 'rp-page';
      box.innerHTML = pages[p];
      host.appendChild(box);
      try {
        await Promise.all([...box.querySelectorAll('img')].map(img => (img.complete ? null : new Promise(r => { img.onload = img.onerror = r; }))));
        // Yazılar net olsun: ~290 dpi, yüksek kaliteli JPEG (eskisi ~190 dpi / %90'dı, harfler bulanıktı)
        const canvas = await html2canvas(box, { scale: PDF_SCALE, backgroundColor: '#ffffff', useCORS: true });
        if (p > 0) pdf.addPage();
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 10, 10, 190, 277);
        // Önizleme için daha küçük resim (telefon belleğini yormasın)
        const pv = document.createElement('canvas');
        pv.width = PAGE_W * 2; pv.height = PAGE_H * 2;
        const ctx = pv.getContext('2d');
        if (ctx) { ctx.imageSmoothingQuality = 'high'; ctx.drawImage(canvas, 0, 0, pv.width, pv.height); }
        previews.push(pv.toDataURL('image/jpeg', 0.92));
        canvas.width = canvas.height = 0; pv.width = pv.height = 0;
      } finally {
        box.remove();
      }
    }
  } finally {
    host.remove();
    style.remove();
  }
  return { file: new File([pdf.output('blob')], `${doc.fileName}.pdf`, { type: 'application/pdf' }), pages: previews, title: doc.title };
}

/** Hazır PDF'i paylaşır (WhatsApp, e-posta…); paylaşım desteklenmiyorsa ya da download=true ise indirir */
export async function sendReportFile(r: BuiltReport, download = false): Promise<string> {
  if (!download && navigator.canShare?.({ files: [r.file] })) {
    // Yalnızca dosya paylaşılır: yanına yazı eklenince WhatsApp dosya adını "DOC-…-WA0001" yapıyor
    try { await navigator.share({ files: [forShare(r.file)] }); return ''; } catch (e) { if ((e as Error)?.name === 'AbortError') return ''; }
  }
  const url = URL.createObjectURL(r.file);
  const a = document.createElement('a');
  a.href = url; a.download = r.file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return `PDF indirildi (${r.file.name}); WhatsApp ya da e-postaya ek olarak ekleyebilirsiniz.`;
}

/** Tüm raporlarda ortak akış: PDF hazırlanır → sayfalar önizlenir → Gönder (paylaş) ya da İndir */
export function useReportSender() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [preview, setPreview] = useState<BuiltReport | null>(null);
  const open = async (doc: PrintDoc) => {
    if (busy) return;
    setBusy(true); setMsg('');
    try { setPreview(await buildReportPdf(doc)); } catch { setMsg('PDF hazırlanamadı, tekrar deneyin.'); } finally { setBusy(false); }
  };
  const modal = preview && createPortal(
    <div className="fixed inset-0 z-[60] bg-slate-900/70 flex items-stretch sm:items-center justify-center sm:p-4" onClick={() => setPreview(null)}>
      <div onClick={e => e.stopPropagation()} className="bg-[#F1F6FC] w-full sm:max-w-3xl sm:rounded-3xl shadow-2xl flex flex-col h-full sm:h-[92vh] overflow-hidden">
        <div className="flex items-center gap-2 px-4 sm:px-6 py-4 bg-gradient-to-br from-[#0b2a4c] to-[#15457a] text-white pt-safe-4">
          <div className="min-w-0 flex-1">
            <h3 className="font-black text-lg tracking-tight truncate">{preview.title}</h3>
            <p className="text-xs text-sky-200/80">{preview.pages.length} sayfa · göndermeden önce kontrol edin</p>
          </div>
          <button onClick={() => setPreview(null)} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0" aria-label="Kapat"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {preview.pages.map((src, i) => (
            <img key={i} src={src} alt={`Sayfa ${i + 1}`} className="w-full max-w-[700px] mx-auto block bg-white shadow-md rounded" />
          ))}
        </div>
        {msg && <p className="px-3 pt-2 bg-white text-xs text-slate-600">{msg}</p>}
        <div className="flex gap-2 p-3 bg-white border-t border-slate-200 pb-safe">
          <button onClick={async () => setMsg(await sendReportFile(preview, true))}
            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50">
            <Download className="w-4 h-4" /> İndir
          </button>
          <button onClick={async () => { const m = await sendReportFile(preview); setMsg(m); if (!m) setPreview(null); }}
            className="flex-[2] flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold">
            <Send className="w-4 h-4" /> Gönder
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
  return { open, busy, msg, modal };
}
