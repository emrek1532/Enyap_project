// TASLAK (yayında değil): ana sayfaya "Uygulamalar" bölümü, widget seçimi (Düzenle) ve bildirim kutusu.
// SimpleHome `launcher` verilirse kullanılır; şimdilik yalnız deneme sayfası (/preview3/app.html?launch=1) verir.
import React, { useState } from 'react';
import { notifLook } from '../lib/notifLook';
import { splitPending, type PendingCtx } from '../lib/notifPending';
import { useJobChat } from '../lib/jobChat';
import { dragProps, setEditing, useHomeLayout } from '../lib/homeDock';
import { Minus, ArrowRight, Bell, ChevronRight, LayoutGrid, List, X, Settings2 } from 'lucide-react';

export type LaunchApp = { id: string; title: string; icon: React.ElementType; tone: string; badge?: number };
export type HomeNotif = { id: string; title: string; body?: string; from?: string; at: string; read: boolean; kind: 'quote' | 'request' | 'task' | 'po' | 'money' | 'other'; url?: string | null };
export type WidgetDef = { id: string; title: string; sub: string; icon: React.ElementType };

const card = 'bg-white rounded-3xl border border-[#E2EAF3] shadow-[0_12px_30px_-24px_rgba(18,52,91,0.45)]';
const Dot: React.FC<{ n?: number; className?: string }> = ({ n, className = '' }) => (n && n > 0
  ? <span className={`absolute min-w-[20px] h-[20px] px-1 rounded-full bg-rose-500 text-white text-[11px] font-black flex items-center justify-center tabular-nums ring-2 ring-white ${className}`}>{n > 99 ? '99+' : n}</span>
  : null);

/** Uygulamalar: bölüm kısayolları (ızgara / liste), bekleyen iş rozeti; seçim cihazda saklanır */
// Alt menüdeki (bant) uygulamalar burada görünmez; ızgarada basılı tutup sürükleyerek sıralanır / banda taşınır.
// `all`: menüdeki tüm bölümler (kapatılanlar dahil), `apps`: ana sayfada açık olanlar
/** Düzenleme modunda simge köşesindeki eksi: dokununca çıkarır */
export const MinusBadge: React.FC<{ onClick: () => void; className?: string; label: string }> = ({ onClick, className = '', label }) => (
  <span data-minus role="button" aria-label={`${label} çıkar`} onClick={e => { e.stopPropagation(); e.preventDefault(); onClick(); }}
    className={`absolute z-10 w-[22px] h-[22px] rounded-full bg-slate-500/90 text-white flex items-center justify-center shadow ring-2 ring-white ${className}`}>
    <Minus className="w-3.5 h-3.5" strokeWidth={3.2} />
  </span>
);

