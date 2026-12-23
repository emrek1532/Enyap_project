/**
 * Pencere kapanış animasyonu (iOS gibi): React pencereyi DOM'dan sildiği an,
 * kendisi kısa süre daha ekranda tutulur ve aşağı kayarak / küçülerek kaybolur.
 * Her pencereye ayrı kod gerekmez; `.fixed.inset-0` kaplamalarının hepsine uygulanır.
 * Kapanan pencere tıklanamaz (arkadaki ekran hemen kullanılabilir) ve animasyon bitince silinir.
 */
const scrolls = new WeakMap<Element, number>();

function restoreScroll(root: Element) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let x: Node | null = w.currentNode; x; x = w.nextNode()) {
    const top = scrolls.get(x as Element);
    if (top) (x as Element).scrollTop = top;
  }
}

function animateOut(el: HTMLElement) {
  if (!el.firstElementChild) return; // içi boş tıklama yakalayıcı
  // React'in sildiği öğenin kendisi oynatılır (kopyalamak büyük pencerelerde kapanışı geciktiriyordu)
  [el, ...el.children].forEach(x => { (x as HTMLElement).style.animation = ''; });
  el.classList.add('ios-closing');
  el.setAttribute('aria-hidden', 'true');
  el.inert = true;
  el.style.pointerEvents = 'none';
  document.body.appendChild(el);
  restoreScroll(el);
  let done = false;
  const remove = () => { if (!done) { done = true; el.remove(); } };
  el.addEventListener('animationend', e => { if (e.target === el) remove(); });
  setTimeout(remove, 300);
}

export function installCloseAnimations() {
  if (typeof MutationObserver === 'undefined') return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Kapanırken kaydırma yeri korunsun: pencere içindeki kaydırmalar not edilir
  document.addEventListener('scroll', e => {
    const t = e.target;
    if (t instanceof Element) scrolls.set(t, t.scrollTop);
  }, { capture: true, passive: true });
  new MutationObserver(records => {
    if (reduce.matches || document.hidden) return;
    // Pencere başka pencereyle değiştiyse (ör. teklif → düzenle) eskisini oynatma: üst üste binmesin
    const opened = records.some(r => Array.from(r.addedNodes).some(n => n instanceof HTMLElement
      && (n.matches('.fixed.inset-0') || !!n.querySelector('.fixed.inset-0'))));
    if (opened) return;
    for (const r of records) {
      r.removedNodes.forEach(n => {
        // isConnected: silinmedi, yalnız yeri değişti
        if (!(n instanceof HTMLElement) || n.isConnected || n.classList.contains('ios-closing')) return;
        if (n.matches('.fixed.inset-0')) { animateOut(n); return; }
        // Silinen bölümün içindeki pencereler (iç içe olanlar hariç, yalnız en dıştaki)
        n.querySelectorAll<HTMLElement>('.fixed.inset-0').forEach(m => {
          if (!m.parentElement?.closest('.fixed.inset-0')) animateOut(m);
        });
      });
    }
  }).observe(document.body, { childList: true, subtree: true });
}
