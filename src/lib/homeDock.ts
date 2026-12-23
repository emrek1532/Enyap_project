// Telefonda alt menü (bant) + ana sayfadaki "Uygulamalar" düzeni ve basılı tutup sürükleme.
// Bantta olan uygulama Uygulamalar'da görünmez. Düzen cihazda saklanır (home-dock, home-apps-order, home-side).
// Bandın sağındaki yuvarlak düğme de tek kişilik bir yerdir (`side`, varsayılan Bildirimler): boşaltılabilir, başka uygulama konabilir.
// Sürükleme: 400 ms basılı tut → simge parmağı izler; başka simgenin üstüne gelince yer değişir,
// banttan Uygulamalar'a ya da tersine taşınır (bant doluysa yer değiştirir). Bırakınca kaydedilir.
import { useSyncExternalStore } from 'react';
import type React from 'react';

export const DEFAULT_DOCK = ['quotes', 'customers', 'requests', 'messages'];
export const DOCK_MAX = 4;
/** Bildirim kutusu da taşınabilen bir uygulamadır (sayfası yok, pencere açar) */
export const NOTIFS = 'notifs';
type Zone = 'dock' | 'apps' | 'side';
type Layout = { dock: string[]; apps: string[]; side: string | null };
export type DragState = { id: string; from: Zone; x: number; y: number; target: { zone: Zone; index: number } | null };

