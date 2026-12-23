/**
 * Resmi teklif sayfasını (PrintableQuoteModal, `.rq-page`) PDF'e resim olarak değil gerçek yazı olarak çizer:
 * tarayıcının yerleştirdiği her satırın konumu ölçülür, aynı yazı tipiyle (Arimo) aynı yere yazılır.
 * Böylece PDF'te yazı seçilir/aranır, Mikro PDF'i gibi her yerde okunur ve büyütünce bozulmaz.
 */
import type { jsPDF } from 'jspdf';
import regularUrl from '@expo-google-fonts/arimo/400Regular/Arimo_400Regular.ttf?url';
import boldUrl from '@expo-google-fonts/arimo/700Bold/Arimo_700Bold.ttf?url';
import boldItalicUrl from '@expo-google-fonts/arimo/700Bold_Italic/Arimo_700Bold_Italic.ttf?url';

const FONTS = [['normal', regularUrl], ['bold', boldUrl], ['bolditalic', boldItalicUrl]] as const;
/** Arimo'nun satır ölçüsü (yükseliş / toplam): taban çizgisi yazı kutusunun bu oranındadır */
const ASCENT = 0.905 / (0.905 + 0.212);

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

/** Bir yazı kutusundaki satırlar: metin, sol kenar, üst ve yükseklik (px) */
function textLines(el: HTMLElement) {
  const out: { s: string; x: number; right: number; top: number; h: number }[] = [];
  const clip = getComputedStyle(el).overflow === 'hidden' ? el.getBoundingClientRect().right : Infinity;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent || '';
    let i = 0;
    for (const ch of t) {
      range.setStart(n, i); range.setEnd(n, i += ch.length);
      const r = range.getClientRects()[0];
      if (!r || r.right > clip + 0.5) continue;
      const last = out[out.length - 1];
      if (last && Math.abs(last.top - r.top) < r.height / 2) { last.s += ch; last.right = r.right; }
      else if (ch.trim()) out.push({ s: ch, x: r.left, right: r.right, top: r.top, h: r.height });
    }
  }
  return out;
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
  pdf.setFillColor(0, 0, 0); pdf.setDrawColor(0, 0, 0);
  for (const el of page.querySelectorAll('.rq-hl')) { const r = rel(el.getBoundingClientRect()); pdf.rect(r.x, r.y, r.w, r.h, 'F'); }
  for (const el of page.querySelectorAll('.rq-box')) {
    const r = rel(el.getBoundingClientRect());
    pdf.setLineWidth(0.3); pdf.roundedRect(r.x + 0.15, r.y + 0.15, r.w - 0.3, r.h - 0.3, 2.85, 2.85, 'S');
  }
  for (const el of page.querySelectorAll<HTMLElement>('.rq-t')) {
    const css = getComputedStyle(el);
    pdf.setFont('Arimo', Number(css.fontWeight) >= 600 ? (css.fontStyle === 'italic' ? 'bolditalic' : 'bold') : 'normal');
    const size = parseFloat(css.fontSize) * mm * (72 / 25.4);
    pdf.setFontSize(size);
    const [r, g, b] = (css.color.match(/[\d.]+/g) || ['0', '0', '0']).map(Number);
    pdf.setTextColor(r, g, b);
    const map = (pdf.getFont() as any).metadata?.cmap?.unicode?.codeMap;
    for (const l of textLines(el)) {
      const s = l.s.replace(/\s+$/, '');
      for (const ch of s) if (map && !map[ch.codePointAt(0)!]) throw new Error(`yazı tipinde yok: ${ch}`);
      const x = (l.x - box.left) * mm, y = (l.top + l.h * ASCENT - box.top) * mm;
      pdf.text(s, x, y);
      if (css.textDecorationLine.includes('underline')) { pdf.setLineWidth(size * 0.026); pdf.line(x, y + 0.9, (l.right - box.left) * mm, y + 0.9); }
    }
  }
}
