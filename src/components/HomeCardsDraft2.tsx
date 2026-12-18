// Ana sayfa kartları (v1.47.0, Düzenle ile kapatılabilir): daha işe dönük ana sayfa kartları. Hepsi cihazdaki veriden (ek sorgu yok).
// Deneme: /preview3/app.html?p=home&cards=1
import React, { useMemo } from 'react';
import { Sparkles, CalendarRange, GitBranch, TrendingUp, Flag, HandCoins, AlertTriangle, PhoneCall, Timer, ChevronRight } from 'lucide-react';
import type { Collection, Customer, Quote, QuickNote } from '../types';
import type { PurchaseOrder } from '../lib/purchases';
import { isOpenPo, daysLeft } from '../lib/purchases';
import type { QuoteRequest } from '../lib/requests';
import { isOrderWaiting, isPendingQuote, quoteNo } from '../lib/quoteRules';
import { quoteTry, type Rates } from '../lib/rates';
import { estimatedBalance } from '../lib/mikroBalance';
import { dayOf } from '../lib/dates';
import { trNum } from '../lib/num';
import { card, Head, Row, Empty } from './HomeCardsDraft';

const lira = (v: number) => `₺ ${trNum(Math.round(v))}`;
const short = (v: number) => (v >= 1e6 ? `₺ ${trNum(v / 1e6, { maximumFractionDigits: 1 })} M` : lira(v));
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (n: number, from = new Date()) => { const d = new Date(from); d.setDate(d.getDate() + n); return ymd(d); };
const gap = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000);
const trDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const termDays = (t?: string) => { const m = /(\d+)\s*G[ÜU]N/i.exec(t || ''); return m ? Number(m[1]) : /pe[şs]in|kart/i.test(t || '') ? 0 : null; };

export type DraftData = { notes: QuickNote[]; meId: string; requests: QuoteRequest[]; purchases: PurchaseOrder[]; target: number };
type Common = { quotes: Quote[]; collections: Collection[]; customers: Customer[]; rates: Rates; d: DraftData; onOpen: (where: string) => void };

/** A. Bugün ne yapmalıyım: tüm modüllerden işler tek listede, önem sırasıyla (gecikmiş > bugün > para) */
export const SmartTodoCard: React.FC<Common> = ({ quotes, collections, rates, d, onOpen }) => {
  const today = ymd(new Date());
  const items = useMemo(() => {
    const out: { w: number; title: string; sub: string; chip: [string, 'red' | 'blue' | 'teal' | 'gray']; to: string }[] = [];
    for (const r of d.requests) if (r.assignedTo === d.meId && (r.status === 'yeni' || r.status === 'hazirlaniyor')) {
      const h = Math.round((Date.now() - new Date(r.createdAt).getTime()) / 3600000);
      out.push({ w: 90 + Math.min(h, 72) / 8, title: `Talebe teklif ver: ${r.customerName}`, sub: `${h} saattir bekliyor`, chip: ['Talep', h > 24 ? 'red' : 'blue'], to: 'requests' });
    }
    for (const q of quotes.filter(isOrderWaiting)) {
      const g = gap(dayOf(q.approvedAt), today);
      out.push({ w: 80 + g * 3, title: `Siparişe al: ${q.customerName}`, sub: `${quoteNo(q)} · ${lira(quoteTry(q, rates))} · ${g} gündür`, chip: ['Sipariş', g >= 2 ? 'red' : 'blue'], to: 'quotes' });
    }
    for (const p of d.purchases.filter(isOpenPo)) {
      const l = daysLeft(p.dueDate, today);
      if (l != null && l <= 0) out.push({ w: 85 - l * 2, title: `Tedarikçiyi ara: ${p.supplierName}`, sub: `${p.customerName ? `→ ${p.customerName} · ` : ''}${l < 0 ? `${-l} gün gecikti` : 'termin bugün'}`, chip: ['Satın Alma', 'red'], to: 'purchases' });
    }
    for (const c of collections) if (/çek|senet/i.test(c.method || '') && c.dueDate && c.dueDate >= today && c.dueDate <= addDays(2))
      out.push({ w: 70, title: `Çek vadesi: ${c.drawer || c.customerName}`, sub: `${lira(c.amount || 0)} · ${c.bankName || c.method}`, chip: [c.dueDate === today ? 'Bugün' : trDate(c.dueDate), 'teal'], to: 'collections' });
    for (const q of quotes) if (isPendingQuote(q) && q.followUpAt && q.followUpAt <= today)
      out.push({ w: 60 + quoteTry(q, rates) / 1e6, title: `Ara: ${q.customerName}`, sub: `${quoteNo(q)} · ${lira(quoteTry(q, rates))} · takip günü`, chip: ['Takip', 'blue'], to: 'quotes' });
    for (const n of d.notes) if (!n.done && n.assignedTo === d.meId && n.remindAt && n.remindAt.slice(0, 10) <= today)
      out.push({ w: 65, title: n.content, sub: 'Görev', chip: ['Görev', n.remindAt.slice(0, 10) < today ? 'red' : 'gray'], to: 'notes' });
    return out.sort((a, b) => b.w - a.w);
  }, [quotes, collections, rates, d, today]);
  return (
    <section className={card}>
      <Head icon={Sparkles} title="Bugün ne yapmalıyım?" n={items.length} tone="red" />
      {items.length ? <ul className="px-2 sm:px-3 pb-2">{items.slice(0, 6).map((x, i) => <Row key={i} onClick={() => onOpen(x.to)} title={x.title} sub={x.sub} chip={x.chip} />)}</ul> : <Empty text="Bugün için bekleyen iş yok." />}
      {items.length > 6 && <p className="px-5 pb-3 text-[12px] font-bold text-[#006DBB]">+{items.length - 6} iş daha</p>}
    </section>
  );
};

