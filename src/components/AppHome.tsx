// TASLAK (yayında değil): telefon için "uygulama ızgarası" ana sayfa, widget'lar, Düzenle penceresi ve bildirim kutusu.
// Yalnız /preview3/launcher.html deneme sayfasında kullanılır.
import React, { useMemo, useState } from 'react';
import {
  FileText, Inbox, Truck, Users, Wallet, ReceiptText, Receipt, PackageX, Package, BarChart3, StickyNote, ShieldCheck,
  LayoutGrid, List, X, Bell, Home, ListChecks, User, Search, Clock, Target, TrendingUp, DollarSign, ChevronRight, GripVertical,
  CheckCircle2, AlertTriangle, Plus,
} from 'lucide-react';

export type LApp = { id: string; title: string; icon: React.ElementType; grad: string; badge?: number };
export const LAUNCH_APPS: LApp[] = [
  { id: 'quotes', title: 'Teklifler', icon: FileText, grad: 'from-[#2F8FE0] to-[#006DBB]' },
  { id: 'requests', title: 'Talepler', icon: Inbox, grad: 'from-[#FF9A4D] to-[#F26A1B]' },
  { id: 'customers', title: 'Müşteriler', icon: Users, grad: 'from-[#A879F2] to-[#7C4DDB]' },
  { id: 'collections', title: 'Tahsilat', icon: Wallet, grad: 'from-[#3DD08A] to-[#16A864]' },
  { id: 'purchases', title: 'Satın Alma', icon: Truck, grad: 'from-[#4F6BED] to-[#3446C9]' },
  { id: 'materials', title: 'Malzemeler', icon: Package, grad: 'from-[#9B8CF0] to-[#6C5CD6]' },
  { id: 'expenses', title: 'Harcama', icon: Receipt, grad: 'from-[#2CC5B0] to-[#0E9C88]' },
  { id: 'notes', title: 'Notlar', icon: StickyNote, grad: 'from-[#FFC93D] to-[#F5A400]' },
  { id: 'reports', title: 'Rapor', icon: BarChart3, grad: 'from-[#34B6F0] to-[#0A8FD0]' },
  { id: 'receipts', title: 'Makbuzlar', icon: ReceiptText, grad: 'from-[#5CCB9E] to-[#2E9E73]' },
  { id: 'returns', title: 'İade', icon: PackageX, grad: 'from-[#F47C7C] to-[#D94B4B]' },
  { id: 'admin', title: 'Yönetim', icon: ShieldCheck, grad: 'from-[#9AA3B2] to-[#6B7383]' },
];

export type LWidget = { id: string; title: string; sub: string; icon: React.ElementType; grad: string };
export const LAUNCH_WIDGETS: LWidget[] = [
  { id: 'work', title: 'İşlerim', sub: 'Sana atanan talepler, görevler, sipariş bekleyenler', icon: ListChecks, grad: 'from-[#FF9A4D] to-[#F26A1B]' },
  { id: 'follow', title: 'Bugün aranacaklar', sub: 'Takip günü gelen ve süresi dolan teklifler', icon: Clock, grad: 'from-[#FFB547] to-[#F28C00]' },
  { id: 'month', title: 'Bu ay', sub: 'Satış, tahsilat, harcama ve geçen aya göre', icon: TrendingUp, grad: 'from-[#2F8FE0] to-[#006DBB]' },
  { id: 'target', title: 'Aylık hedef', sub: 'Hedefin yüzdesi ve ay sonu tahmini', icon: Target, grad: 'from-[#2CC5B0] to-[#0E9C88]' },
  { id: 'po', title: 'Satın alma terminleri', sub: 'Geciken ve bugün gelecek siparişler', icon: Truck, grad: 'from-[#4F6BED] to-[#3446C9]' },
  { id: 'balance', title: 'En çok alacak', sub: 'Mikro bakiyesi en yüksek 3 firma', icon: Wallet, grad: 'from-[#3DD08A] to-[#16A864]' },
  { id: 'fx', title: 'Döviz kurları', sub: 'USD, EUR (teklif kuru)', icon: DollarSign, grad: 'from-[#3DD08A] to-[#16A864]' },
  { id: 'notif', title: 'Son bildirimler', sub: 'Son 3 bildirim', icon: Bell, grad: 'from-[#F47C7C] to-[#D94B4B]' },
];