export const AppsSection: React.FC<{ apps: LaunchApp[]; all: LaunchApp[]; onOpen: (id: string) => void; onHide?: (id: string) => void }> = ({ apps: shown, all, onOpen, onHide }) => {
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('home-apps-view') === 'list' ? 'list' : 'grid'));
  const pick = (v: 'grid' | 'list') => { setView(v); localStorage.setItem('home-apps-view', v); };
  const ids = all.map(a => a.id);
  const { view: lay, drag, editing } = useHomeLayout(ids);
  // Sürüklenen simge banttan geliyorsa ızgarada önizlenir
  const apps = lay.apps.map(id => shown.find(a => a.id === id) || (drag?.id === id ? all.find(a => a.id === id) : undefined)).filter(Boolean) as LaunchApp[];
  // Sürüklenen simge banda geçse de düğmesi gizli kalır (kaldırılırsa dokunuş olayları kesiliyor)
  const gone = drag?.from === 'apps' && !lay.apps.includes(drag.id) ? shown.find(a => a.id === drag.id) : undefined;
  const items = gone ? [...apps, gone] : apps;
  const slot = (a: LaunchApp) => (a === gone ? { hidden: true } : { 'data-slot': `apps:${lay.apps.indexOf(a.id)}` });
  if (!apps.length && !drag) return null;
  return (
    <section className="relative md:hidden">
      <div className="mb-2.5 flex items-center">
        <h2 className="flex-1 flex items-center gap-1.5 text-[15px] font-black text-[#173F73]"><LayoutGrid className="w-4.5 h-4.5 text-[#009FE3]" />Uygulamalar</h2>
        {editing && !drag ? (
          <button onClick={() => setEditing(false)} className="px-4 h-9 rounded-xl bg-[#0b3a75] text-white text-[13px] font-black">Bitti</button>
        ) : <div className="flex p-1 rounded-xl bg-white border border-[#E2EAF3]" role="tablist" aria-label="Görünüm">
          {([['grid', LayoutGrid], ['list', List]] as const).map(([k, I]) => (
            <button key={k} role="tab" aria-selected={view === k} onClick={() => pick(k)} aria-label={k === 'grid' ? 'Izgara' : 'Liste'}
              className={`w-9 h-7 rounded-lg flex items-center justify-center ${view === k ? 'bg-[#0b3a75] text-white' : 'text-slate-500'}`}><I className="w-4 h-4" /></button>
          ))}
        </div>}
      </div>
      {view === 'grid' ? (
        <div data-zone="apps" className="grid grid-cols-4 gap-2 min-h-[88px]">
          {items.map(a => (
            <button key={a.id} onClick={() => onOpen(a.id)} {...dragProps(a.id, 'apps', ids)} {...slot(a)}
              className={`${drag?.id === a.id ? 'opacity-30 ' : drag || editing ? `jiggle${lay.apps.indexOf(a.id) % 2 ? ' jiggle-b' : ''} ` : ''}relative min-w-0 rounded-2xl bg-white border border-white shadow-[0_12px_28px_-22px_rgba(15,60,120,0.7)] px-1 py-2.5 flex flex-col items-center gap-1.5 active:scale-[0.97] transition`}>
              {editing && !drag && onHide && <MinusBadge label={a.title} onClick={() => onHide(a.id)} className="-top-1.5 -left-1.5" />}
              <span className={`relative w-10 h-10 rounded-xl flex items-center justify-center ${a.tone}`}><a.icon className="w-5 h-5" /><Dot n={a.badge} className="-top-2 -right-2" /></span>
              <span className="max-w-full truncate text-[12px] font-bold text-[#173F73] leading-tight">{a.title}</span>
            </button>
          ))}
        </div>
      ) : (
        <ul data-zone="apps" className={`${card} px-2 py-1 divide-y divide-[#E2EAF3]`}>
          {items.map(a => (
            <li key={a.id} hidden={a === gone}>
              <button onClick={() => onOpen(a.id)} {...dragProps(a.id, 'apps', ids)} {...slot(a)} className="relative w-full flex items-center gap-3 px-2 py-2.5 text-left rounded-xl hover:bg-[#F1F6FC]">
                {editing && !drag && onHide && <MinusBadge label={a.title} onClick={() => onHide(a.id)} className="static shrink-0" />}
                <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${a.tone}`}><a.icon className="w-4.5 h-4.5" /></span>
                <span className="flex-1 min-w-0 text-[14px] font-bold text-[#17365D]">{a.title}</span>
                {!!a.badge && <span className="min-w-6 h-6 px-1.5 rounded-full bg-rose-500 text-white text-xs font-black flex items-center justify-center tabular-nums">{a.badge}</span>}
                <ChevronRight className="w-4 h-4 text-slate-300" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-center text-[11px] text-[#5E7491]">{editing ? 'Sürükleyerek yerini değiştirin; eksi ile çıkarın (geri açmak: Ana sayfayı düzenle).' : 'Simgeye basılı tutun: sürükleyerek yerini değiştirin, alt menüye taşıyın ya da eksi ile çıkarın.'}</p>
    </section>
  );
};

/** Pencere: diğer pencerelerle aynı (lacivert bant, rounded-3xl; telefonda alttan) */
const Modal: React.FC<{ title: string; sub?: string; right?: React.ReactNode; onClose: () => void; children: React.ReactNode }> = ({ title, sub, right, onClose, children }) => (
  <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
    <div onClick={e => e.stopPropagation()} className="bg-[#F1F6FC] w-full sm:max-w-xl rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
      <div className="px-4 sm:px-6 py-4 pt-safe-4 sm:pt-4 bg-gradient-to-br from-[#173F73] to-[#204D84] text-white flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <h3 className="font-black text-lg tracking-tight">{title}</h3>
          {sub && <p className="text-xs text-sky-200/80">{sub}</p>}
        </div>
        {right}
        <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0" aria-label="Kapat"><X className="w-5 h-5" /></button>
      </div>
      <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-4">{children}</div>
    </div>
  </div>
);

const Switch: React.FC<{ on: boolean; onChange: () => void }> = ({ on, onChange }) => (
  <button onClick={onChange} role="switch" aria-checked={on} className={`shrink-0 w-12 h-7 rounded-full p-0.5 transition ${on ? 'bg-[#006DBB]' : 'bg-[#E2EAF3]'}`}>
    <span className={`block w-6 h-6 rounded-full bg-white shadow transition ${on ? 'translate-x-5' : ''}`} />
  </button>
);
const Group: React.FC<{ title: string; foot?: string; children: React.ReactNode }> = ({ title, foot, children }) => (
  <section>
    <h4 className="px-1 mb-1.5 text-[13px] font-black text-[#173F73]">{title}</h4>
    <ul className={`${card} px-2 py-1 divide-y divide-[#E2EAF3]`}>{children}</ul>
    {foot && <p className="px-1 mt-1.5 text-[12px] text-[#5E7491]">{foot}</p>}
  </section>
);

/** Ana sayfayı düzenle: hangi kartlar (widget) ve uygulamalar görünsün */
export const EditHomeModal: React.FC<{ widgets: WidgetDef[]; hiddenW: string[]; apps: LaunchApp[]; hiddenA: string[]; onW: (l: string[]) => void; onA: (l: string[]) => void; onClose: () => void }> = ({ widgets, hiddenW, apps, hiddenA, onW, onA, onClose }) => {
  const tog = (l: string[], id: string) => (l.includes(id) ? l.filter(x => x !== id) : [...l, id]);
  const { base } = useHomeLayout(apps.map(a => a.id));
  return (
    <Modal title="Ana Sayfayı Düzenle" sub="Üst bant, dönem kartı ve Hızlı İşlemler hep görünür." onClose={onClose}>
      <Group title="Kartlar" foot="Yalnız yetkin olan kartlar listelenir.">
        {widgets.map(w => (
          <li key={w.id} className="flex items-center gap-3 px-2 py-2.5">
            <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-[#F1F6FC] text-[#006DBB]"><w.icon className="w-4.5 h-4.5" /></span>
            <span className="flex-1 min-w-0"><span className="block text-[14px] font-bold text-[#17365D]">{w.title}</span><span className="block text-[12px] text-[#5E7491] truncate">{w.sub}</span></span>
            <Switch on={!hiddenW.includes(w.id)} onChange={() => onW(tog(hiddenW, w.id))} />
          </li>
        ))}
      </Group>
      <Group title="Uygulamalar" foot="Kapatılan bölüm menüde durur, yalnız ana sayfada görünmez. Alt menüdekiler burada listelenmez; sıralamak ya da alt menüye taşımak için simgeye basılı tutup sürükleyin.">
        {apps.filter(a => !base.dock.includes(a.id) && a.id !== base.side).map(a => (
          <li key={a.id} className="flex items-center gap-3 px-2 py-2.5">
            <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${a.tone}`}><a.icon className="w-4.5 h-4.5" /></span>
            <span className="flex-1 min-w-0 text-[14px] font-bold text-[#17365D]">{a.title}</span>
            <Switch on={!hiddenA.includes(a.id)} onChange={() => onA(tog(hiddenA, a.id))} />
          </li>
        ))}
      </Group>
    </Modal>
  );
};

export const notifAgo = (iso: string) => {
  const m = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 60) return `${m} dk`;
  if (m < 60 * 12) return `${Math.round(m / 60)} sa`;
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? d.toTimeString().slice(0, 5) : 'Dün';
};
const NotifRow: React.FC<{ n: HomeNotif; onClick: () => void; todo?: boolean }> = ({ n, onClick, todo }) => {
  const { img, text } = notifLook(n.title, n.kind);
  return (
    <li>
      <button onClick={onClick} className="w-full flex items-start gap-3 px-2 py-2.5 text-left rounded-xl hover:bg-[#F1F6FC]">
        <img src={img} alt="" width={36} height={36} decoding="async" draggable={false} className="w-9 h-9 mt-0.5 shrink-0" />
        <span className="flex-1 min-w-0">
          <span className={`block text-[14px] leading-snug text-[#17365D] break-words ${n.read ? 'font-semibold' : 'font-black'}`}>{text}</span>
          {n.body && <span className="block text-[12px] text-[#5E7491] truncate">{n.body}</span>}
          {n.from && <span className="block text-[11px] text-slate-500">{n.from}</span>}
        </span>
        <span className="shrink-0 flex flex-col items-end gap-1">
          <span className="flex items-center gap-1.5 text-[12px] text-[#5E7491] tabular-nums">{notifAgo(n.at)}{!n.read && <span aria-label="Okunmamış" className="w-2.5 h-2.5 rounded-full bg-[#009FE3]" />}</span>
          {todo && <span className="flex items-center text-[13px] font-bold text-[#006DBB]">Aç<ChevronRight className="w-4 h-4" /></span>}
        </span>
      </button>
    </li>
  );
};

/** Bildirim kutusu: gönderilen bildirimlerin uygulama içi kopyası (Tümü / Okunmamış). Üstte işi bitmemiş olanlar ("Senden bekleyen"), altta "Bilgi" */
export const NotificationsModal: React.FC<{ items: HomeNotif[]; ctx?: PendingCtx; /** Talepler ve siparişler indi mi */ ready?: boolean; onRead: (id?: string) => void; onClose: () => void; onOpen?: (n: HomeNotif) => void }> = ({ items, ctx, ready = true, onRead, onClose, onOpen }) => {
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const unread = items.filter(n => !n.read).length;
  const list = tab === 'all' ? items : items.filter(n => !n.read);
  const threads = useJobChat()?.threads;
  const { todo, info } = splitPending(list, ctx && { ...ctx, threads });
  const today = new Date().toDateString();
  const isToday = (n: HomeNotif) => new Date(n.at).toDateString() === today;
  const groups: [string, HomeNotif[]][] = [[`Senden bekleyen (${todo.length})`, todo], ['Bilgi', info.filter(isToday)], ['Bilgi · Önceki', info.filter(n => !isToday(n))]];
  return (
    <Modal title="Bildirimler" sub={unread ? `${unread} okunmamış` : 'Hepsi okundu'} onClose={onClose}
      right={unread ? <button onClick={() => onRead()} className="h-9 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-[13px] font-bold">Tümünü oku</button> : null}>
      <div className="flex gap-1.5" role="tablist">
        {([['all', 'Tümü'], ['unread', `Okunmamış${unread ? ` (${unread})` : ''}`]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`px-3.5 py-1.5 rounded-full text-[13px] font-semibold ${tab === k ? 'bg-[#006DBB] text-white shadow-[0_6px_14px_-6px_rgba(0,114,206,0.8)]' : 'bg-white text-[#17365D] border border-[#E2EAF3]'}`}>{l}</button>
        ))}
      </div>
      {!ready && !!list.length && <p role="status" className="px-1 text-[13px] text-[#5E7491]">Senden bekleyen işlere bakılıyor…</p>}
      {groups.filter(([, l]) => l.length).map(([g, l]) => (
        <section key={g}>
          <h4 className="px-1 mb-1.5 text-[13px] font-black text-[#173F73]">{g}</h4>
          <ul className={`${card} px-2 py-1 divide-y divide-[#E2EAF3]`}>{l.map(n => <NotifRow key={n.id} n={n} todo={l === todo} onClick={() => { if (!n.read) onRead(n.id); onOpen?.(n); }} />)}</ul>
        </section>
      ))}
      {!list.length && <p className="py-10 text-center text-sm text-[#5E7491]">{tab === 'unread' ? 'Okunmamış bildirim yok.' : 'Henüz bildirim yok.'}</p>}
    </Modal>
  );
};

/** Kart: son bildirimler (ana sayfa) */
export const NotifCard: React.FC<{ className?: string; items: HomeNotif[]; onAll: () => void }> = ({ className = '', items, onAll }) => {
  const unread = items.filter(n => !n.read).length;
  return (
    <section className={`${className} ${card} min-w-0 overflow-hidden`}>
      <header className="px-4 sm:px-5 pt-4 pb-2 flex items-center gap-2.5">
        <span className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 bg-[#F1F6FC] text-[#006DBB]"><Bell className="w-4.5 h-4.5" /></span>
        <h2 className="flex-1 min-w-0 truncate text-[15px] font-black text-[#173F73]">Son bildirimler</h2>
        {unread > 0 && <span className="min-w-6 h-6 px-1.5 rounded-full bg-[#006DBB] text-white text-xs font-black flex items-center justify-center tabular-nums">{unread}</span>}
        <button onClick={onAll} className="flex items-center gap-1 text-[13px] font-bold text-[#006DBB]">Tümü <ArrowRight className="w-4 h-4" /></button>
      </header>
      <ul className="px-2 sm:px-3 pb-2">{items.slice(0, 3).map(n => <NotifRow key={n.id} n={n} onClick={onAll} />)}</ul>
    </section>
  );
};

/** Sayfanın en altında "Ana sayfayı düzenle" düğmesi */
export const EditHomeButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <div className="flex justify-center">
    <button onClick={onClick} className="flex items-center gap-2 h-11 px-5 rounded-2xl bg-white border border-[#E2EAF3] text-[14px] font-bold text-[#173F73] shadow-[0_12px_28px_-22px_rgba(15,60,120,0.7)]"><Settings2 className="w-4.5 h-4.5 text-[#006DBB]" />Ana sayfayı düzenle</button>
  </div>
);
