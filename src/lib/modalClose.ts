/**
 * Pencere kapanış animasyonu (iOS gibi): React pencereyi DOM'dan sildiği an,
 * görüntüsünün bir kopyası kısa süre ekranda kalır ve aşağı kayarak / küçülerek kaybolur.
 * Her pencereye ayrı kod gerekmez; `.fixed.inset-0` kaplamalarının hepsine uygulanır.
 * Kopya tıklanamaz (arkadaki ekran hemen kullanılabilir) ve animasyon bitince silinir.
 */
const scrolls = new WeakMap<Element, number>();

function restoreScroll(src: Element, dst: Element) {
  const a = document.createTreeWalker(src, NodeFilter.SHOW_ELEMENT);
  const b = document.createTreeWalker(dst, NodeFilter.SHOW_ELEMENT);
  let x: Node | null = a.currentNode, y: Node | null = b.currentNode;
  while (x && y) {
    const top = scrolls.get(x as Element);
    if (top) (y as Element).scrollTop = top;
    x = a.nextNode(); y = b.nextNode();
  }
}

function animateOut(el: HTMLElement) {
  if (!el.firstElementChild) return; // içi boş tıklama yakalayıcı
  const clone = el.cloneNode(true) as HTMLElement;
  clone.classList.add('ios-closing');
  clone.setAttribute('aria-hidden', 'true');
  clone.style.pointerEvents = 'none';
  document.body.appendChild(clone);
  restoreScroll(el, clone);
  let done = false;
  const remove = () => { if (!done) { done = true; clone.remove(); } };
  clone.addEventListener('animationend', e => { if (e.target === clone) remove(); });
  setTimeout(remove, 300);
}

export function installCloseAnimations() {
  if (typeof MutationObserver === 'undefined') return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Kopyada kaydırma yeri korunsun: pencere içindeki kaydırmalar not edilir
  document.addEventListener('scroll', e => {
    const t = e.target;
    if (t instanceof Element) scrolls.set(t, t.scrollTop);
  }, { capture: true, passive: true });
  new MutationObserver(records => {
    if (reduce.matches || document.hidden || document.documentElement.dataset.nav) return;
    // Pencere başka pencereyle değiştiyse (ör. teklif → düzenle) eski kopyayı oynatma: üst üste binmesin
    const opened = records.some(r => Array.from(r.addedNodes).some(n => n instanceof HTMLElement
      && (n.matches('.fixed.inset-0') || !!n.querySelector('.fixed.inset-0'))));
    if (opened) return;
    for (const r of records) {
      r.removedNodes.forEach(n => {
        if (!(n instanceof HTMLElement) || n.classList.contains('ios-closing')) return;
        if (n.matches('.fixed.inset-0')) { animateOut(n); return; }
        // Silinen bölümün içindeki pencereler (iç içe olanlar hariç, yalnız en dıştaki)
        n.querySelectorAll<HTMLElement>('.fixed.inset-0').forEach(m => {
          if (!m.parentElement?.closest('.fixed.inset-0')) animateOut(m);
        });
      });
    }
  }).observe(document.body, { childList: true, subtree: true });
}
