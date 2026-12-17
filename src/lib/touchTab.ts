/**
 * Tablet (iPad) ekran klavyesindeki Tab tuşu tarayıcıda odağı bir sonraki kutuya taşımıyor.
 * Parmakla kullanılan cihazlarda Tab / Shift+Tab'ı biz işleriz: formdaki sıradaki yazılabilir
 * alana (input, select, textarea; düğmeler hariç) geçer. Bileşen Tab'ı kendisi işlediyse
 * (preventDefault: öneri seçimi, yeni satır açma) karışmaz.
 */
const FIELDS = 'input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]), select, textarea';

/**
 * Dokunmatik cihaz mı? iPad Safari kendini Mac gibi tanıtır ve bazı durumlarda "pointer: fine" der;
 * bu yüzden dokunma noktası sayısına ve "any-pointer"a da bakılır.
 */
export const isTouchDevice = () => typeof window !== 'undefined' && (
  (navigator.maxTouchPoints || 0) > 0
  || !!window.matchMedia?.('(pointer: coarse)').matches
  || !!window.matchMedia?.('(any-pointer: coarse)').matches
  || /iPad|iPhone|Android/i.test(navigator.userAgent));

/** Formdaki (ya da penceredeki) sıradaki / önceki yazılabilir kutuya geç; düğmeler atlanır. Kutu listede yoksa false. */
export function moveFocus(from: HTMLElement, back = false): boolean {
  const scope = from.closest('form, [role=dialog], .fixed.inset-0') || document.body;
  const list = Array.from(scope.querySelectorAll<HTMLElement>(FIELDS)).filter(el =>
    !(el as HTMLInputElement).disabled && !(el as HTMLInputElement).readOnly && el.tabIndex >= 0 && el.offsetParent !== null);
  const i = list.indexOf(from);
  if (i < 0) return false;
  const next = list[i + (back ? -1 : 1)];
  if (next) {
    next.focus();
    if (next instanceof HTMLInputElement) { try { next.select(); } catch { /* bazı türler seçilemez */ } }
  }
  return true;
}

export function installTouchTab() {
  if (!isTouchDevice()) return;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const from = e.target as HTMLElement;
    if (!from?.matches?.(FIELDS)) return;
    if (moveFocus(from, e.shiftKey)) e.preventDefault();
  });
  // Bazı ekran klavyeleri Tab'ı tuş olayı yerine "sekme karakteri yaz" olarak gönderir
  document.addEventListener('beforeinput', (e) => {
    const ev = e as InputEvent;
    if (ev.inputType !== 'insertText' || ev.data !== '\t' || ev.defaultPrevented) return;
    const from = ev.target as HTMLElement;
    if (!from?.matches?.(FIELDS) || from instanceof HTMLTextAreaElement) return;
    if (moveFocus(from)) ev.preventDefault();
  });
}