/** B. Bu hafta: 7 günlük şerit; her günde arama, çek vadesi, sipariş termini, görev sayısı */
export const WeekStripCard: React.FC<Common> = ({ quotes, collections, d }) => {
  const days = Array.from({ length: 7 }, (_, i) => addDays(i));
  const by = (day: string) => ({
    ara: quotes.filter(q => isPendingQuote(q) && q.followUpAt === day).length,
    cek: collections.filter(c => /çek|senet/i.test(c.method || '') && c.dueDate === day).reduce((a, c) => a + (c.amount || 0), 0),
    po: d.purchases.filter(p => isOpenPo(p) && p.dueDate === day).length,
    is: d.notes.filter(n => !n.done && n.assignedTo === d.meId && n.remindAt?.slice(0, 10) === day).length,
  });
  const GN = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
  return (
    <section className={card}>
      <Head icon={CalendarRange} title="Bu hafta" />
      <div className="grid grid-cols-7 gap-1 px-3 sm:px-4 pb-3">
        {days.map((day, i) => {
          const x = by(day);
          return (
            <div key={day} className={`rounded-2xl py-2 flex flex-col items-center gap-1 min-w-0 ${i === 0 ? 'bg-[#006DBB] text-white' : 'bg-[#F1F6FC] text-[#173F73]'}`}>
              <span className={`text-[11px] font-bold ${i === 0 ? 'text-white/80' : 'text-[#5E7491]'}`}>{GN[new Date(day).getDay()]}</span>
              <span className="text-[16px] font-black leading-none">{day.slice(8, 10)}</span>
              <span className="flex flex-col items-center gap-0.5 text-[11px] font-black leading-tight">
                {x.ara > 0 && <span title="Aranacak teklif">☎ {x.ara}</span>}
                {x.po > 0 && <span title="Sipariş termini">🚚 {x.po}</span>}
                {x.is > 0 && <span title="Görev">✓ {x.is}</span>}
                {x.cek > 0 && <span title="Çek vadesi" className={i === 0 ? '' : 'text-[#008F79]'}>{x.cek >= 1e6 ? `${trNum(x.cek / 1e6, { maximumFractionDigits: 1 })}M` : `${Math.round(x.cek / 1e3)}B`}</span>}
              </span>
            </div>
          );
        })}
      </div>
      <p className="px-5 pb-3 text-[11px] text-[#5E7491]">☎ aranacak teklif · 🚚 sipariş termini · ✓ görev · yeşil: çek/senet vadesi (TL)</p>
    </section>
  );
};

