/**
 * Hafif sayfa geçişi (iPhone hissi): sayfa HEMEN değişir, yeni içerik kısa bir kayma + belirme ile gelir.
 * push: sağdan, pop (ana sayfaya dönüş): soldan, fade: menüden sayfalar arası yalnız belirme.
 * Önceden View Transitions (tüm sayfanın görüntüsünü alıp kaydırma) kullanılıyordu; uzun listelerde
 * telefonu yavaşlattığı için kaldırıldı (v1.45.2). Şimdi yalnız `.vt-page` öğesine 180 ms opaklık/kayma
 * oynatılır (GPU'da, sayfayı bekletmez). "Hareketi azalt" açıksa animasyonsuz.
 */
export type NavDir = 'push' | 'pop' | 'fade';

export const navDir = (from: string, to: string): NavDir =>
  to === 'home' ? 'pop' : from === 'home' ? 'push' : 'fade';

const reduce = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

export function navTransition(dir: NavDir, update: () => void) {
  update();
  if (reduce?.matches || document.hidden) return;
  const page = document.querySelector<HTMLElement>('.vt-page');
  if (!page?.animate) return;
  const x = dir === 'push' ? 24 : dir === 'pop' ? -24 : 0;
  page.animate(
    [{ opacity: 0, transform: `translateX(${x}px)` }, { opacity: 1, transform: 'none' }],
    { duration: 180, easing: 'cubic-bezier(.32, .72, 0, 1)' },
  );
}
