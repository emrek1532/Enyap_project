/**
 * Resmi teklif sayfasını (PrintableQuoteModal, `.rq-page`) PDF'e resim olarak değil gerçek yazı olarak çizer:
 * her yazı şablondaki ölçüsüyle (data-x / data-r / data-y, mm) aynı yazı tipiyle (Arimo) yazılır.
 * Böylece PDF'te yazı seçilir/aranır, Mikro PDF'i gibi her yerde okunur ve büyütünce bozulmaz.
 */
import type { jsPDF } from 'jspdf';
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

/** Yazı kutusunda görünen metin (genişliği sınırlı kutuda taşan harfler alınmaz) */
function visibleText(el: HTMLElement): string {
  const text = el.textContent || '';
  if (getComputedStyle(el).overflow !== 'hidden') return text;
  const clip = el.getBoundingClientRect().right;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let out = '';
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    let i = 0;
    for (const ch of n.textContent || '') {
      range.setStart(n, i); range.setEnd(n, i += ch.length);
      const r = range.getClientRects()[0];
      if (r && r.right > clip + 0.5) return out;
      out += ch;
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
    pdf.setLineWidth(0.254); pdf.roundedRect(r.x + 0.127, r.y + 0.127, r.w - 0.254, r.h - 0.254, 2.65, 2.65, 'S');
  }
  for (const el of page.querySelectorAll<HTMLElement>('.rq-t')) {
    const css = getComputedStyle(el);
    pdf.setFont('Arimo', Number(css.fontWeight) >= 600 ? (css.fontStyle === 'italic' ? 'bolditalic' : 'bold') : 'normal');
    pdf.setFontSize(Number(el.dataset.pt));
    const [r, g, b] = (css.color.match(/[\d.]+/g) || ['0', '0', '0']).map(Number);
    pdf.setTextColor(r, g, b);
    const map = (pdf.getFont() as any).metadata?.cmap?.unicode?.codeMap;
    const s = visibleText(el).trimEnd();
    for (const ch of s) if (map && !map[ch.codePointAt(0)!]) throw new Error(`yazı tipinde yok: ${ch}`);
    const right = el.dataset.r !== undefined;
    if (s) pdf.text(s, Number(right ? el.dataset.r : el.dataset.x), Number(el.dataset.y), right ? { align: 'right' } : undefined);
  }
}
