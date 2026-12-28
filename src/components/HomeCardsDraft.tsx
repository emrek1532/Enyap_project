// Ana sayfa kartları (v1.47.0): ana sayfaya eklenebilecek yeni kartlar. Hepsi cihazdaki veriden hesaplanır (ek sorgu yok).
// Deneme: /preview3/app.html?p=home&cards=1
import React, { useMemo } from 'react';
import { ArrowRight, ListChecks, PackageCheck, CalendarClock, Sun, DollarSign, UserX, AlarmClock } from 'lucide-react';
import type { Collection, Customer, Quote, QuickNote } from '../types';
import { isOrderWaiting, quoteNo } from '../lib/quoteRules';
import { quoteTry, type Rates } from '../lib/rates';
import { dayOf } from '../lib/dates';
import { trNum } from '../lib/num';

export const card = 'bg-white rounded-3xl border border-[#E2EAF3] shadow-[0_12px_30px_-24px_rgba(18,52,91,0.45)] min-w-0 overflow-hidden';
const lira = (v: number) => `₺ ${trNum(Math.round(v))}`;
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const daysBetween = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000);
const trDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

export const Head: React.FC<{ icon: React.ElementType; title: string; n?: number; tone?: 'blue' | 'teal' | 'red'; onAll?: () => void }> = ({ icon: Icon, title, n, tone = 'blue', onAll }) => (
  <header className="px-4 sm:px-5 pt-4 pb-2 flex items-center gap-2.5">
    <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${tone === 'teal' ? 'bg-[#E6F7F4] text-[#00B49A]' : 'bg-[#F1F6FC] text-[#006DBB]'}`}><Icon className="w-4.5 h-4.5" /></span>
    <h2 className="flex-1 min-w-0 truncate text-[15px] font-black text-[#173F73]">{title}</h2>
    {!!n && <span className={`min-w-6 h-6 px-1.5 rounded-full text-white text-xs font-black flex items-center justify-center tabular-nums ${tone === 'red' ? 'bg-rose-500' : tone === 'teal' ? 'bg-[#00B49A]' : 'bg-[#006DBB]'}`}>{n}</span>}
    {onAll && <button onClick={onAll} className="flex items-center gap-1 text-[13px] font-bold text-[#006DBB]">Tümü <ArrowRight className="w-4 h-4" /></button>}
  </header>
);
export const Row: React.FC<{ title: string; sub?: string; right?: React.ReactNode; chip?: [string, 'red' | 'blue' | 'teal' | 'gray']; onClick?: () => void }> = ({ title, sub, right, chip, onClick }) => (
  <li>
    <button onClick={onClick} className="w-full flex items-center gap-3 px-2 py-2 text-left rounded-xl hover:bg-[#F1F6FC]">
      {chip && <span className={`shrink-0 w-[78px] text-center text-[11px] font-black px-1 py-1 rounded-md whitespace-nowrap ${chip[1] === 'red' ? 'bg-[#FDECEC] text-[#B42318]' : chip[1] === 'teal' ? 'bg-[#E6F7F4] text-[#008F79]' : chip[1] === 'blue' ? 'bg-[#F1F6FC] text-[#006DBB]' : 'bg-slate-100 text-slate-600'}`}>{chip[0]}</span>}
      <span className="flex-1 min-w-0">
        <span className="block text-[13px] font-semibold text-[#17365D] break-words leading-snug">{title}</span>
        {sub && <span className="block text-[11px] text-[#5E7491] break-words">{sub}</span>}
      </span>
      {right && <span className="shrink-0 text-[13px] font-black text-[#17365D] tabular-nums">{right}</span>}
    </button>
  </li>
);
export const Empty: React.FC<{ text: string }> = ({ text }) => <p className="px-5 pb-4 pt-1 text-[13px] text-[#5E7491]">{text}</p>;

/** 1. Görevlerim: bana atanan, bitmemiş notlar (hatırlatma saatiyle) */
export const MyTasksCard: React.FC<{ notes: QuickNote[]; meId: string; onOpen: () => void }> = ({ notes, meId, onOpen }) => {
  const list = notes.filter(n => !n.done && n.assignedTo === meId).sort((a, b) => (a.remindAt || 'z').localeCompare(b.remindAt || 'z'));
  const today = ymd(new Date());
  return (
    <section className={card}>
      <Head icon={ListChecks} title="Görevlerim" n={list.length} onAll={onOpen} />
      {list.length ? <ul className="px-2 sm:px-3 pb-2">{list.slice(0, 4).map(n => {
        const d = n.remindAt ? n.remindAt.slice(0, 10) : '';
        return <Row key={n.id} onClick={onOpen} title={n.content} sub={n.updatedBy ? `Yazan: ${n.updatedBy}` : undefined}
          chip={!d ? ['Tarihsiz', 'gray'] : d < today ? ['Gecikti', 'red'] : d === today ? [`Bugün ${n.remindAt!.slice(11, 16)}`, 'blue'] : [trDate(d), 'gray']} />;
      })}</ul> : <Empty text="Sana atanmış açık görev yok." />}
    </section>
  );
};

/** 2. Sipariş bekleyenler: onaylanmış, henüz "Siparişe aldım" denmemiş teklifler, en eskisi üstte */
export const OrderWaitingCard: React.FC<{ quotes: Quote[]; rates: Rates; onOpen: (q: Quote) => void }> = ({ quotes, rates, onOpen }) => {
  const today = ymd(new Date());
  const list = quotes.filter(isOrderWaiting).sort((a, b) => (a.approvedAt || '').localeCompare(b.approvedAt || ''));
  return (
    <section className={card}>
      <Head icon={PackageCheck} title="Sipariş bekleyenler" n={list.length} tone="red" />
      {list.length ? <ul className="px-2 sm:px-3 pb-2">{list.slice(0, 4).map(q => {
        const g = daysBetween(dayOf(q.approvedAt), today);
        return <Row key={q.id} onClick={() => onOpen(q)} title={q.customerName} sub={`${quoteNo(q)} · onay ${trDate(dayOf(q.approvedAt))}`} right={lira(quoteTry(q, rates))} chip={[g <= 0 ? 'Bugün' : `${g} gün`, g >= 2 ? 'red' : 'blue']} />;
      })}</ul> : <Empty text="Sipariş bekleyen onaylı teklif yok." />}
    </section>
  );
};

/** 3. Çek / senet vadeleri: vadesi geçen, bu hafta ve 30 gün içinde gelenler */
export const DueChecksCard: React.FC<{ collections: Collection[]; onOpen: () => void }> = ({ collections, onOpen }) => {
  const today = ymd(new Date()), week = addDays(7), month = addDays(30), back = addDays(-15);
  const list = collections.filter(c => /çek|senet/i.test(c.method || '') && c.dueDate && c.dueDate >= back && c.dueDate <= month)
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
  const sum = (f: (d: string) => boolean) => list.filter(c => f(c.dueDate!)).reduce((a, c) => a + (c.amount || 0), 0);
  const tiles: [string, number, string][] = [['Bu hafta', sum(d => d >= today && d <= week), 'bg-[#F1F6FC] text-[#006DBB]'], ['30 gün', sum(d => d >= today), 'bg-[#E6F7F4] text-[#008F79]']];
  return (
    <section className={card}>
      <Head icon={CalendarClock} title="Çek / senet vadeleri" tone="teal" onAll={onOpen} />
      <div className="grid grid-cols-2 gap-2 px-4 sm:px-5 pb-2">
        {tiles.map(([l, v, c]) => <div key={l} className={`rounded-2xl px-3 py-2 ${c}`}><span className="block text-[11px] font-bold">{l}</span><span className="block text-[16px] font-black tabular-nums">{lira(v)}</span></div>)}
      </div>
      <ul className="px-2 sm:px-3 pb-2">{list.filter(c => c.dueDate! >= today).slice(0, 4).map(c => {
        const g = daysBetween(today, c.dueDate!);
        return <Row key={c.id} onClick={onOpen} title={c.drawer || c.customerName || 'Çek'} sub={`${c.method}${c.bankName ? ` · ${c.bankName}` : ''}${c.checkNo ? ` · ${c.checkNo}` : ''}`} right={lira(c.amount || 0)} chip={[g === 0 ? 'Bugün' : `${trDate(c.dueDate!)}`, g <= 3 ? 'red' : 'gray']} />;
      })}</ul>
    </section>
  );
};

/** 4. Bugün: bugün verilen / onaylanan teklif, tahsilat (cihazdaki veriden) */
export const TodayCard: React.FC<{ quotes: Quote[]; collections: Collection[]; rates: Rates }> = ({ quotes, collections, rates }) => {
  const today = ymd(new Date());
  const given = quotes.filter(q => q.status !== 'iptal' && dayOf(q.createdAt) === today);
  const won = quotes.filter(q => q.status === 'onaylandi' && dayOf(q.approvedAt || q.updatedAt) === today);
  const col = collections.filter(c => c.date === today);
  const cells: [string, string, string][] = [
    ['Verilen teklif', `${given.length}`, lira(given.reduce((a, q) => a + quoteTry(q, rates), 0))],
    ['Onaylanan', `${won.length}`, lira(won.reduce((a, q) => a + quoteTry(q, rates), 0))],
    ['Tahsilat', `${col.length}`, lira(col.reduce((a, c) => a + (c.amount || 0) * (c.currency === 'USD' ? rates.USD : c.currency === 'EUR' ? rates.EUR : 1), 0))],
  ];
  return (
    <section className={card}>
      <Head icon={Sun} title="Bugün" />
      <div className="grid grid-cols-3 gap-2 px-4 sm:px-5 pb-4">
        {cells.map(([l, n, v]) => (
          <div key={l} className="rounded-2xl bg-[#F1F6FC] px-2.5 py-2 min-w-0">
            <span className="block text-[11px] font-bold text-[#5E7491] truncate">{l}</span>
            <span className="block text-[20px] leading-6 font-black text-[#173F73] tabular-nums">{n}</span>
            <span className="block text-[11px] font-semibold text-[#17365D] truncate tabular-nums">{v}</span>
          </div>
        ))}
      </div>
    </section>
  );
};

/** 5. Döviz kurları: tekliflerde kullanılan kur (TCMB, sunucudan; yeni istek yok) */
export const RatesCard: React.FC<{ rates: Rates }> = ({ rates }) => (
  <section className={card}>
    <Head icon={DollarSign} title="Döviz kurları" tone="teal" />
    <div className="grid grid-cols-2 gap-2 px-4 sm:px-5 pb-4">
      {([['USD', rates.USD], ['EUR', rates.EUR]] as const).map(([k, v]) => (
        <div key={k} className="rounded-2xl bg-[#F1F6FC] px-3 py-2">
          <span className="block text-[11px] font-bold text-[#5E7491]">{k} / TL</span>
          <span className="block text-[20px] leading-6 font-black text-[#173F73] tabular-nums">{trNum(v, { minimumFractionDigits: 4, maximumFractionDigits: 4 })}</span>
        </div>
      ))}
    </div>
    {rates.date && <p className="px-5 -mt-2 pb-3 text-[11px] text-[#5E7491]">TCMB · {rates.date}</p>}
  </section>
);

/** 6. Sessizleşen müşteriler: son 12 ayda alımı olan ama 60 gündür teklif istemeyen aktif firmalar (alım tutarına göre) */
export const QuietCustomersCard: React.FC<{ quotes: Quote[]; customers: Customer[]; rates: Rates; onOpen: (name: string) => void }> = ({ quotes, customers, rates, onOpen }) => {
  const list = useMemo(() => {
    const today = ymd(new Date()), yearAgo = addDays(-365), cut = addDays(-60);
    const m = new Map<string, { won: number; last: string }>();
    for (const q of quotes) {
      if (!q.customerName) continue;
      const d = dayOf(q.createdAt);
      const e = m.get(q.customerName) || { won: 0, last: '' };
      if (d > e.last) e.last = d;
      if (q.status === 'onaylandi' && d >= yearAgo) e.won += quoteTry(q, rates);
      m.set(q.customerName, e);
    }
    const active = new Set(customers.filter(c => (c.status || 'aktif') === 'aktif').map(c => c.name));
    return [...m].filter(([n, e]) => active.has(n) && e.won > 0 && e.last < cut)
      .map(([name, e]) => ({ name, won: e.won, days: daysBetween(e.last, today) })).sort((a, b) => b.won - a.won).slice(0, 4);
  }, [quotes, customers, rates]);
  return (
    <section className={card}>
      <Head icon={UserX} title="Sessizleşen müşteriler" n={list.length} />
      {list.length ? <ul className="px-2 sm:px-3 pb-2">{list.map(c => (
        <Row key={c.name} onClick={() => onOpen(c.name)} title={c.name} sub={`Son 12 ay alım ${lira(c.won)}`} chip={[`${c.days} gün`, 'gray']} />
      ))}</ul> : <Empty text="60 günü geçen sessiz müşteri yok." />}
      <p className="px-5 pb-3 text-[11px] text-[#5E7491] flex items-center gap-1"><AlarmClock className="w-3.5 h-3.5" />Son 12 ayda alımı olup 60 gündür teklif istemeyenler</p>
    </section>
  );
};
