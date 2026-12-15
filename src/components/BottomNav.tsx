import React, { useEffect, useState } from 'react';
import { Home, MoreHorizontal, LogOut, Bell, BellOff, X, Search } from 'lucide-react';
import { disablePush, enablePush, pushEnabled, pushSupported } from '../lib/push';
import { HelpGuide } from './HelpGuide';
import { ShortcutKeys } from './ShortcutKeys';

export type NavSection = { id: string; title: string; icon: React.ElementType; tone: string; badge?: number };

/** Kırmızı sayı rozeti (bekleyen iş) */
const Dot: React.FC<{ n?: number; className?: string }> = ({ n, className = '' }) => (n && n > 0
  ? <span className={`absolute min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[11px] font-black flex items-center justify-center tabular-nums ring-2 ring-white ${className}`}>{n > 99 ? '99+' : n}</span>
  : null);

/**
 * Telefonda ekranın altındaki sabit menü: en çok kullanılan bölümler tek dokunuşla açılır,
 * diğerleri "Diğer" sayfasında. Bilgisayarda gizlidir (üstteki sekmeler kullanılır).
 */
export const BottomNav: React.FC<{
  sections: NavSection[];
  primary: string[];
  active: string;
  onOpen: (id: string) => void;
  onHome: () => void;
  onSignOut: () => void;
  userEmail: string;
  /** Bildirim kutusu (okunmamış sayısı) */
  notifCount?: number;
  onNotifs?: () => void;
  /** Sağdaki yuvarlak arama düğmesi */
  onSearch?: () => void;
}> = ({ sections, primary, active, onOpen, onHome, onSignOut, userEmail, notifCount = 0, onNotifs, onSearch }) => {
  const [more, setMore] = useState(false);
  const main = primary.map(id => sections.find(s => s.id === id)).filter(Boolean) as NavSection[];
  const rest = sections.filter(s => !primary.includes(s.id));
  const [push, setPush] = useState<boolean | null>(null);
  useEffect(() => { if (pushSupported()) pushEnabled().then(setPush, () => setPush(false)); }, []);
  const togglePush = async () => {
    try {
      if (push) { await disablePush(); setPush(false); }
      else { await enablePush(userEmail); setPush(true); }
    } catch (e) { alert(e instanceof Error ? e.message : 'Bildirim açılamadı.'); }
  };
  const item = (key: string, label: string, Icon: React.ElementType, on: boolean, onClick: () => void, badge = 0) => (
    <button key={key} onClick={onClick} aria-current={on ? 'page' : undefined}
      className={`relative flex-1 min-w-0 h-[52px] flex flex-col items-center justify-center gap-[3px] text-[10px] max-[359px]:text-[9px] tracking-[-0.01em] whitespace-nowrap transition ${on ? 'text-white font-extrabold' : 'text-[#C3D4EA] font-semibold'}`}>
      <span className="relative flex items-center justify-center"><Icon className="w-5 h-5" strokeWidth={on ? 2.5 : 2.1} /><Dot n={badge} className="-top-2 -right-3 !ring-[#163E72]" /></span>
      <span>{label}</span>
      {on && <span className="absolute bottom-0 w-[5px] h-[5px] rounded-full bg-[#7CC0FF] shadow-[0_0_6px_#7CC0FF]" />}
    </button>
  );
  const moreActive = rest.some(s => s.id === active);
  const all = [
    item('home', 'Ana Sayfa', Home, active === 'home', onHome),
    ...main.map(s => item(s.id, s.title, s.icon, active === s.id, () => onOpen(s.id), s.badge)),
    ...(onNotifs ? [item('notifs', 'Bildirimler', Bell, false, onNotifs, notifCount)] : []),
    item('more', 'Diğer', MoreHorizontal, more || moreActive, () => setMore(true), rest.reduce((a, s) => a + (s.badge || 0), 0)),
  ];
  // Arama ortadaysa sekmeler iki yana bölünür (tek sayıda sağda bir fazla)
  const half = onSearch ? Math.floor(all.length / 2) : all.length;
  return (
    <>
      {/* Alt menü: parlak lacivert tam genişlik bar; ortası tümsek, arama düğmesi tümseğin üstünde */}
      <nav className="vt-tabbar md:hidden fixed bottom-0 inset-x-0 z-40 pointer-events-none [--bn-gap:66px] max-[359px]:[--bn-gap:56px]"
        style={{ ['--bn-x' as string]: `calc(2px + (100% - 4px - var(--bn-gap)) * ${half / all.length} + var(--bn-gap) / 2)` }}>
        <div className="relative pointer-events-auto [filter:drop-shadow(0_-6px_14px_rgba(10,35,72,0.28))]">
          {onSearch && (
            <svg aria-hidden viewBox="0 0 168 26" className="absolute left-[var(--bn-x)] -translate-x-1/2 -top-[24px] w-[168px] h-[26px]">
              <defs><linearGradient id="bnHump" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2F6DB5" /><stop offset="1" stopColor="#245A9C" /></linearGradient></defs>
              <path d="M0,24 C44,24 50,0 84,0 C118,0 124,24 168,24 L168,26 L0,26 Z" fill="url(#bnHump)" />
              <path d="M0,24.5 C44,24.5 50,0.5 84,0.5 C118,0.5 124,24.5 168,24.5" fill="none" stroke="rgba(255,255,255,0.28)" />
            </svg>
          )}
          <div className="rounded-t-[22px] bg-[linear-gradient(180deg,#245A9C_0%,#173F73_55%,#0F2E58_100%)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] px-0.5 pb-[max(6px,env(safe-area-inset-bottom,0px))] pt-1.5 flex items-center">
            {all.slice(0, half)}
            {onSearch && <div className="w-[var(--bn-gap)] shrink-0" />}
            {all.slice(half)}
          </div>
          {onSearch && (
            <button onClick={onSearch} aria-label="Ara"
              className="absolute left-[var(--bn-x)] -translate-x-1/2 -top-[30px] w-[56px] h-[56px] rounded-full bg-[linear-gradient(180deg,#5AA8F0_0%,#2F7FD6_50%,#1E63B5_100%)] text-white flex items-center justify-center shadow-[inset_0_2px_0_rgba(255,255,255,0.45),inset_0_-3px_6px_rgba(10,40,90,0.35),0_8px_16px_-6px_rgba(8,30,70,0.6)] ring-[3px] ring-[#1F5294]">
              <Search className="w-6 h-6" strokeWidth={2.4} />
            </button>
          )}
        </div>
      </nav>
      {more && (
        <div className="md:hidden fixed inset-0 z-50 bg-slate-900/50 flex items-end" onClick={() => setMore(false)}>
          <div className="w-full bg-white rounded-t-3xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-black text-slate-900">Diğer bölümler</h3>
              <button onClick={() => setMore(false)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Kapat"><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {rest.map(s => (
                <button key={s.id} onClick={() => { setMore(false); onOpen(s.id); }}
                  className={`flex flex-col items-center gap-1.5 p-3 rounded-2xl border text-xs font-bold ${active === s.id ? 'border-brand-300 bg-brand-50 text-brand-800' : 'border-slate-200 text-slate-700'}`}>
                  <span className={`relative w-10 h-10 rounded-xl flex items-center justify-center ${s.tone}`}><s.icon className="w-5 h-5" /><Dot n={s.badge} className="-top-1.5 -right-1.5" /></span>
                  <span className="text-center leading-tight">{s.title}</span>
                </button>
              ))}
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-2 gap-2">
              <HelpGuide variant="wide" className="col-span-2" />
              <ShortcutKeys variant="wide" className="col-span-2" />
              {push !== null && (
                <button onClick={togglePush} className="flex items-center justify-center gap-2 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700">
                  {push ? <Bell className="w-4 h-4 text-brand-600" /> : <BellOff className="w-4 h-4 text-slate-500" />}
                  {push ? 'Bildirim açık' : 'Bildirimi aç'}
                </button>
              )}
              <button onClick={() => { setMore(false); onSignOut(); }} className={`${push === null ? 'col-span-2 ' : ''}flex items-center justify-center gap-2 py-2.5 rounded-xl border border-rose-200 text-sm font-semibold text-rose-600`}>
                <LogOut className="w-4 h-4" /> Çıkış yap
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
