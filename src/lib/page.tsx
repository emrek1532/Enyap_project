import React, { lazy, useState } from 'react';

const jobs: (() => Promise<unknown>)[] = [];

/**
 * Ayrı dosyadaki ekran/pencere: ilk gerektiğinde iner. React.lazy'den farkı: dosya önceden indiyse aynı karede
 * çizilir (lazy, inmiş dosyada bile bir an boş gösterip ~0,3 sn bekletiyordu; pencereler bu yüzden geç açılıyordu).
 */
export function page<P extends object>(load: () => Promise<React.ComponentType<P>>): React.FC<P> & { preload: () => Promise<unknown> } {
  let ready: React.ComponentType<P> | null = null;
  const get = () => load().then(c => { ready = c; return { default: c }; });
  const Lazy = lazy(get) as unknown as React.ComponentType<P>;
  // Açıkken bileşen değişmez (yazılanlar kaybolmasın)
  const Page = (props: P) => { const [C] = useState(() => ready || Lazy); return <C {...props} />; };
  jobs.push(get);
  return Object.assign(Page, { preload: get });
}

/** Açılıştan sonra ekranlar boş anlarda tek tek indirilir (hepsi birden inince dokunuşlar takılıyordu) */
export async function preloadPages() {
  for (const job of jobs) {
    await new Promise<void>(r => { if ('requestIdleCallback' in window) window.requestIdleCallback(() => r(), { timeout: 1500 }); else setTimeout(r, 60); });
    await job().catch(() => undefined);
  }
}
