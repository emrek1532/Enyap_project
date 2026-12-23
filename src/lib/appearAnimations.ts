/**
 * Beliriş animasyonları (iOS gibi), tek yerden tüm sisteme:
 * - Liste açılınca satırlar sırayla (birkaç ms arayla) aşağıdan yukarı süzülerek belirir
 *   (tablo satırları, `divide-y` listeleri, ul/li); "Daha fazla göster" ve yeni eklenen satır da.
 * - Açılır menü / öneri kutusu gibi yüzen parçalar (`absolute`) hafif büyüyerek açılır.
 * Yalnız kullanıcı bir şeye dokunduktan / yazdıktan / sayfa değiştirdikten hemen sonra çalışır;
 * arka planda gelen eşitleme güncellemeleri ekranı oynatmaz. Pencereler (`.fixed.inset-0`) kendi animasyonunu kullanır.
 */
const ROWS = 'tbody > tr, .divide-y > *, ul > li, ol > li';
const EASE = 'cubic-bezier(.16, 1, .3, 1)';
const MAX_STAGGER = 8;
const MAX_ROWS = 16;
const CHECK_ROWS = 40;

let armedUntil = 0;
const arm = (ms: number) => { armedUntil = Math.max(armedUntil, performance.now() + ms); };

function onScreen(r: DOMRect) {
  return r.height > 0 && r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
}

function isFloating(el: HTMLElement) {
  return el.classList.contains('absolute') && /\b(shadow|z-)/.test(el.className);
}

/**
 * İki aşamalı: önce bütün adaylar ölçülür (tek düzen hesabı), sonra animasyonlar başlatılır.
 * Ölçüm ile animasyon iç içe olursa tarayıcı her satırda düzeni yeniden hesaplar (ana sayfaya
 * dönüşte ~90 ms gecikme yapıyordu; v1.46.4'te düzeltildi).
 */
function handle(added: Set<HTMLElement>) {
  const lists: Element[][] = [];
  const groups = new Map<Element, Element[]>();
  const floats: HTMLElement[] = [];
  for (const n of added) {
    // Üst öğesi de yeni eklendiyse o işler
    let covered = false;
    for (let p = n.parentElement; p; p = p.parentElement) if (added.has(p as HTMLElement)) { covered = true; break; }
    if (covered || n.closest('.fixed.inset-0, .ios-closing, [aria-hidden="true"]')) continue;
    if (n.matches('.fixed, .animate-spin, .animate-pulse')) continue;
    if (n.matches(ROWS)) {
      const parent = n.parentElement!;
      if (!groups.has(parent)) { const g: Element[] = []; groups.set(parent, g); lists.push(g); }
      groups.get(parent)!.push(n);
      continue;
    }
    const rows = n.querySelectorAll(ROWS);
    if (rows.length >= 2) { lists.push(Array.from(rows).slice(0, CHECK_ROWS)); continue; }
    if (isFloating(n)) floats.push(n);
  }
  // 1) Ölç (yalnız okuma)
  const rowPlan = lists.map(rows => {
    const out: HTMLElement[] = [];
    for (const row of rows.slice(0, CHECK_ROWS)) {
      if (out.length >= MAX_ROWS) break;
      if (row instanceof HTMLElement && onScreen(row.getBoundingClientRect())) out.push(row);
    }
    return out;
  });
  const floatPlan = floats.filter(f => onScreen(f.getBoundingClientRect()));
  // 2) Oynat (yalnız yazma)
  for (const rows of rowPlan) {
    rows.forEach((row, i) => row.animate(
      [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
      { duration: 280, delay: Math.min(i, MAX_STAGGER) * 16, easing: EASE, fill: 'backwards' },
    ));
  }
  for (const f of floatPlan) {
    f.animate(
      [{ opacity: 0, transform: 'translateY(-6px) scale(.96)' }, { opacity: 1, transform: 'none' }],
      { duration: 180, easing: EASE },
    );
  }
}

export function installAppearAnimations() {
  if (typeof MutationObserver === 'undefined') return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const on = (ms: number) => () => arm(ms);
  document.addEventListener('pointerup', on(800), true);
  document.addEventListener('click', on(800), true);
  document.addEventListener('input', on(600), true);
  document.addEventListener('keydown', on(600), true);
  window.addEventListener('popstate', on(1000));
  arm(2500); // ilk açılış: listeler yüklenirken
  new MutationObserver(records => {
    if (reduce.matches || document.hidden || performance.now() > armedUntil) return;
    const added = new Set<HTMLElement>();
    for (const r of records) r.addedNodes.forEach(n => { if (n instanceof HTMLElement && n.isConnected) added.add(n); });
    if (added.size) handle(added);
  }).observe(document.body, { childList: true, subtree: true });
}
