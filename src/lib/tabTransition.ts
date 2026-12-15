/**
 * Sekme geçişi (iOS bölümlü düğme gibi): bir sekmeye (role="tab") dokununca
 * sekme çubuğunun altındaki içerik, seçilen yöne doğru hafifçe kayarak belirir
 * (sağdaki sekme → sağdan, soldaki → soldan). Her sekmeye ayrı kod gerekmez.
 * Web Animations API ile oynatılır; bitince stil kalmaz.
 */
const MAX_UP = 5;

/** Sekme çubuğunun altındaki içerik: çubuğun altında başlayan sonraki kardeşler (gerekirse üst kutulara çıkılır) */
function contentBelow(bar: Element): HTMLElement[] {
  const bottom = bar.getBoundingClientRect().bottom - 2;
  let node: Element | null = bar;
  for (let i = 0; node && node !== document.body && i < MAX_UP; i++, node = node.parentElement) {
    const out: HTMLElement[] = [];
    for (let s = node.nextElementSibling; s && out.length < 6; s = s.nextElementSibling) {
      if (!(s instanceof HTMLElement) || s.matches('.fixed, script, style')) continue;
      const r = s.getBoundingClientRect();
      if (r.height > 0 && r.top >= bottom) out.push(s);
    }
    if (out.length) return out;
  }
  return [];
}

export function installTabTransitions() {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  document.addEventListener('click', e => {
    if (reduce.matches || !(e.target instanceof Element)) return;
    const tab = e.target.closest<HTMLElement>('[role="tab"]');
    const bar = tab?.parentElement;
    if (!tab || !bar || tab.getAttribute('aria-selected') === 'true') return;
    const tabs = Array.from(bar.querySelectorAll(':scope > [role="tab"]'));
    const from = tabs.findIndex(t => t.getAttribute('aria-selected') === 'true');
    const dir = from < 0 ? 0 : tabs.indexOf(tab) > from ? 1 : -1;
    // React tıklamayı eşzamanlı işler; bir sonraki karede yeni içerik yerindedir
    requestAnimationFrame(() => {
      if (!bar.isConnected) return;
      for (const el of contentBelow(bar)) {
        el.animate(
          [{ opacity: 0, transform: `translateX(${dir * 12}px)` }, { opacity: 1, transform: 'none' }],
          { duration: 200, easing: 'cubic-bezier(.32, .72, 0, 1)' },
        );
      }
    });
  }, true);
}