export type LNotif = { id: string; title: string; body: string; from?: string; at: string; read: boolean; kind: 'quote' | 'request' | 'task' | 'po' | 'money' };
const N_STYLE: Record<LNotif['kind'], [React.ElementType, string]> = {
  quote: [FileText, 'from-[#2F8FE0] to-[#006DBB]'],
  request: [Inbox, 'from-[#FF9A4D] to-[#F26A1B]'],
  task: [ListChecks, 'from-[#FFC93D] to-[#F5A400]'],
  po: [Truck, 'from-[#4F6BED] to-[#3446C9]'],
  money: [Wallet, 'from-[#3DD08A] to-[#16A864]'],
};

const AppIcon: React.FC<{ a: { icon: React.ElementType; grad: string }; size?: string; badge?: number }> = ({ a, size = 'w-[62px] h-[62px] rounded-[18px]', badge }) => (
  <span className={`relative ${size} bg-gradient-to-b ${a.grad} text-white flex items-center justify-center shadow-[0_6px_14px_-6px_rgba(15,40,80,0.45)]`}>
    <a.icon className="w-[44%] h-[44%]" strokeWidth={2.2} />
    {!!badge && <span className="absolute -top-1.5 -right-1.5 min-w-[22px] h-[22px] px-1 rounded-full bg-[#FF3B30] text-white text-[12px] font-bold flex items-center justify-center ring-2 ring-[#F2F4F8]">{badge}</span>}
  </span>
);

const Sheet: React.FC<{ title: string; left?: React.ReactNode; onClose: () => void; children: React.ReactNode }> = ({ title, left, onClose, children }) => (
  <div className="fixed inset-0 z-50 bg-black/30 flex items-end" onClick={onClose}>
    <div className="w-full h-[94vh] bg-[#F2F4F8] rounded-t-[22px] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
      <div className="pt-2 flex justify-center"><span className="w-9 h-1.5 rounded-full bg-slate-300" /></div>
      <div className="relative flex items-center justify-center h-12 px-4">
        <div className="absolute left-4">{left}</div>
        <h3 className="text-[17px] font-semibold text-slate-900">{title}</h3>
        <button onClick={onClose} className="absolute right-4 w-8 h-8 rounded-full bg-slate-200/80 text-slate-500 flex items-center justify-center" aria-label="Kapat"><X className="w-4 h-4" strokeWidth={2.6} /></button>
      </div>
      <div className="flex-1 overflow-y-auto px-4 pb-10">{children}</div>
    </div>
  </div>
);

const Toggle: React.FC<{ on: boolean; onChange: () => void }> = ({ on, onChange }) => (
  <button onClick={onChange} role="switch" aria-checked={on} className={`shrink-0 w-[51px] h-[31px] rounded-full p-[2px] transition ${on ? 'bg-[#34C759]' : 'bg-slate-200'}`}>
    <span className={`block w-[27px] h-[27px] rounded-full bg-white shadow transition ${on ? 'translate-x-[20px]' : ''}`} />
  </button>
);

const Group: React.FC<{ label?: string; foot?: string; children: React.ReactNode }> = ({ label, foot, children }) => (
  <div className="mt-5">
    {label && <div className="px-4 mb-1.5 text-[13px] text-slate-500 uppercase tracking-wide">{label}</div>}
    <div className="bg-white rounded-xl overflow-hidden divide-y divide-slate-100">{children}</div>
    {foot && <div className="px-4 mt-1.5 text-[13px] text-slate-500">{foot}</div>}
  </div>
);

