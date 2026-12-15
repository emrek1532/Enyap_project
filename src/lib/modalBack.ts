/**
 * Telefonun geri tuşu önce açık pencereyi kapatır (sayfa değişmez).
 * Bir pencere (`.fixed.inset-0`) açılınca geçmişe tek bir "pencere" kaydı eklenir; geri tuşunda
 * en üstteki pencerenin arka planına tıklanmış gibi yapılır (dışarı dokununca kapanan pencereler kapanır).
 * Arka planı kapatmayan pencereler (ör. teklif formu, yazılanlar kaybolmasın) geri tuşunda açık kalır.
 * Pencere ✕ ile kapanınca eklenen kayıt sessizce geri alınır, böylece geri tuşu yine önceki sayfaya gider.
 * App.tsx'teki sayfa geçmişi dinleyicisinden önce kurulur ve işlediği olayları ona iletmez.
 */
const SEL = '.fixed.inset-0:not(.ios-closing)';

let skip = 0; // kendi yaptığımız history.back() olayları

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
  const open = openModals().length > 0;
  if (open && !isModalState()) {
    window.history.pushState({ ...(window.history.state || {}), modal: true }, '');
  } else if (!open && isModalState()) {
    skip++;
    window.history.back();
  }
}

export function installModalBack() {
  if (typeof MutationObserver === 'undefined') return;
  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; sync(); });
  };
  window.addEventListener('popstate', e => {
    if (skip > 0) { skip--; e.stopImmediatePropagation(); return; }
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
