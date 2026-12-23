import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { NOTIFS, dragProps, removeFromDock, useHomeLayout } from '../lib/homeDock';
import { MinusBadge } from './HomeLauncher';
import { Home, LogOut, Bell, BellOff } from 'lucide-react';
import { disablePush, enablePush, pushEnabled, pushSupported } from '../lib/push';
import { HelpGuide } from './HelpGuide';
import { ShortcutKeys } from './ShortcutKeys';

export type NavSection = { id: string; title: string; icon: React.ElementType; tone: string; badge?: number };
/** Bildirimler: bantta/yuvarlak düğmede/Uygulamalar'da duran taşınabilir simge */
export const notifApp = (badge: number): NavSection => ({ id: NOTIFS, title: 'Bildirimler', icon: Bell, tone: 'bg-[#F1F6FC] text-[#006DBB]', badge });

/** Kırmızı sayı rozeti (bekleyen iş) */
const Dot: React.FC<{ n?: number; className?: string }> = ({ n, className = '' }) => (n && n > 0
  ? <span className={`absolute min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[11px] font-black flex items-center justify-center tabular-nums ring-2 ring-white ${className}`}>{n > 99 ? '99+' : n}</span>
  : null);

/** Telefonda ana sayfanın en altında: kılavuz, kestirme anahtarı, bildirim aç/kapat, çıkış (eski "Diğer" penceresindekiler) */
export const MobileTools: React.FC<{ onSignOut?: () => void; userEmail: string }> = ({ onSignOut, userEmail }) => {
  const [push, setPush] = useState<boolean | null>(null);
  useEffect(() => { if (pushSupported()) pushEnabled().then(setPush, () => setPush(false)); }, []);
  const togglePush = async () => {
    try {
      if (push) { await disablePush(); setPush(false); }
      else { await enablePush(userEmail); setPush(true); }
    } catch (e) { alert(e instanceof Error ? e.message : 'Bildirim açılamadı.'); }
  };
  return (
    <div className="md:hidden grid grid-cols-2 gap-2">
      <HelpGuide variant="wide" />
      <ShortcutKeys variant="wide" />
      {push !== null && (
        <button onClick={togglePush} className="flex items-center justify-center gap-2 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700">
          {push ? <Bell className="w-4 h-4 text-brand-600" /> : <BellOff className="w-4 h-4 text-slate-500" />}
          {push ? 'Bildirim açık' : 'Bildirimi aç'}
        </button>
      )}
      {onSignOut && (
        <button onClick={onSignOut} className={`${push === null ? 'col-span-2 ' : ''}flex items-center justify-center gap-2 py-2.5 rounded-xl border border-rose-200 bg-white text-sm font-semibold text-rose-600`}>
          <LogOut className="w-4 h-4" /> Çıkış yap
        </button>
      )}
    </div>
  );
};

/**
 * Telefonda ekranın altındaki sabit menü: Ana Sayfa + seçili bölümler; sağda yuvarlak düğme (varsayılan Bildirimler).
 * Diğer bölümler ana sayfanın altındaki "Uygulamalar"da. Bilgisayarda gizlidir (sol menü kullanılır).
 */