const read = (k: string): string[] | null => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return Array.isArray(v) ? v : null; } catch { return null; } };
let dockIds: string[] | null = read('home-dock');
// v1.54.0: bantta Notlar'ın yerine Mesajlar geçti; kendi düzenini kurmuş cihazda da bir kez değiştirilir
try {
  if (!localStorage.getItem('home-dock-msg')) {
    localStorage.setItem('home-dock-msg', '1');
    if (dockIds?.includes('notes') && !dockIds.includes('messages')) { dockIds = dockIds.map(x => (x === 'notes' ? 'messages' : x)); localStorage.setItem('home-dock', JSON.stringify(dockIds)); }
  }
} catch { /* yok */ }
let orderIds: string[] = read('home-apps-order') || [];
// null = hiç değiştirilmedi (Bildirimler), '' = boş
let sideId: string | null = localStorage.getItem('home-side');
let drag: DragState | null = null;
let version = 0;
const subs = new Set<() => void>();
const emit = () => { version++; subs.forEach(f => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** Bant ve uygulama sırası (yalnız izinli bölümler) */
export const layoutOf = (all: string[], fallback = DEFAULT_DOCK): Layout => {
  const dock = (dockIds || fallback).filter(id => all.includes(id)).slice(0, DOCK_MAX);
  const s = sideId ?? NOTIFS;
  const side = all.includes(s) && !dock.includes(s) ? s : null;
  const rest = all.filter(id => !dock.includes(id) && id !== side);
  const apps = [...orderIds.filter(id => rest.includes(id)), ...rest.filter(id => !orderIds.includes(id))];
  return { dock, apps, side };
};

const save = (l: Layout) => {
  dockIds = l.dock; orderIds = l.apps; sideId = l.side || '';
  localStorage.setItem('home-dock', JSON.stringify(dockIds));
  localStorage.setItem('home-apps-order', JSON.stringify(orderIds));
  localStorage.setItem('home-side', sideId);
};

/** Sürüklenen simgeyi hedefe taşı (önizleme ve bırakma aynı hesabı kullanır) */
export const moveIn = (l: Layout, d: Pick<DragState, 'id' | 'from' | 'target'>): Layout => {
  if (!d.target || (d.target.zone === 'side' && d.from === 'side')) return l;
  const dock = l.dock.filter(x => x !== d.id), apps = l.apps.filter(x => x !== d.id);
  let side = d.from === 'side' ? null : l.side;
  const { zone, index } = d.target;
  if (zone === 'side') {
    // Yuvarlak düğmedeki uygulama, sürüklenenin geldiği yere geçer
    if (side) { const from = d.from === 'dock' ? dock : apps; from.splice(Math.max(0, l[d.from as 'dock' | 'apps'].indexOf(d.id)), 0, side); }
    side = d.id;
  } else if (zone === 'dock') {
    if (d.from !== 'dock' && dock.length >= DOCK_MAX) {
      // Bant dolu: üstüne gelinen simge sürüklenenin geldiği yere geçer
      const i = Math.min(index, dock.length - 1), out = dock[i];
      dock[i] = d.id;
      if (d.from === 'side') side = out;
      else apps.splice(Math.max(0, l.apps.indexOf(d.id)), 0, out);
    } else dock.splice(Math.min(index, dock.length), 0, d.id);
  } else apps.splice(Math.min(index, apps.length), 0, d.id);
  return { dock, apps, side };
};

// Düzenleme modu (iPhone gibi): basılı tutunca açılır, simgeler titrer, köşede eksi çıkar.
// Simge dışında bir yere dokununca ya da "Bitti" ile kapanır.
let editing = false;
const offEdit = (e: Event) => {
  const t = e.target as HTMLElement | null;
  if (t?.closest?.('[data-slot],[data-minus]')) return;
  setEditing(false);
};
export function setEditing(v: boolean) {
  if (editing === v) return;
  editing = v;
  if (v) setTimeout(() => document.addEventListener('click', offEdit, true));
  else document.removeEventListener('click', offEdit, true);
  emit();
}

export const useHomeLayout = (all: string[], fallback?: string[]) => {
  useSyncExternalStore(subscribe, () => version);
  const base = layoutOf(all, fallback);
  return { base, view: drag ? moveIn(base, drag) : base, drag, editing };
};

/** Banttan ya da yuvarlak düğmeden çıkar (eksi): Uygulamalar'a iner */
export const removeFromDock = (id: string, all: string[], fallback?: string[]) => {
  const l = layoutOf(all, fallback);
  save({ dock: l.dock.filter(x => x !== id), apps: [...l.apps, id], side: l.side === id ? null : l.side });
  emit();
};

let ctx: { all: string[]; fallback?: string[] } = { all: [] };
let timer: ReturnType<typeof setTimeout> | null = null;
let start: { x: number; y: number } | null = null;
let pending: Info | null = null;
let justDragged = 0;

const hit = (x: number, y: number): DragState['target'] | undefined => {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  const slot = el?.closest<HTMLElement>('[data-slot]');
  if (slot) { const [zone, i] = slot.dataset.slot!.split(':'); return { zone: zone as Zone, index: +i }; }
  const zoneEl = el?.closest<HTMLElement>('[data-zone]');
  if (zoneEl) {
    const zone = zoneEl.dataset.zone as Zone;
    if (zoneEl.dataset.fixed) return undefined; // Ana Sayfa: hedefi değiştirme
    return { zone, index: 999 };
  }
  return null;
};

const move = (x: number, y: number) => {
  if (!drag) {
    if (start && Math.hypot(x - start.x, y - start.y) > 8) {
      // Düzenleme modunda beklemeden sürüklenir; değilse kaydırmadır, sürükleme yok
      if (editing && pending) { const p = pending; if (timer) clearTimeout(timer); timer = null; startDrag(p, start.x, start.y); }
      else { cancel(); return; }
    } else return;
  }
  const t = hit(x, y);
  drag = { ...drag, x, y, target: t === undefined ? drag.target : t };
  emit();
};
const up = () => {
  if (drag) {
    const next = moveIn(layoutOf(ctx.all, ctx.fallback), drag);
    if (drag.target) save(next);
    justDragged = Date.now();
  }
  cancel();
};
const onPMove = (e: PointerEvent) => move(e.clientX, e.clientY);
function cancel() {
  if (timer) clearTimeout(timer);
  timer = null; start = null; pending = null;
  window.removeEventListener('pointermove', onPMove);
  window.removeEventListener('pointerup', up);
  if (drag) { drag = null; emit(); }
}
const begin = (x: number, y: number, info: Info) => {
  cancel();
  start = { x, y }; pending = info;
  timer = setTimeout(() => { timer = null; startDrag(info, start?.x ?? x, start?.y ?? y); }, 400);
};
function startDrag(info: Info, x: number, y: number) {
  ctx = { all: info.all, fallback: info.fallback };
  drag = { id: info.id, from: info.from, x, y, target: null };
  if (!editing) { try { navigator.vibrate?.(12); } catch { /* yok */ } }
  setEditing(true);
  emit();
}

// Dokunuş olayları doğrudan simgeye bağlanır: parmak kalkana dek olaylar hep o simgeye gelir
// (simge banda/ızgaraya taşınsa da). touchmove engellenebilir olmalı (passive: false) ki sürüklerken sayfa kaymasın.
type Info = { id: string; from: Zone; all: string[]; fallback?: string[] };
const infos = new WeakMap<HTMLElement, Info>();
const wire = (el: HTMLElement) => {
  el.addEventListener('touchstart', e => { const i = infos.get(el); if (i && e.touches.length === 1) begin(e.touches[0].clientX, e.touches[0].clientY, i); else cancel(); }, { passive: true });
  el.addEventListener('touchmove', e => { const t = e.touches[0]; if (t) move(t.clientX, t.clientY); if (drag) e.preventDefault(); }, { passive: false });
  el.addEventListener('touchend', up);
  el.addEventListener('touchcancel', () => { justDragged = drag ? Date.now() : justDragged; cancel(); });
  // Fare (deneme / dokunmatik olmayan)
  el.addEventListener('pointerdown', e => {
    const i = infos.get(el);
    if (e.pointerType !== 'mouse' || e.button !== 0 || !i) return;
    begin(e.clientX, e.clientY, i);
    window.addEventListener('pointermove', onPMove);
    window.addEventListener('pointerup', up);
  });
};

/** Simgeye verilecek özellikler: basılı tutunca sürükleme başlar; sürüklemeden sonraki tıklama yutulur */
export const dragProps = (id: string, from: Zone, all: string[], fallback?: string[]) => ({
  ref: (el: HTMLElement | null) => {
    if (!el) return;
    if (!infos.has(el)) wire(el);
    infos.set(el, { id, from, all, fallback });
  },
  // Sürüklemeden hemen sonra ve düzenleme modunda dokunuş uygulamayı açmaz (eksi hariç)
  onClickCapture: (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-minus]')) return;
    if (editing || Date.now() - justDragged < 400) { e.preventDefault(); e.stopPropagation(); }
  },
  onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  style: { WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' } as React.CSSProperties,
});