/** C. Satış hattı: talepten teslime her aşamada kaç iş var, nerede tıkanıyor */
export const PipelineCard: React.FC<Common> = ({ quotes, d, onOpen }) => {
  const openReq = d.requests.filter(r => r.status === 'yeni' || r.status === 'hazirlaniyor').length;
  const pend = quotes.filter(isPendingQuote).length;
  const wait = quotes.filter(isOrderWaiting).length;
  const po = d.purchases.filter(isOpenPo);
  const late = po.filter(p => (daysLeft(p.dueDate, ymd(new Date())) ?? 1) < 0).length;
  const steps: [string, number, string, string?][] = [['Talep', openReq, 'requests'], ['Teklif', pend, 'quotes'], ['Siparişe', wait, 'quotes', wait ? 'red' : undefined], ['Tedarikte', po.length, 'purchases', late ? `${late} gecikti` : undefined]];
  return (
    <section className={card}>
      <Head icon={GitBranch} title="Satış hattı" />
      <div className="flex items-stretch gap-1 px-3 sm:px-4 pb-4">
        {steps.map(([l, n, to, warn], i) => (
          <React.Fragment key={l}>
            {i > 0 && <ChevronRight className="w-4 h-4 max-[400px]:w-3 max-[400px]:-mx-0.5 self-center text-[#9FB3CB] shrink-0" />}
            <button onClick={() => onOpen(to)} className={`flex-1 min-w-0 rounded-2xl px-1.5 max-[400px]:px-0.5 py-2 text-center ${warn ? 'bg-[#FDECEC]' : 'bg-[#F1F6FC]'}`}>
              <span className={`block text-[20px] leading-6 font-black tabular-nums ${warn ? 'text-[#B42318]' : 'text-[#173F73]'}`}>{n}</span>
              <span className="block text-[11px] max-[400px]:text-[10px] font-bold text-[#5E7491] truncate">{l}</span>
              {warn && warn !== 'red' && <span className="block text-[11px] max-[400px]:text-[10px] font-black text-[#B42318] truncate">{warn}</span>}
            </button>
          </React.Fragment>
        ))}
      </div>
    </section>
  );
};

/** D. Kazanılması muhtemel bekleyenler: tutar × firmanın son 12 aydaki onay oranı (beklenen ciro) */
export const LikelyWinsCard: React.FC<Common> = ({ quotes, rates, onOpen }) => {
  const list = useMemo(() => {
    const yearAgo = addDays(-365);
    const rate = new Map<string, [number, number]>();
    for (const q of quotes) if (dayOf(q.createdAt) >= yearAgo && q.status !== 'gonderildi') {
      const r = rate.get(q.customerName) || [0, 0]; r[1]++; if (q.status === 'onaylandi') r[0]++; rate.set(q.customerName, r);
    }
    return quotes.filter(isPendingQuote).map(q => {
      const r = rate.get(q.customerName); const p = r && r[1] >= 2 ? r[0] / r[1] : 0.3;
      return { q, p, v: quoteTry(q, rates), e: quoteTry(q, rates) * p };
    }).sort((a, b) => b.e - a.e);
  }, [quotes, rates]);
  const total = list.reduce((a, x) => a + x.e, 0);
  return (
    <section className={card}>
      <Head icon={TrendingUp} title="Kazanılması muhtemel" tone="teal" />
      <p className="px-5 -mt-1 pb-2 text-[12px] text-[#5E7491]">Bekleyenlerden beklenen ciro <b className="text-[#008F79]">{short(total)}</b></p>
      <ul className="px-2 sm:px-3 pb-2">{list.slice(0, 4).map(({ q, p, v }) => (
        <Row key={q.id} onClick={() => onOpen('quotes')} title={q.customerName} sub={`${quoteNo(q)} · ${lira(v)}`} chip={[`%${Math.round(p * 100)}`, p >= 0.6 ? 'teal' : p >= 0.4 ? 'blue' : 'gray']} />
      ))}</ul>
      <p className="px-5 pb-3 text-[11px] text-[#5E7491]">Yüzde: firmanın son 12 ayda onaylanan teklif oranı</p>
    </section>
  );
};

