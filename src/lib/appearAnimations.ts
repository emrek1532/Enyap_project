/**
 * Beliriş animasyonları (iOS gibi), tek yerden tüm sisteme:
 * - Liste açılınca satırlar sırayla (birkaç ms arayla) aşağıdan yukarı süzülerek belirir
 *   (tablo satırları, `divide-y` listeleri, ul/li); "Daha fazla göster" ve yeni eklenen satır da.
 * - Açılır menü / öneri kutusu gibi yüzen parçalar (`absolute`) hafif büyüyerek açılır.
 * - Dokununca ortaya çıkan diğer bölümler (açılan ayrıntı, satır içi form) yumuşakça belirir.
 * Yalnız kullanıcı bir şeye dokunduktan / yazdıktan / sayfa değiştirdikten hemen sonra çalışır;
 * arka planda gelen eşitleme güncellemeleri ekranı oynatmaz. Pencereler (`.fixed.inset-0`) kendi animasyonunu kullanır.
 */
const ROWS = 'tbody > tr, .divide-y > *, ul > li, ol > li';
const EASE = 'cubic-bezier(.32, .72, 0, 1)';
const MAX_STAGGER = 12;
const MAX_ROWS = 30;

let armedUntil = 0;
const arm = (ms: number) => { armedUntil = Math.max(armedUntil, performance.now() + ms); };

function onScreen(el: Element) {
  const r = el.getBoundingClientRect();
  return r.height > 0 && r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
}

function staggerRows(rows: Element[]) {
  let i = 0;
  for (const row of rows) {
    if (i >= MAX_ROWS) break;
    if (!(row instanceof HTMLElement) || !onScreen(row)) continue;
    row.animate(
      [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
      { duration: 380, delay: Math.min(i, MAX_STAGGER) * 24, easing: EASE, fill: 'backwards' },
    );
    i++;
  }
}

function isFloating(el: HTMLElement) {
  return el.classList.contains('absolute') && /\b(shadow|z-)/.test(el.className);
}

function handle(added: Set<HTMLElement>) {
  const rowGroups = new Map<Element, Element[]>();
  for (const n of added) {
    // Üst öğesi de yeni eklendiyse o işler
    let covered = false;
    for (let p = n.parentElement; p; p = p.parentElement) if (added.has(p as HTMLElement)) { covered = true; break; }
    if (covered || n.closest('.fixed.inset-0, .ios-closing, [aria-hidden="true"]')) continue;
    if (n.matches('.fixed, .animate-spin, .animate-pulse')) continue;
    if (n.matches(ROWS)) {
      const parent = n.parentElement!;
      if (!rowGroups.has(parent)) rowGroups.set(parent, []);
      rowGroups.get(parent)!.push(n);
      continue;
    }
    const rows = n.querySelectorAll(ROWS);
    if (rows.length >= 2) { staggerRows(Array.from(rows)); continue; }
    if (!onScreen(n)) continue;
    if (isFloating(n)) {
      n.animate(
        [{ opacity: 0, transform: 'translateY(-4px) scale(.97)' }, { opacity: 1, transform: 'none' }],
        { duration: 220, easing: EASE },
      );
    } else if (!document.documentElement.dataset.nav) {
      // Sayfa geçişi sürerken içerik zaten kayıyor; ikinci kez oynatma
      n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
    }
  }
  rowGroups.forEach(rows => staggerRows(rows));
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
