/**
 * Tablet (iPad) ekran klavyesindeki Tab tuşu tarayıcıda odağı bir sonraki kutuya taşımıyor.
 * Parmakla kullanılan cihazlarda Tab / Shift+Tab'ı biz işleriz: formdaki sıradaki yazılabilir
 * alana (input, select, textarea; düğmeler hariç) geçer. Bileşen Tab'ı kendisi işlediyse
 * (preventDefault: öneri seçimi, yeni satır açma) karışmaz.
 */
const FIELDS = 'input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]), select, textarea';

export function installTouchTab() {
  if (!window.matchMedia?.('(pointer: coarse)').matches) return;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const from = e.target as HTMLElement;
    if (!from?.matches?.(FIELDS)) return;
    const scope = from.closest('form, [role=dialog], .fixed.inset-0') || document.body;
    const list = Array.from(scope.querySelectorAll<HTMLElement>(FIELDS)).filter(el =>
      !(el as HTMLInputElement).disabled && !(el as HTMLInputElement).readOnly && el.tabIndex >= 0 && el.offsetParent !== null);
    const i = list.indexOf(from);
    if (i < 0) return;
    const next = list[i + (e.shiftKey ? -1 : 1)];
    e.preventDefault();
    if (!next) return;
    next.focus();
    if (next instanceof HTMLInputElement) { try { next.select(); } catch { /* bazı türler seçilemez */ } }
  });
}