export const EditHomeSheet: React.FC<{ widgets: string[]; apps: string[]; onWidgets: (l: string[]) => void; onApps: (l: string[]) => void; onClose: () => void }> = ({ widgets, apps, onWidgets, onApps, onClose }) => {
  const tog = (l: string[], id: string) => (l.includes(id) ? l.filter(x => x !== id) : [...l, id]);
  return (
    <Sheet title="Ana Ekranı Düzenle" onClose={onClose}>
      <Group label="Widget'lar" foot="Yalnız yetkin olan widget'lar listelenir. Sırayı tutup sürükleyerek değiştir.">
        {LAUNCH_WIDGETS.map(w => (
          <div key={w.id} className="flex items-center gap-3 pl-3 pr-3 py-2.5">
            <GripVertical className="w-4 h-4 text-slate-300 -mr-1" />
            <AppIcon a={w} size="w-[34px] h-[34px] rounded-[9px]" />
            <div className="flex-1 min-w-0">
              <div className="text-[16px] text-slate-900">{w.title}</div>
              <div className="text-[13px] text-slate-500 truncate">{w.sub}</div>
            </div>
            <Toggle on={widgets.includes(w.id)} onChange={() => onWidgets(tog(widgets, w.id))} />
          </div>
        ))}
      </Group>
      <Group label="Uygulamalar" foot="Kapalı olanlar menüde durur, yalnız ana ekranda görünmez.">
        {LAUNCH_APPS.map(a => (
          <div key={a.id} className="flex items-center gap-3 px-3 py-2.5">
            <AppIcon a={a} size="w-[34px] h-[34px] rounded-[9px]" />
            <div className="flex-1 text-[16px] text-slate-900">{a.title}</div>
            <Toggle on={apps.includes(a.id)} onChange={() => onApps(tog(apps, a.id))} />
          </div>
        ))}
      </Group>
    </Sheet>
  );
};

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 60) return `${m} dk`;
  if (m < 60 * 12) return `${Math.round(m / 60)} sa`;
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? d.toTimeString().slice(0, 5) : 'Dün';
};

export const NotificationsSheet: React.FC<{ items: LNotif[]; onRead: (id?: string) => void; onClose: () => void }> = ({ items, onRead, onClose }) => {
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const list = tab === 'all' ? items : items.filter(n => !n.read);
  const today = new Date().toDateString();
  const groups: [string, LNotif[]][] = [['Bugün', list.filter(n => new Date(n.at).toDateString() === today)], ['Dün', list.filter(n => new Date(n.at).toDateString() !== today)]];
  return (
    <Sheet title="Bildirimler" onClose={onClose} left={<button onClick={() => onRead()} className="text-[15px] text-[#006DBB]">Tümünü oku</button>}>
      <div className="mt-1 bg-slate-200/70 rounded-[9px] p-[2px] flex text-[13px] font-semibold">
        {(['all', 'unread'] as const).map(k => (
          <button key={k} onClick={() => setTab(k)} className={`flex-1 py-1.5 rounded-[7px] ${tab === k ? 'bg-white shadow-sm text-slate-900' : 'text-slate-600'}`}>
            {k === 'all' ? 'Tümü' : `Okunmamış (${items.filter(n => !n.read).length})`}
          </button>
        ))}
      </div>
      {groups.filter(([, l]) => l.length).map(([g, l]) => (
        <Group key={g} label={g}>
          {l.map(n => {
            const [Icon, grad] = N_STYLE[n.kind];
            return (
              <button key={n.id} onClick={() => onRead(n.id)} className="w-full text-left flex gap-3 pl-2 pr-3 py-3">
                <span className={`mt-3 w-2 h-2 rounded-full shrink-0 ${n.read ? '' : 'bg-[#006DBB]'}`} />
                <AppIcon a={{ icon: Icon, grad }} size="w-[38px] h-[38px] rounded-[10px]" />
                <div className="flex-1 min-w-0">
                  <div className="flex gap-2">
                    <div className={`flex-1 text-[15px] leading-snug text-slate-900 line-clamp-2 ${n.read ? '' : 'font-semibold'}`}>{n.title}</div>
                    <div className="text-[13px] text-slate-400 shrink-0">{ago(n.at)}</div>
                  </div>
                  <div className="text-[14px] text-slate-600 line-clamp-1">{n.body}</div>
                  {n.from && <div className="text-[13px] text-slate-400">{n.from}</div>}
                </div>
              </button>
            );
          })}
        </Group>
      ))}
    </Sheet>
  );
};

