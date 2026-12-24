/**
 * Resmi teklif sayfasını (PrintableQuoteModal, `.rq-page`) PDF'e resim olarak değil gerçek yazı olarak çizer:
 * her yazı şablondaki ölçüsüyle (data-x / data-r / data-y, mm) aynı yazı tipiyle (Arimo) yazılır.
 * Böylece PDF'te yazı seçilir/aranır, Mikro PDF'i gibi her yerde okunur ve büyütünce bozulmaz.
 */
import type { jsPDF } from 'jspdf';
import { spacing } from './mikroType';
import regularUrl from '@expo-google-fonts/arimo/400Regular/Arimo_400Regular.ttf?url';
import boldUrl from '@expo-google-fonts/arimo/700Bold/Arimo_700Bold.ttf?url';
import boldItalicUrl from '@expo-google-fonts/arimo/700Bold_Italic/Arimo_700Bold_Italic.ttf?url';

const FONTS = [['normal', regularUrl], ['bold', boldUrl], ['bolditalic', boldItalicUrl]] as const;
const bytes = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

export async function addArimo(pdf: jsPDF) {
  await Promise.all(FONTS.map(async ([style, url]) => {
    const b = await bytes(url);
    let bin = '';
    for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
    pdf.addFileToVFS(`Arimo-${style}.ttf`, btoa(bin));
    pdf.addFont(`Arimo-${style}.ttf`, 'Arimo', style);
  }));
}

/** Sayfayı PDF'in açık sayfasına çizer. Yazı tipinde olmayan bir harf varsa hata verir (çağıran resme döner) */
export async function drawTextPage(pdf: jsPDF, page: HTMLElement, images: Map<string, Uint8Array>) {
  const box = page.getBoundingClientRect();
  const mm = 210 / box.width;
  const rel = (r: DOMRect) => ({ x: (r.left - box.left) * mm, y: (r.top - box.top) * mm, w: r.width * mm, h: r.height * mm });
  for (const img of page.querySelectorAll('img')) {
    if (!images.has(img.src)) images.set(img.src, await bytes(img.src));
    const r = rel(img.getBoundingClientRect());
    pdf.addImage(images.get(img.src)!, 'JPEG', r.x, r.y, r.w, r.h, img.src);
  }
  pdf.setFillColor(0, 0, 0);
  for (const el of page.querySelectorAll('.rq-fill')) { const r = rel(el.getBoundingClientRect()); pdf.rect(r.x, r.y, r.w, r.h, 'F'); }
  // Çizgiler Mikro PDF'indeki gibi: yuvarlak uçlu 6 ince çizgi üst üste (tek dolu şerit ekranda farklı kalınlıkta görünüyordu)
  pdf.setLineCap('round'); pdf.setLineJoin('round');
  for (const el of page.querySelectorAll<HTMLElement>('.rq-hl')) {
    const y = Number(el.dataset.y), x1 = Number(el.dataset.x1), x2 = Number(el.dataset.x2);
    pdf.setLineWidth(0.1323);
    for (const color of el.dataset.under ? [150, 0] : [0]) {
      pdf.setDrawColor(color);
      for (let i = 0; i < 6; i++) pdf.line(x1, y + i * 0.04233, x2, y + i * 0.04233);
    }
  }
  pdf.setDrawColor(0);
  for (const el of page.querySelectorAll('.rq-box')) {
    const r = rel(el.getBoundingClientRect());
    pdf.setLineWidth(0.254); pdf.roundedRect(r.x + 0.127, r.y + 0.127, r.w - 0.254, r.h - 0.254, 2.646, 2.646, 'S');
  }
  for (const el of page.querySelectorAll<HTMLElement>('.rq-t')) {
    const css = getComputedStyle(el);
    const style = Number(css.fontWeight) >= 600 ? (css.fontStyle === 'italic' ? 'bolditalic' : 'bold') : 'normal';
    const pt = Number(el.dataset.pt);
    pdf.setFont('Arimo', style);
    pdf.setFontSize(pt);
    const [r, g, b] = (css.color.match(/[\d.]+/g) || ['0', '0', '0']).map(Number);
    pdf.setTextColor(r, g, b);
    const map = (pdf.getFont() as any).metadata?.cmap?.unicode?.codeMap;
    const s = (el.textContent || '').trimEnd();
    for (const ch of s) if (map && !map[ch.codePointAt(0)!]) throw new Error(`yazı tipinde yok: ${ch}`);
    if (!s) continue;
    const clip = el.dataset.clip?.split(' ').map(Number);
    if (clip) { pdf.saveGraphicsState(); pdf.rect(clip[0], clip[1], clip[2], clip[3], null); pdf.clip(); pdf.discardPath(); }
    const charSpace = spacing(s, style, pt);
    const x = el.dataset.r !== undefined ? Number(el.dataset.r) - pdf.getTextWidth(s) - charSpace * ([...s].length - 1) : Number(el.dataset.x);
    pdf.text(s, x, Number(el.dataset.y), { charSpace });
    if (clip) pdf.restoreGraphicsState();
  }
}