export const BottomNav: React.FC<{
  sections: NavSection[];
  primary: string[];
  active: string;
  onOpen: (id: string) => void;
  onHome: () => void;
}> = ({ sections, primary, active, onOpen, onHome }) => {
  // Bant kullanıcıya göre (basılı tut + sürükle); varsayılan `primary`
  const all = sections.map(s => s.id);
  const { view, drag, editing } = useHomeLayout(all, primary);
  const main = view.dock.map(id => sections.find(s => s.id === id)).filter(Boolean) as NavSection[];
  const ghost = drag && sections.find(s => s.id === drag.id);
  // Banttan çıkan simgenin düğmesi sürükleme bitene dek gizli kalır (kaldırılırsa dokunuş olayları kesiliyor)
  const gone = drag?.from === 'dock' && !view.dock.includes(drag.id) ? ghost : undefined;
  // Yuvarlak düğme: boşsa yalnız sürüklerken/düzenlerken kesik çizgili yer görünür
  const side = view.side ? sections.find(s => s.id === view.side) : undefined;
  const sideGone = drag?.from === 'side' && view.side !== drag.id ? ghost : undefined;
  const round = (s: NavSection, hidden = false) => (
    <button key={s.id} onClick={() => onOpen(s.id)} aria-label={s.title} aria-current={active === s.id ? 'page' : undefined} hidden={hidden}
      {...dragProps(s.id, 'side', all, primary)} {...(hidden ? {} : { 'data-slot': 'side:0' })}
      className={`pointer-events-auto border border-slate-900/[0.08] shadow-[0_12px_26px_-12px_rgba(15,23,42,0.45)] relative shrink-0 w-[54px] h-[54px] mb-[2px] rounded-full flex items-center justify-center ${active === s.id ? 'bg-[linear-gradient(180deg,var(--color-brand-500)_0%,var(--color-brand-700)_55%,var(--color-brand-900)_100%)] text-white' : 'bg-white text-[#0F172A]'} ${drag?.id === s.id ? 'opacity-30' : drag || editing ? 'jiggle' : ''}`}>
      <s.icon className="w-[22px] h-[22px]" strokeWidth={2.3} />
      <Dot n={s.badge} className="-top-1 -right-1" />
      {editing && !drag && <MinusBadge label={s.title} onClick={() => removeFromDock(s.id, all, primary)} className="-top-1.5 -left-1 scale-90" />}
    </button>
  );
  const item = (key: string, label: string, Icon: React.ElementType, on: boolean, onClick: () => void, badge = 0, slot?: number) => (
    <button key={key} onClick={onClick} aria-current={on ? 'page' : undefined} hidden={slot === -1}
      {...(slot !== undefined ? { ...dragProps(key, 'dock', all, primary), 'data-slot': `dock:${slot}` } : { 'data-zone': 'dock', 'data-fixed': '1' })}
      className={`relative flex-1 min-w-0 h-[52px] flex flex-col items-center justify-end pb-[7px] gap-[3px] text-[10px] max-[359px]:text-[9px] tracking-[-0.01em] whitespace-nowrap transition ${drag?.id === key ? 'opacity-30' : (drag || editing) && slot !== undefined ? `jiggle${slot % 2 ? ' jiggle-b' : ''}` : ''} ${on ? 'text-[#0B1B33] font-extrabold' : 'text-[#1F2937] font-semibold'}`}>
      {on ? (
        // Açık sayfa: simge bardan yukarı taşan parlak lacivert yuvarlakta
        <span className="absolute left-1/2 -translate-x-1/2 -top-[20px] w-[46px] h-[46px] rounded-full bg-[linear-gradient(180deg,var(--color-brand-500)_0%,var(--color-brand-700)_55%,var(--color-brand-900)_100%)] text-white flex items-center justify-center shadow-[0_0_0_5px_#F1F6FC,inset_0_1.5px_0_rgba(255,255,255,0.35),0_10px_16px_-6px_rgba(4,55,101,0.6)]">
          <Icon className="w-5 h-5" strokeWidth={2.4} /><Dot n={badge} className="-top-1 -right-1" />
        </span>
      ) : (
        <span className="relative flex items-center justify-center"><Icon className="w-5 h-5" strokeWidth={2.1} /><Dot n={badge} className="-top-2 -right-3" /></span>
      )}
      {editing && !drag && slot !== undefined && slot >= 0 && <MinusBadge label={label} onClick={() => removeFromDock(key, all, primary)} className="-top-2 left-[calc(50%-30px)] scale-90" />}
      <span>{label}</span>
    </button>
  );
  const bar = 'pointer-events-auto bg-white border border-slate-900/[0.08] shadow-[0_12px_26px_-12px_rgba(15,23,42,0.45)]';
  return (
    <nav className="vt-tabbar md:hidden fixed bottom-0 inset-x-0 z-40 px-2 pb-[calc(env(safe-area-inset-bottom,0px)+8px)] flex items-end gap-1.5 pointer-events-none">
      <div data-zone="dock" className={`${bar} flex-1 min-w-0 h-[58px] rounded-full flex items-end px-1 pb-[3px] ${drag ? 'ring-2 ring-brand-300' : ''}`}>
        {item('home', 'Ana Sayfa', Home, active === 'home', onHome)}
        {main.map((s, i) => item(s.id, s.title, s.icon, active === s.id, () => onOpen(s.id), s.badge, i))}
        {gone && item(gone.id, gone.title, gone.icon, false, () => {}, 0, -1)}
      </div>
      {side && round(side)}
      {!side && (drag || editing) && <span key="side-empty" data-slot="side:0" className="pointer-events-auto shrink-0 w-[54px] h-[54px] mb-[2px] rounded-full border-2 border-dashed border-brand-300 bg-white/80" />}
      {sideGone && round(sideGone, true)}
      {ghost && drag && createPortal(
        // Sürüklenen simge parmağı izler
        <div className="fixed z-[80] pointer-events-none -translate-x-1/2 -translate-y-1/2 w-[76px] rounded-2xl bg-white/95 shadow-[0_18px_34px_-10px_rgba(15,40,80,0.55)] px-1 py-2 flex flex-col items-center gap-1 scale-110"
          style={{ left: drag.x, top: drag.y - 28 }}>
          <span className={`w-10 h-10 rounded-xl flex items-center justify-center ${ghost.tone}`}><ghost.icon className="w-5 h-5" /></span>
          <span className="max-w-full truncate text-[11px] font-bold text-[#173F73]">{ghost.title}</span>
        </div>, document.body)}
    </nav>
  );
};
