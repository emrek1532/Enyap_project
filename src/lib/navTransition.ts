import { flushSync } from 'react-dom';

/**
 * Hafif sayfa geçişi (iPhone hissi): sayfa HEMEN değişir, yeni içerik kısa bir kayma + belirme ile gelir.
 * push: sağdan, pop (ana sayfaya dönüş): soldan, fade: menüden sayfalar arası hafif yükselerek belirme.
 * Önceden View Transitions (tüm sayfanın görüntüsünü alıp kaydırma) kullanılıyordu; uzun listelerde
 * telefonu yavaşlattığı için kaldırıldı (v1.45.2). Şimdi yalnız `.vt-page` öğesine 240 ms opaklık/kayma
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
  const x = dir === 'push' ? 32 : dir === 'pop' ? -32 : 0;
  page.animate(
    [{ opacity: 0, transform: x ? `translateX(${x}px)` : 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
    { duration: 240, easing: 'cubic-bezier(.16, 1, .3, 1)' },
  );
}

/**
 * Kaydırma konumunu tarayıcı değil uygulama yönetir. Tarayıcı `history.back()` bitince ana sayfanın eski
 * konumunu kendisi geri yüklüyordu; logoya basınca ana sayfa yukarıda değil aşağı kaymış açılıyordu.
 * Logo / Ana Sayfa hep en üste gider; geri tuşu ana sayfada kalınan yere döner.
 */
let homeY = 0;
export function manualScroll() {
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
}
/** Ana sayfadan çıkarken kalınan yer */
export const keepHomeScroll = () => { homeY = window.scrollY; };
/** Geri/ileri tuşu: sayfa hemen çizilir (kaydırılacak yükseklik oluşsun), sonra konum verilir */
export function popTo(tab: string, update: () => void) {
  flushSync(update);
  window.scrollTo({ top: tab === 'home' ? homeY : 0 });
}
