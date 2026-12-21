import React, { useEffect, useState } from 'react';
import { Home, LogOut, Bell, BellOff } from 'lucide-react';
import { disablePush, enablePush, pushEnabled, pushSupported } from '../lib/push';
import { HelpGuide } from './HelpGuide';
import { ShortcutKeys } from './ShortcutKeys';

export type NavSection = { id: string; title: string; icon: React.ElementType; tone: string; badge?: number };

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
      <HelpGuide variant="wide" className="col-span-2" />
      <ShortcutKeys variant="wide" className="col-span-2" />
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
 * Telefonda ekranın altındaki sabit menü: Ana Sayfa + seçili bölümler; sağda yuvarlak bildirim düğmesi.
 * Diğer bölümler ana sayfanın altındaki "Uygulamalar"da. Bilgisayarda gizlidir (sol menü kullanılır).
 */
export const BottomNav: React.FC<{
  sections: NavSection[];
  primary: string[];
  active: string;
  onOpen: (id: string) => void;
  onHome: () => void;
  /** Bildirim kutusu (okunmamış sayısı) */
  notifCount?: number;
  onNotifs?: () => void;
}> = ({ sections, primary, active, onOpen, onHome, notifCount = 0, onNotifs }) => {
  const main = primary.map(id => sections.find(s => s.id === id)).filter(Boolean) as NavSection[];
  const item = (key: string, label: string, Icon: React.ElementType, on: boolean, onClick: () => void, badge = 0) => (
    <button key={key} onClick={onClick} aria-current={on ? 'page' : undefined}
      className={`relative flex-1 min-w-0 h-[52px] flex flex-col items-center justify-end pb-[7px] gap-[3px] text-[10px] max-[359px]:text-[9px] tracking-[-0.01em] whitespace-nowrap transition ${on ? 'text-[#0B1B33] font-extrabold' : 'text-[#1F2937] font-semibold'}`}>
      {on ? (
        // Açık sayfa: simge bardan yukarı taşan parlak lacivert yuvarlakta
        <span className="absolute left-1/2 -translate-x-1/2 -top-[20px] w-[46px] h-[46px] rounded-full bg-[linear-gradient(180deg,var(--color-brand-500)_0%,var(--color-brand-700)_55%,var(--color-brand-900)_100%)] text-white flex items-center justify-center shadow-[0_0_0_5px_#F1F6FC,inset_0_1.5px_0_rgba(255,255,255,0.35),0_10px_16px_-6px_rgba(4,55,101,0.6)]">
          <Icon className="w-5 h-5" strokeWidth={2.4} /><Dot n={badge} className="-top-1 -right-1" />
        </span>
      ) : (
        <span className="relative flex items-center justify-center"><Icon className="w-5 h-5" strokeWidth={2.1} /><Dot n={badge} className="-top-2 -right-3" /></span>
      )}
      <span>{label}</span>
    </button>
  );
  const bar = 'pointer-events-auto bg-white border border-slate-900/[0.08] shadow-[0_12px_26px_-12px_rgba(15,23,42,0.45)]';
  return (
    <nav className="vt-tabbar md:hidden fixed bottom-0 inset-x-0 z-40 px-2 pb-[calc(env(safe-area-inset-bottom,0px)+8px)] flex items-end gap-1.5 pointer-events-none">
      <div className={`${bar} flex-1 min-w-0 h-[58px] rounded-full flex items-end px-1 pb-[3px]`}>
        {item('home', 'Ana Sayfa', Home, active === 'home', onHome)}
        {main.map(s => item(s.id, s.title, s.icon, active === s.id, () => onOpen(s.id), s.badge))}
      </div>
      {onNotifs && (
        <button onClick={onNotifs} aria-label="Bildirimler" className={`${bar} relative shrink-0 w-[54px] h-[54px] mb-[2px] rounded-full flex items-center justify-center text-[#0F172A]`}>
          <Bell className="w-[22px] h-[22px]" strokeWidth={2.3} />
          <Dot n={notifCount} className="-top-1 -right-1" />
        </button>
      )}
    </nav>
  );
};