/** E. Hedef koçu: hedefe kalan, iş günü başına gereken, bekleyenlerden karşılayabilecek olanlar */
export const TargetCoachCard: React.FC<Common> = ({ quotes, rates, d }) => {
  const now = new Date();
  const ym = ymd(now).slice(0, 7);
  const done = quotes.filter(q => q.status === 'onaylandi' && dayOf(q.approvedAt || q.createdAt).startsWith(ym)).reduce((a, q) => a + quoteTry(q, rates), 0);
  const left = Math.max(0, d.target - done);
  let work = 0; for (let x = new Date(now); x.getMonth() === now.getMonth(); x.setDate(x.getDate() + 1)) if (x.getDay() !== 0) work++;
  const pend = quotes.filter(isPendingQuote).map(q => quoteTry(q, rates)).sort((a, b) => b - a);
  let n = 0, s = 0; while (s < left && n < pend.length) s += pend[n++];
  const p = d.target ? Math.min(100, Math.round((done / d.target) * 100)) : 0;
  return (
    <section className={card}>
      <Head icon={Flag} title="Hedef koçu" />
      <div className="px-5 pb-4">
        <div className="h-2.5 rounded-full bg-[#E6F7F4] overflow-hidden"><div className="h-full rounded-full bg-gradient-to-r from-[#006DBB] to-[#00B49A]" style={{ width: `${p}%` }} /></div>
        <p className="mt-2 text-[13px] text-[#17365D] leading-snug">
          {!d.target
            ? <>Bu ay için satış hedefi girilmemiş. Aylık Hedef kartından girince burada günlük gereken tutar çıkar.</>
            : left > 0
            ? <>Hedefe <b>{lira(left)}</b> kaldı. Kalan <b>{work} iş gününde</b> günde <b className="text-[#006DBB]">{lira(left / Math.max(1, work))}</b> onay gerekiyor. {n > 0 && s >= left ? <>Bekleyenlerden en büyük <b>{n} teklif</b> onaylanırsa hedef tamam.</> : 'Bekleyen teklifler yetmiyor, yeni teklif lazım.'}</>
            : <>Bu ayın hedefi tamamlandı (<b>%{p}</b>). 🎉</>}
        </p>
      </div>
    </section>
  );
};

/** F. Vadesi gelen satışlar: onaylı tekliflerin ödeme vadesine (60 GÜN vb.) göre beklenen tahsilat */
export const ExpectedPaymentsCard: React.FC<Common> = ({ quotes, rates, onOpen }) => {
  const today = ymd(new Date()), end = addDays(14), back = addDays(-30);
  const list = quotes.filter(q => q.status === 'onaylandi' && termDays(q.paymentTerm) != null).map(q => ({ q, due: addDays(termDays(q.paymentTerm)!, new Date(dayOf(q.approvedAt || q.createdAt))) }))
    .filter(x => x.due >= back && x.due <= end).sort((a, b) => a.due.localeCompare(b.due));
  const sum = list.reduce((a, x) => a + quoteTry(x.q, rates), 0);
  return (
    <section className={card}>
      <Head icon={HandCoins} title="Vadesi gelen satışlar" tone="teal" onAll={() => onOpen('collections')} />
      <p className="px-5 -mt-1 pb-2 text-[12px] text-[#5E7491]">Önümüzdeki 14 gün beklenen <b className="text-[#008F79]">{short(sum)}</b></p>
      {list.length ? <ul className="px-2 sm:px-3 pb-2">{list.slice(0, 4).map(({ q, due }) => (
        <Row key={q.id} onClick={() => onOpen('customers')} title={q.customerName} sub={`${quoteNo(q)} · ${q.paymentTerm}`} right={lira(quoteTry(q, rates))} chip={[due < today ? 'Vadesi geçti' : due === today ? 'Bugün' : trDate(due), due < today ? 'red' : 'blue']} />
      ))}</ul> : <Empty text="14 gün içinde vadesi gelen satış yok." />}
    </section>
  );
};