/* ------------------------------ widget'lar ------------------------------ */
const WCard: React.FC<{ w: LWidget; right?: React.ReactNode; children: React.ReactNode }> = ({ w, right, children }) => (
  <div className="bg-white rounded-[20px] p-4 shadow-[0_1px_2px_rgba(15,40,80,0.06)]">
    <div className="flex items-center gap-2 mb-2.5">
      <AppIcon a={w} size="w-[24px] h-[24px] rounded-[7px]" />
      <div className="flex-1 text-[15px] font-semibold text-slate-900">{w.title}</div>
      {right ?? <ChevronRight className="w-4 h-4 text-slate-300" />}
    </div>
    {children}
  </div>
);
const Row: React.FC<{ title: string; sub?: string; tag?: string; tone?: 'red' | 'blue' | 'gray' }> = ({ title, sub, tag, tone = 'gray' }) => (
  <div className="flex items-center gap-2 py-2 border-t border-slate-100 first:border-0 first:pt-0">
    <div className="flex-1 min-w-0">
      <div className="text-[14px] text-slate-900 break-words leading-snug">{title}</div>
      {sub && <div className="text-[12px] text-slate-500">{sub}</div>}
    </div>
    {tag && <span className={`shrink-0 text-[12px] font-semibold px-2 py-0.5 rounded-full ${tone === 'red' ? 'bg-rose-50 text-rose-600' : tone === 'blue' ? 'bg-[#EAF5FC] text-[#006DBB]' : 'bg-slate-100 text-slate-600'}`}>{tag}</span>}
  </div>
);
const tl = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 0 }) + ' ₺';

export type LData = {
  work: { title: string; sub: string; tag: string; tone?: 'red' | 'blue' | 'gray' }[];
  follow: { title: string; sub: string; tag: string; tone?: 'red' | 'blue' | 'gray' }[];
  month: { sale: number; salePrev: number; coll: number; exp: number; quotes: number };
  target: { goal: number; done: number; forecast: number };
  po: { title: string; sub: string; tag: string; tone?: 'red' | 'blue' | 'gray' }[];
  balance: { name: string; amount: number }[];
  fx: { usd: number; eur: number };
};

