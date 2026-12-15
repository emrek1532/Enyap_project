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
  const moreActive = rest.some(s => s.id === active);
  const bar = 'pointer-events-auto bg-white border border-slate-900/[0.08] shadow-[0_12px_26px_-12px_rgba(15,23,42,0.45)]';
  return (
    <>
      {/* Yüzen alt menü: beyaz hap, koyu yazılar; açık sekmenin simgesi yukarı taşan lacivert yuvarlakta + sağda arama */}
      <nav className="vt-tabbar md:hidden fixed bottom-0 inset-x-0 z-40 px-2 pb-[calc(env(safe-area-inset-bottom,0px)+8px)] flex items-end gap-1.5 pointer-events-none">
        <div className={`${bar} flex-1 min-w-0 h-[58px] rounded-full flex items-end px-1 pb-[3px]`}>
          {item('home', 'Ana Sayfa', Home, active === 'home', onHome)}
          {main.map(s => item(s.id, s.title, s.icon, active === s.id, () => onOpen(s.id), s.badge))}
          {onNotifs && item('notifs', 'Bildirimler', Bell, false, onNotifs, notifCount)}
          {item('more', 'Diğer', MoreHorizontal, more || moreActive, () => setMore(true), rest.reduce((a, s) => a + (s.badge || 0), 0))}
        </div>
        {onSearch && (
          <button onClick={onSearch} aria-label="Ara" className={`${bar} shrink-0 w-[54px] h-[54px] mb-[2px] rounded-full flex items-center justify-center text-[#0F172A]`}>
            <Search className="w-[22px] h-[22px]" strokeWidth={2.3} />
          </button>
        )}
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
