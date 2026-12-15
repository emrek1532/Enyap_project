import { flushSync } from 'react-dom';

/**
 * iPhone tarzı sayfa geçişi (View Transitions API).
 * push: yeni sayfa sağdan gelir, eskisi hafif sola kayıp kararır (iOS "ileri").
 * pop: eski sayfa sağa çekilir, alttaki geri gelir (iOS "geri").
 * fade: menüden sayfalar arası geçiş (iOS sekme çubuğu gibi yumuşak geçiş).
 * Desteklemeyen tarayıcıda ya da "hareketi azalt" açıkken animasyonsuz değişir.
 */
export type NavDir = 'push' | 'pop' | 'fade';

export const navDir = (from: string, to: string): NavDir =>
  to === 'home' ? 'pop' : from === 'home' ? 'push' : 'fade';

let seq = 0;
export function navTransition(dir: NavDir, update: () => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
  if (!doc.startViewTransition || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update();
    return;
  }
  const id = ++seq;
  const root = document.documentElement;
  root.dataset.nav = dir;
  try {
    doc.startViewTransition(() => flushSync(update)).finished.finally(() => {
      if (id === seq) delete root.dataset.nav;
    });
  } catch {
    update();
  }
}
