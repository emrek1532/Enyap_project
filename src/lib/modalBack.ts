/**
 * Telefonun geri tuşu önce açık pencereyi kapatır (sayfa değişmez).
 * Bir pencere (`.fixed.inset-0`) açılınca geçmişe tek bir "pencere" kaydı eklenir; geri tuşunda
 * en üstteki pencerenin arka planına tıklanmış gibi yapılır (dışarı dokununca kapanan pencereler kapanır).
 * Arka planı kapatmayan pencereler (ör. teklif formu, yazılanlar kaybolmasın) geri tuşunda açık kalır.
 * Pencere ✕ ile kapanınca eklenen kayıt sessizce geri alınır, böylece geri tuşu yine önceki sayfaya gider.
 * App.tsx'teki sayfa geçmişi dinleyicisinden önce kurulur ve işlediği olayları ona iletmez.
 * Geçmiş hep en çok üç katlıdır: ana sayfa → sayfa → pencere (sayfalar arası geçiş üst üste yazılmaz, App.tsx).
 */
const SEL = '.fixed.inset-0:not(.ios-closing)';

// Kendi yaptığımız history.back() olayları; her biri bitince (varsa) çalışacak iş
const pending: ((() => void) | null)[] = [];

function openModals(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(SEL)).filter(el => el.getClientRects().length > 0);
}

function topModal(list: HTMLElement[]): HTMLElement | undefined {
  let top: HTMLElement | undefined, best = -Infinity;
  for (const el of list) {
    const z = parseInt(getComputedStyle(el).zIndex, 10) || 0;
    if (z >= best) { best = z; top = el; } // eşitse belgede sonra gelen üsttedir
  }
  return top;
}

const isModalState = () => !!window.history.state?.modal;

function sync() {
  if (pending.length) return; // geri gidiş sürüyor; bitince yeniden bakılır
  const open = openModals().length > 0;
  if (open && !isModalState()) {
    window.history.pushState({ ...(window.history.state || {}), modal: true }, '');
  } else if (!open && isModalState()) {
    pending.push(null);
    window.history.back();
  }
}

/**
 * Sayfa değiştirmeden önce: geçmişte üstte pencere kaydı varsa önce o kaldırılır, iş sonra yapılır.
 * Böylece pencereden başka sayfaya geçince eski kayıt geçmişte kalmaz.
 */
export function leaveModalEntry(fn: () => void) {
  if (!isModalState()) { fn(); return; }
  pending.push(fn);
  window.history.back();
}

/**
 * Pencere açıkken arkadaki sayfa kaymasın (index.css `html.modal-open`). Masaüstünde kaybolan kaydırma çubuğunun
 * yeri boşlukla doldurulur, sayfa yana oynamaz. İçi boş dokunma yakalayıcılar (açılır menü) sayılmaz.
 */
function lockPage() {
  const root = document.documentElement;
  const lock = openModals().some(el => el.firstElementChild);
  if (lock === root.classList.contains('modal-open')) return;
  if (lock) root.style.setProperty('--scrollbar', `${window.innerWidth - root.clientWidth}px`);
  root.classList.toggle('modal-open', lock);
}

let queued = false;
function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; lockPage(); sync(); });
}

export function installModalBack() {
  if (typeof MutationObserver === 'undefined') return;
  window.addEventListener('popstate', e => {
    if (pending.length) {
      e.stopImmediatePropagation();
      pending.shift()?.();
      schedule();
      return;
    }
    const list = openModals();
    if (list.length) {
      e.stopImmediatePropagation();
      topModal(list)?.click(); // arka plana dokunma: pencerenin kendi kapatma işi çalışır
      // Kapanmadıysa (ya da altta başka pencere varsa) kayıt yeniden eklenir
      setTimeout(schedule, 50);
      return;
    }
    // Pencere başka yoldan kapanmış (ör. pencereden başka sayfaya geçildi) ama kaydı geçmişte kalmışsa:
    // sayfa geçişini App yapsın, kayıt sıradan sayfa kaydına dönsün
    if (e.state?.modal) window.history.replaceState({ ...e.state, modal: false }, '');
  });
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
}