const Widget: React.FC<{ id: string; d: LData; notifs: LNotif[] }> = ({ id, d, notifs }) => {
  const w = LAUNCH_WIDGETS.find(x => x.id === id)!;
  if (id === 'work') return <WCard w={w} right={<span className="text-[13px] font-semibold text-rose-600">{d.work.length} açık</span>}>{d.work.slice(0, 4).map((r, i) => <Row key={i} {...r} />)}</WCard>;
  if (id === 'follow') return <WCard w={w}>{d.follow.slice(0, 3).map((r, i) => <Row key={i} {...r} />)}</WCard>;
  if (id === 'po') return <WCard w={w}>{d.po.slice(0, 3).map((r, i) => <Row key={i} {...r} />)}</WCard>;
  if (id === 'month') {
    const ch = Math.round((d.month.sale / Math.max(1, d.month.salePrev) - 1) * 100);
    return (
      <WCard w={w}>
        <div className="text-[12px] text-slate-500">Onaylanan satış</div>
        <div className="flex items-baseline gap-2"><span className="text-[26px] font-bold text-slate-900 tabular-nums">{tl(d.month.sale)}</span><span className={`text-[13px] font-semibold ${ch >= 0 ? 'text-[#16A864]' : 'text-rose-600'}`}>{ch >= 0 ? '↑' : '↓'} %{Math.abs(ch)}</span></div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          {[['Teklif', String(d.month.quotes)], ['Tahsilat', tl(d.month.coll)], ['Harcama', tl(d.month.exp)]].map(([k, v]) => (
            <div key={k} className="bg-[#F2F4F8] rounded-xl py-2"><div className="text-[11px] text-slate-500">{k}</div><div className="text-[13px] font-semibold text-slate-900 tabular-nums">{v}</div></div>
          ))}
        </div>
      </WCard>
    );
  }
  if (id === 'target') {
    const p = Math.min(100, Math.round((d.target.done / d.target.goal) * 100));
    return (
      <WCard w={w} right={<span className="text-[15px] font-bold text-[#0E9C88]">%{p}</span>}>
        <div className="h-2.5 rounded-full bg-[#E6F7F4] overflow-hidden"><div className="h-full rounded-full bg-gradient-to-r from-[#2CC5B0] to-[#0E9C88]" style={{ width: `${p}%` }} /></div>
        <div className="mt-2 flex justify-between text-[12px] text-slate-500"><span>{tl(d.target.done)} / {tl(d.target.goal)}</span><span>Tahmin {tl(d.target.forecast)}</span></div>
      </WCard>
    );
  }
  if (id === 'balance') return <WCard w={w}>{d.balance.map((b, i) => <Row key={i} title={b.name} tag={tl(b.amount)} tone="blue" />)}</WCard>;
  if (id === 'fx') return (
    <WCard w={w} right={<span className="text-[12px] text-slate-400">bugün</span>}>
      <div className="grid grid-cols-2 gap-2">{[['USD', d.fx.usd], ['EUR', d.fx.eur]].map(([k, v]) => <div key={k as string} className="bg-[#F2F4F8] rounded-xl p-2.5"><div className="text-[12px] text-slate-500">{k}/TRY</div><div className="text-[18px] font-bold text-slate-900 tabular-nums">{(v as number).toFixed(4).replace('.', ',')}</div></div>)}</div>
    </WCard>
  );
  if (id === 'notif') return <WCard w={w}>{notifs.slice(0, 3).map(n => <Row key={n.id} title={n.title} sub={n.from} tag={ago(n.at)} />)}</WCard>;
  return null;
};