/** G. Ödemesi geciken alacaklar: Mikro bakiyesi yüksek, uzun süredir tahsilat yapılmayan firmalar */
export const OverdueDebtorsCard: React.FC<Common> = ({ customers, collections, onOpen }) => {
  const today = ymd(new Date());
  const list = useMemo(() => customers.map(c => {
    const b = estimatedBalance(c, collections); if (!b || b.estimate <= 0) return null;
    const last = collections.filter(x => x.customerName === c.name).reduce((m, x) => (x.date > m ? x.date : m), '');
    return { name: c.name, amt: b.estimate, days: last ? gap(last, today) : 999 };
  }).filter((x): x is { name: string; amt: number; days: number } => !!x && x.days >= 45).sort((a, b) => b.amt - a.amt).slice(0, 4), [customers, collections, today]);
  return (
    <section className={card}>
      <Head icon={PhoneCall} title="Tahsilat için aranacaklar" n={list.length} tone="red" onAll={() => onOpen('customers')} />
      {list.length ? <ul className="px-2 sm:px-3 pb-2">{list.map(x => (
        <Row key={x.name} onClick={() => onOpen('customers')} title={x.name} sub={x.days >= 999 ? 'Hiç tahsilat yok' : `Son tahsilat ${x.days} gün önce`} right={lira(x.amt)} chip={[x.days >= 999 ? 'Yok' : `${x.days} gün`, x.days >= 90 ? 'red' : 'gray']} />
      ))}</ul> : <Empty text="45 günü geçen alacak yok." />}
      <p className="px-5 pb-3 text-[11px] text-[#5E7491]">Mikro bakiyesi − sonraki tahsilatlar; 45+ gündür ödeme yok</p>
    </section>
  );
};

/** H. Müşteriye haber verilecek gecikmeler: termini geçen tedarikçi siparişleri, müşteri adıyla */
export const LateForCustomerCard: React.FC<Common> = ({ d, onOpen }) => {
  const today = ymd(new Date());
  const list = d.purchases.filter(p => isOpenPo(p) && p.customerName && (daysLeft(p.dueDate, today) ?? 1) < 0)
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '')).slice(0, 4);
  return (
    <section className={card}>
      <Head icon={AlertTriangle} title="Müşteriye haber ver" n={list.length} tone="red" />
      {list.length ? <ul className="px-2 sm:px-3 pb-2">{list.map(p => (
        <Row key={p.id} onClick={() => onOpen('purchases')} title={p.customerName!} sub={`${p.supplierName} · ${p.items.length} kalem`} chip={[`${-(daysLeft(p.dueDate, today) || 0)} gün gecikti`, 'red']} />
      ))}</ul> : <Empty text="Müşteriyi bekleten gecikme yok." />}
      <p className="px-5 pb-3 text-[11px] text-[#5E7491]">Tedarikçi termini geçti; müşteriyi aramadan önce yeni tarihi öğren</p>
    </section>
  );
};

/** I. Talep hızı: talepten teklife ortalama süre ve en uzun bekleyen açık talepler */
export const RequestSpeedCard: React.FC<Common> = ({ quotes, d, onOpen }) => {
  const done = d.requests.filter(r => r.quoteId).map(r => { const q = quotes.find(x => x.id === r.quoteId); return q ? (new Date(q.createdAt).getTime() - new Date(r.createdAt).getTime()) / 3600000 : null; }).filter((h): h is number => h != null && h >= 0);
  const avg = done.length ? done.reduce((a, b) => a + b, 0) / done.length : null;
  const open = d.requests.filter(r => r.status === 'yeni' || r.status === 'hazirlaniyor').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const hrs = (iso: string) => Math.round((Date.now() - new Date(iso).getTime()) / 3600000);
  return (
    <section className={card}>
      <Head icon={Timer} title="Talep hızı" onAll={() => onOpen('requests')} />
      <div className="grid grid-cols-2 gap-2 px-4 sm:px-5 pb-2">
        <div className="rounded-2xl bg-[#F1F6FC] px-3 py-2"><span className="block text-[11px] font-bold text-[#5E7491]">Teklife dönüş (ort.)</span><span className="block text-[18px] font-black text-[#173F73]">{avg == null ? '—' : avg < 24 ? `${Math.round(avg)} saat` : `${trNum(avg / 24, { maximumFractionDigits: 1 })} gün`}</span></div>
        <div className={`rounded-2xl px-3 py-2 ${open.some(r => hrs(r.createdAt) > 24) ? 'bg-[#FDECEC] text-[#B42318]' : 'bg-[#E6F7F4] text-[#008F79]'}`}><span className="block text-[11px] font-bold">Açık talep</span><span className="block text-[18px] font-black">{open.length}</span></div>
      </div>
      <ul className="px-2 sm:px-3 pb-2">{open.slice(0, 3).map(r => <Row key={r.id} onClick={() => onOpen('requests')} title={r.customerName} sub={r.note || undefined} chip={[`${hrs(r.createdAt)} saat`, hrs(r.createdAt) > 24 ? 'red' : 'blue']} />)}</ul>
    </section>
  );
};
