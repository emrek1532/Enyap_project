import React from 'react';
import { Home, Bell, ChevronRight } from 'lucide-react';

export type SideSection = { id: string; title: string; icon: React.ElementType; badge?: number };

/** Kullanıcı adının baş harfleri (avatar) */
export const initials = (name: string) =>
  name.trim().split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toLocaleUpperCase('tr-TR')).join('') || '?';

/**
 * Tablet ve bilgisayarda (md ve üstü) soldaki geniş koyu menü: logo, bölümler, altta kullanıcı kartı
 * (kartın altında ara, eşitle, bildirim, kılavuz, çıkış düğmeleri: `tools`).
 * Telefonda gizlidir; orada alttaki menü kullanılır.
 */
export const Sidebar: React.FC<{
  sections: SideSection[];
  active: string;
  onOpen: (id: string) => void;
  onHome: () => void;
  /** Ana Sayfa'nın altında Bildirimler: sayfa değil, bildirim kutusunu açar */
  onNotifs?: () => void;
  unread?: number;
  tools?: React.ReactNode;
  userName: string;
  userEmail: string;
  roleLabel: string;
}> = ({ sections, active, onOpen, onHome, onNotifs, unread = 0, tools, userName, userEmail, roleLabel }) => {
  const item = (id: string, title: string, Icon: React.ElementType, onClick: () => void, badge = 0) => {
    const on = active === id;
    return (
      <button key={id} onClick={onClick} aria-current={on ? 'page' : undefined}
        className={`group relative w-full flex items-center gap-3 px-3.5 py-2.5 [@media(max-height:950px)]:py-[7px] rounded-xl text-[14px] font-medium transition-all duration-200 ${on
          ? 'bg-gradient-to-r from-[#087FC8] to-[#006DBB] text-white font-semibold shadow-[0_5px_18px_-7px_rgba(0,159,227,0.65)] ring-1 ring-white/15'
          : 'text-white/90 hover:bg-white/10 hover:text-white'}`}>
        <Icon className="relative w-5 h-5 shrink-0 text-white/95" strokeWidth={1.7} />
        <span className="relative min-w-0 flex-1 truncate text-left">{title}</span>
        {!on && <ChevronRight aria-hidden className="w-3.5 h-3.5 shrink-0 text-white/45 group-hover:text-white/85" />}
        {badge > 0 && <span className="relative min-w-[20px] h-5 px-1.5 rounded-full bg-red-500 text-white text-[11px] font-black flex items-center justify-center tabular-nums" aria-label={`${badge} bekleyen`}>{badge > 99 ? '99+' : badge}</span>}
      </button>
    );
  };
  // Menü üzerindeyken sayfa kaymasın: menü listesi sonuna gelince kaydırma sayfaya geçmez (overscroll-contain);
  // logo / kullanıcı kartı gibi kaymayan yerlerde tekerlek ve parmak hareketi hiç sayfaya gitmez.
  const asideRef = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const el = asideRef.current;
    if (!el) return;
    const block = (e: Event) => {
      for (let n = e.target as HTMLElement | null; n && n !== el; n = n.parentElement) {
        const oy = getComputedStyle(n).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return;
      }
      if (e.cancelable) e.preventDefault();
    };
    el.addEventListener('wheel', block, { passive: false });
    el.addEventListener('touchmove', block, { passive: false });
    return () => { el.removeEventListener('wheel', block); el.removeEventListener('touchmove', block); };
  }, []);
  return (
    <aside ref={asideRef} className="vt-sidebar hidden md:flex fixed inset-y-0 left-0 z-40 w-60 flex-col overflow-hidden bg-gradient-to-b from-[#0A1E3D] via-[#0C2850] to-[#0B2343] text-white pt-safe border-r border-white/5">
      {/* Süs (tıklanmaz): sağ alt yarıda kavisli, yumuşak mavi parlama */}
      <svg aria-hidden viewBox="0 0 240 1000" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 w-full h-full">
        <defs>
          <linearGradient id="sb-g1" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#009FE3" stopOpacity="0.38" /><stop offset="0.6" stopColor="#006DBB" stopOpacity="0.16" /><stop offset="1" stopColor="#0A1E3D" stopOpacity="0" /></linearGradient>
          <linearGradient id="sb-g2" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#5CC4F5" stopOpacity="0.32" /><stop offset="1" stopColor="#006DBB" stopOpacity="0" /></linearGradient>
        </defs>
        <path d="M240 330 C150 430 70 600 120 760 C150 860 210 930 240 960 Z" fill="url(#sb-g1)" />
        <path d="M240 470 C185 540 150 650 185 760 C205 830 230 880 240 900 Z" fill="url(#sb-g2)" />
        <path d="M240 330 C150 430 70 600 120 760 C150 860 210 930 240 960" fill="none" stroke="#7FD3FA" strokeOpacity="0.28" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
      </svg>
      <div aria-hidden className="pointer-events-none absolute -right-16 top-[45%] w-56 h-72 rounded-full bg-[#009FE3]/15 blur-3xl" />
      <button onClick={onHome} className="relative mx-4 mt-6 mb-5 [@media(max-height:950px)]:mt-3 [@media(max-height:950px)]:mb-2 flex flex-col items-center gap-2.5 px-2 py-2 rounded-2xl hover:bg-white/5 text-center transition-colors" title="Ana Sayfa">
        <img src="/logo-dark.png" alt="ENYAP" draggable={false} className="w-full max-w-[190px] h-auto select-none" />
        <span className="text-[13px] font-medium text-white/90">Isı Sistemleri · Teklif & Satış</span>
      </button>
      <nav className="relative flex-1 overflow-y-auto overscroll-contain menu-scroll px-3 pb-2 space-y-1">
        {item('home', 'Ana Sayfa', Home, onHome)}
        {onNotifs && item('notifs', 'Bildirimler', Bell, onNotifs, unread)}
        {([
          { label: 'SATIN ALMA', ids: ['purchases', 'posuppliers'] },
          { label: 'SATIŞ İŞLEMLERİ', ids: ['quotes', 'requests', 'messages', 'materials', 'customers'] },
          { label: 'FİNANS', ids: ['collections', 'receipts', 'expenses', 'returns'] },
          { label: 'DİĞER', ids: ['notes', 'reports'] },
          { label: 'YÖNETİM', ids: ['admin'] },
        ] as const).map(group => {
          const entries = group.ids.map(id => sections.find(s => s.id === id)).filter((s): s is SideSection => Boolean(s));
          if (!entries.length) return null;
          return <div key={group.label} className="pt-3 [@media(max-height:950px)]:pt-1.5 first:pt-1">
            <div className="flex items-center gap-2 px-3.5 pb-1.5">
              <span className="text-[10px] font-bold tracking-[0.11em] text-[#AFC5DE]">{group.label}</span>
              <span aria-hidden className="h-px flex-1 bg-white/15" />
            </div>
            <div className="space-y-0.5">{entries.map(s => item(s.id, s.title, s.icon, () => onOpen(s.id), s.badge))}</div>
          </div>;
        })}
      </nav>
      <div className="relative m-3 p-3.5 rounded-2xl bg-[#0B2343]/80 backdrop-blur-sm border border-[#5CC4F5]/25 shadow-[0_12px_30px_-16px_rgba(0,0,0,0.6)]">
        <div className="flex items-center gap-3" title={userName}>
          <span className="w-11 h-11 rounded-full bg-gradient-to-br from-[#009FE3] to-[#006DBB] flex items-center justify-center text-[15px] font-black shrink-0">{initials(userName)}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold truncate">{userName}</span>
            <span className="block text-xs text-white/65 truncate" title={userEmail}>{roleLabel}</span>
          </span>
        </div>
        {tools && <div className="mt-3 pt-3 border-t border-white/10">{tools}</div>}
      </div>
    </aside>
  );
};