/* ------------------------------ ana ekran ------------------------------ */
export const AppHome: React.FC<{
  userName: string; version: string; badges: Record<string, number>; data: LData; notifs: LNotif[];
  initWidgets?: string[]; initApps?: string[]; initView?: 'grid' | 'list'; sheet?: 'edit' | 'notif' | null; tab?: 'home' | 'work';
}> = ({ userName, version, badges, data, notifs: initNotifs, initWidgets = ['work', 'follow', 'month'], initApps = LAUNCH_APPS.map(a => a.id).filter(id => id !== 'returns' && id !== 'receipts'), initView = 'grid', sheet: initSheet = null, tab = 'home' }) => {
  const [view, setView] = useState(initView);
  const [widgets, setWidgets] = useState(initWidgets);
  const [apps, setApps] = useState(initApps);
  const [sheet, setSheet] = useState(initSheet);
  const [notifs, setNotifs] = useState(initNotifs);
  const unread = notifs.filter(n => !n.read).length;
  const late = data.work.filter(w => w.tone === 'red').length;
  const now = new Date();
  const hr = now.getHours();
  const hello = hr < 12 ? 'Günaydın' : hr < 18 ? 'İyi günler' : 'İyi akşamlar';
  const dateStr = `${now.toLocaleDateString('tr-TR', { weekday: 'long' })}, ${now.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })}`.toLocaleUpperCase('tr-TR');
  const shown = useMemo(() => LAUNCH_APPS.filter(a => apps.includes(a.id)), [apps]);
  const ini = userName.split(' ').map(s => s[0]).join('').slice(0, 2).toLocaleUpperCase('tr-TR');

  return (
    <div className="min-h-screen bg-[#F2F4F8] pb-32 font-[system-ui,-apple-system,'SF_Pro_Text',sans-serif]">
      <div className="px-5 pt-[calc(env(safe-area-inset-top,0px)+18px)]">
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-semibold text-slate-500 tracking-wide">{dateStr}</div>
            <h1 className="text-[28px] leading-tight font-bold text-slate-900">{hello}, {userName.split(' ')[0]}</h1>
          </div>
          <span className="mt-3 w-11 h-11 rounded-full bg-gradient-to-b from-[#2F8FE0] to-[#006DBB] text-white font-semibold flex items-center justify-center">{ini}</span>
        </div>
        <p className="mt-1.5 text-[15px] text-slate-600 leading-snug">
          <b className="text-slate-900 font-semibold">{data.work.length} açık işin</b> var{late ? <>, <button onClick={() => setSheet(null)} className="text-rose-600 font-semibold">{late} tanesi gecikti</button></> : ''}.{' '}
          {unread ? <button onClick={() => setSheet('notif')} className="text-slate-900 font-semibold">{unread} okunmamış bildirim.</button> : 'Yeni bildirim yok.'}
        </p>
      </div>

      {tab === 'home' && <>
        <div className="px-5 mt-6 flex items-center">
          <h2 className="flex-1 text-[20px] font-bold text-slate-900">Uygulamalar</h2>
          <div className="bg-slate-200/70 rounded-[9px] p-[2px] flex">
            {([['grid', LayoutGrid], ['list', List]] as const).map(([k, I]) => (
              <button key={k} onClick={() => setView(k)} className={`w-10 h-8 rounded-[7px] flex items-center justify-center ${view === k ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}><I className="w-4 h-4" /></button>
            ))}
          </div>
        </div>
        {view === 'grid' ? (
          <div className="px-4 mt-4 grid grid-cols-4 gap-y-5">
            {shown.map(a => (
              <button key={a.id} className="flex flex-col items-center gap-1.5 active:opacity-60">
                <AppIcon a={a} badge={badges[a.id]} />
                <span className="text-[12px] text-slate-700 text-center leading-tight">{a.title}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="px-4 mt-3"><div className="bg-white rounded-xl overflow-hidden divide-y divide-slate-100">
            {shown.map(a => (
              <button key={a.id} className="w-full flex items-center gap-3 px-3 py-2.5">
                <AppIcon a={a} size="w-[34px] h-[34px] rounded-[9px]" />
                <span className="flex-1 text-left text-[16px] text-slate-900">{a.title}</span>
                {!!badges[a.id] && <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#FF3B30] text-white text-[12px] font-bold flex items-center justify-center">{badges[a.id]}</span>}
                <ChevronRight className="w-4 h-4 text-slate-300" />
              </button>
            ))}
          </div></div>
        )}

        {widgets.length > 0 && <div className="px-4 mt-7 space-y-3">{widgets.map(id => <Widget key={id} id={id} d={data} notifs={notifs} />)}</div>}

        <div className="mt-6 flex justify-center">
          <button onClick={() => setSheet('edit')} className="px-6 py-2.5 rounded-full bg-slate-200/80 text-[15px] font-semibold text-slate-800">Düzenle</button>
        </div>
        <div className="mt-4 text-center text-[12px] text-slate-400">Enyap Isı · v{version}</div>
      </>}

      {tab === 'work' && (
        <div className="px-4 mt-5 space-y-3">
          <div className="bg-slate-200/70 rounded-[9px] p-[2px] flex text-[13px] font-semibold">
            {['Bana atanan', 'Benim verdiklerim', 'Biten'].map((k, i) => <span key={k} className={`flex-1 text-center py-1.5 rounded-[7px] ${i === 0 ? 'bg-white shadow-sm text-slate-900' : 'text-slate-600'}`}>{k}</span>)}
          </div>
          {[['Gecikti', data.work.filter(w => w.tone === 'red'), AlertTriangle, 'text-rose-600'], ['Bugün', data.work.filter(w => w.tone !== 'red'), Clock, 'text-[#006DBB]'], ['Bitti', [{ title: 'Burdur Termo · fiyat listesi gönderildi', sub: 'Talep · dün', tag: '✓' }], CheckCircle2, 'text-[#16A864]']].map(([g, l, I, c]: any) => (
            <div key={g}>
              <div className={`px-1 mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold uppercase ${c}`}><I className="w-4 h-4" />{g} · {l.length}</div>
              <div className="bg-white rounded-xl px-3 py-1">{l.map((r: any, i: number) => (
                <div key={i} className="flex items-center gap-3 py-2.5 border-t border-slate-100 first:border-0">
                  <span className={`w-[22px] h-[22px] rounded-full border-2 shrink-0 ${g === 'Bitti' ? 'bg-[#34C759] border-[#34C759]' : 'border-slate-300'}`} />
                  <div className="flex-1 min-w-0"><div className={`text-[15px] leading-snug break-words ${g === 'Bitti' ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{r.title}</div><div className="text-[12px] text-slate-500">{r.sub}</div></div>
                  {g !== 'Bitti' && <span className={`text-[12px] font-semibold px-2 py-0.5 rounded-full ${r.tone === 'red' ? 'bg-rose-50 text-rose-600' : 'bg-[#EAF5FC] text-[#006DBB]'}`}>{r.tag}</span>}
                </div>
              ))}</div>
            </div>
          ))}
          <button className="w-full py-3 rounded-xl bg-white text-[#006DBB] font-semibold flex items-center justify-center gap-1.5"><Plus className="w-4 h-4" />Görev yaz (Kime: …)</button>
        </div>
      )}

      {/* Alt menü: yüzen hap + ayrı arama düğmesi */}
      <div className="fixed bottom-0 inset-x-0 z-40 px-3 pb-[calc(env(safe-area-inset-bottom,0px)+10px)] flex items-center gap-2.5">
        <nav className="flex-1 h-[64px] rounded-full bg-white/85 backdrop-blur-xl shadow-[0_8px_30px_-10px_rgba(15,40,80,0.35)] border border-white flex items-center px-1.5">
          {([['home', 'Ana Sayfa', Home, 0], ['work', 'İşlerim', ListChecks, data.work.length], ['notif', 'Bildirimler', Bell, unread], ['me', 'Hesap', User, 0]] as const).map(([k, label, I, n]) => {
            const on = (k === 'home' && tab === 'home' && sheet !== 'notif') || (k === 'work' && tab === 'work') || (k === 'notif' && sheet === 'notif');
            return (
              <button key={k} onClick={() => k === 'notif' && setSheet('notif')} className={`flex-1 h-[54px] rounded-full flex flex-col items-center justify-center gap-0.5 ${on ? 'bg-[#EAF5FC] text-[#006DBB]' : 'text-slate-600'}`}>
                <span className="relative"><I className="w-[22px] h-[22px]" />{!!n && <span className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF3B30] text-white text-[11px] font-bold flex items-center justify-center">{n}</span>}</span>
                <span className="text-[11px] font-semibold">{label}</span>
              </button>
            );
          })}
        </nav>
        <button className="w-[64px] h-[64px] rounded-full bg-white/85 backdrop-blur-xl shadow-[0_8px_30px_-10px_rgba(15,40,80,0.35)] border border-white flex items-center justify-center text-slate-800" aria-label="Ara"><Search className="w-6 h-6" /></button>
      </div>

      {sheet === 'edit' && <EditHomeSheet widgets={widgets} apps={apps} onWidgets={setWidgets} onApps={setApps} onClose={() => setSheet(null)} />}
      {sheet === 'notif' && <NotificationsSheet items={notifs} onClose={() => setSheet(null)} onRead={id => setNotifs(l => l.map(n => (!id || n.id === id ? { ...n, read: true } : n)))} />}
    </div>
  );
};
