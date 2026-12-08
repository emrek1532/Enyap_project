import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { AlarmClock, CheckCircle2, Copy, Factory, FileText, MessageCircle, Paperclip, Pencil, Phone, Warehouse, Loader2, PackageCheck, Plus, Search, Send, Trash2, Truck, X } from 'lucide-react';
import { useRates } from '../lib/rates';
import type { Customer, Quote } from '../types';
import { foldTr } from '../lib/materials';
import { findCustomer } from '../lib/customers';
import { trMoney } from '../lib/num';
import { quoteNo } from '../lib/quoteRules';
import { SuggestInput } from './SuggestInput';
import { MaterialPicker } from './MaterialPicker';
import type { Material } from '../lib/materials';
import { DateInput } from './DateInput';
import { listCard, rowCls, theadCls, useWide } from './ListUI';
import {
  COST_LABELS, DueChange, FILE_KINDS, FollowNote, LANES, Lane, PoCost, PoCurrency, PoFile, PoFileKind, PoInput, PoItem, PoPerson, PoStatus, PoSupplier, PurchaseOrder,
  ReceiptIssue, STAGES, Stage, costTl, costTotals, createPurchase, daysLeft, ensurePoSupplier, fetchPoSuppliers, fetchPurchaseAssignees, isOpenPo, laneOf,
  patchPurchase, poFileUrl, progressOf, removePurchase, saleOf, savePoSupplier, stageOf, supplierKey, todayIso, uploadPoFile,
} from '../lib/purchases';

/* ---------- küçük yardımcılar ---------- */

const fmt = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('.') : '—');
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return todayIso(d); };
const CUR: Record<PoCurrency, string> = { TRY: 'TL', USD: 'USD', EUR: 'EUR' };
const uid = () => crypto.randomUUID().slice(0, 8);

/** Grup renkleri (yumuşak): gecikti gül, bugün kehribar, onay bekliyor lila, bu hafta gök mavisi, sonra yeşil */
const LANE_TONE: Record<Lane, { bar: string; chip: string; soft: string; text: string }> = {
  late: { bar: 'bg-rose-300', chip: 'bg-rose-50 text-rose-600', soft: 'bg-rose-50/70 border-rose-100', text: 'text-rose-600' },
  today: { bar: 'bg-amber-300', chip: 'bg-amber-50 text-amber-700', soft: 'bg-amber-50/70 border-amber-100', text: 'text-amber-700' },
  confirm: { bar: 'bg-violet-300', chip: 'bg-violet-50 text-violet-600', soft: 'bg-violet-50/70 border-violet-100', text: 'text-violet-600' },
  week: { bar: 'bg-sky-300', chip: 'bg-sky-50 text-sky-700', soft: 'bg-sky-50/70 border-sky-100', text: 'text-sky-700' },
  later: { bar: 'bg-emerald-300', chip: 'bg-emerald-50 text-emerald-700', soft: 'bg-emerald-50/70 border-emerald-100', text: 'text-emerald-700' },
};
/** Ortak yumuşak stiller */
const card = 'bg-white rounded-2xl border border-[#E8EEF5]';
const primary = 'bg-[#3B82C4] hover:bg-[#2F6FAE] text-white';
const ghost = 'bg-white border border-[#E3E9F1] text-slate-600 hover:bg-slate-50';

/** Kalan gün yazısı */
const leftText = (d: number | null) => (d == null ? 'Termin yok' : d < 0 ? `${-d} gün gecikti` : d === 0 ? 'Bugün' : d === 1 ? 'Yarın' : `${d} gün kaldı`);

/** Teslim alınan: termine göre zamanında mı */
const deliveredLate = (p: PurchaseOrder): number | null => {
  if (!p.dueDate || !p.deliveredAt) return null;
  return daysLeft(p.dueDate, todayIso(new Date(p.deliveredAt))) ?? null;
};

const STATUS_LABEL: Record<PoStatus, string> = { acik: 'Bekleniyor', kismi: 'Kısmen geldi', geldi: 'Teslim alındı', iptal: 'İptal' };
/** Direkt sevkte "geldi" = müşteriye teslim edildi */
const statusText = (o: PurchaseOrder) => (o.shipDirect && o.status === 'geldi' ? 'Müşteriye teslim edildi' : o.shipDirect && o.status === 'kismi' ? 'Kısmen teslim edildi' : STATUS_LABEL[o.status]);
/** Maliyet yazısı: "148.500,00 TL + 300,00 USD" */
const costText = (o: PurchaseOrder) => {
  const t = costTotals(o);
  const parts = (Object.keys(t) as PoCurrency[]).filter(c => t[c]).map(c => `${trMoney(t[c]!)} ${CUR[c]}`);
  return parts.length ? parts.join(' + ') : '—';
};
/** Sevk şekli rozeti */
const ShipTag: React.FC<{ o: Pick<PurchaseOrder, 'shipDirect'> }> = ({ o }) => (o.shipDirect
  ? <span title="Fabrikadan müşteriye direkt sevk" className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-md font-semibold whitespace-nowrap bg-violet-50 text-violet-600"><Factory className="w-3 h-3" />Direkt</span>
  : null);

type View = 'open' | 'invoice' | 'done' | 'cancel';

/* ---------- ana ekran ---------- */

export const PurchasesPanel: React.FC<{
  orders: PurchaseOrder[];
  customers: Customer[];
  quotes: Quote[];
  meId: string;
  people: PoPerson[];
  canEdit: boolean;
  canDelete: boolean;
  onSaved: (p: PurchaseOrder) => void;
  onOpenQuote?: (quoteId: string) => void;
  openId?: string | null;
  onOpenedId?: () => void;
  /** Sayfa başlığındaki "Yeni …" sayacı */
  newRequest?: number;
}> = ({ orders, customers, quotes, meId, people: given, canEdit, canDelete, onSaved, onOpenQuote, openId, onOpenedId, newRequest }) => {
  const [view, setView] = useState<View>('open');
  const [mine, setMine] = useState(false);
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q);
  const [formOpen, setFormOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [fetched, setFetched] = useState<PoPerson[] | null>(null);
  const people = fetched && fetched.length > given.length ? fetched : given;
  useEffect(() => { if ((formOpen || detailId) && people.length < 2) fetchPurchaseAssignees().then(setFetched, () => undefined); }, [formOpen, detailId]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => new Map(people.map(p => [p.id, p.fullName])), [people]);
  // Tedarikçi kartları: sayfa açılınca bir kez (küçük liste)
  const [suppliers, setSuppliers] = useState<PoSupplier[]>([]);
  useEffect(() => { fetchPoSuppliers().then(setSuppliers, () => undefined); }, []);
  const upsertSupplier = (s: PoSupplier) => setSuppliers(l => [s, ...l.filter(x => x.id !== s.id)].sort((a, b) => a.name.localeCompare(b.name, 'tr')));
  const rates = useRates(quotes);

  useEffect(() => { if (newRequest) setFormOpen(true); }, [newRequest]);
  useEffect(() => {
    if (openId && orders.some(o => o.id === openId)) { setDetailId(openId); onOpenedId?.(); }
  }, [openId, orders]); // eslint-disable-line react-hooks/exhaustive-deps

  const today = todayIso();
  const open = useMemo(() => orders.filter(isOpenPo), [orders]);
  const scoped = mine ? open.filter(o => (o.assignedTo || o.createdBy) === meId) : open;

  const match = (o: PurchaseOrder) => !dq.trim() || foldTr(`${o.supplierName} ${o.customerName || ''} ${o.orderNo || ''} ${o.invoiceNo || ''} ${o.note || ''} ${o.items.map(i => `${i.code || ''} ${i.name}`).join(' ')}`).includes(foldTr(dq));
  const arrived = orders.filter(o => o.status === 'geldi');
  const waitingInvoice = arrived.filter(o => !o.invoiceNo).filter(match).sort((a, b) => (a.deliveredAt || '').localeCompare(b.deliveredAt || ''));
  const done = arrived.filter(o => o.invoiceNo).filter(match).sort((a, b) => (b.deliveredAt || '').localeCompare(a.deliveredAt || ''));
  const cancelled = orders.filter(o => o.status === 'iptal').filter(match);
  const grouped = LANES.map(l => ({
    ...l,
    items: scoped.filter(o => laneOf(o, today) === l.key && match(o))
      .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999')),
  })).filter(g => g.items.length);

  // Tedarikçi karnesi: teslim alınanlarda zamanında gelme oranı; ad yazımı farkları birleşir, 3 teslimden azında oran verilmez
  const scorecard = useMemo(() => {
    const m = new Map<string, { name: string; n: number; onTime: number; lateDays: number }>();
    arrived.forEach(o => {
      const d = deliveredLate(o);
      if (d == null) return;
      const k = supplierKey(o.supplierName);
      const s = m.get(k) || { name: o.supplierName.trim(), n: 0, onTime: 0, lateDays: 0 };
      s.n++; if (d >= 0) s.onTime++; else s.lateDays += -d;
      m.set(k, s);
    });
    return [...m.values()].map(s => ({ ...s, rate: s.onTime / s.n })).sort((a, b) => b.n - a.n).slice(0, 10);
  }, [arrived]);

  const detail = detailId ? orders.find(o => o.id === detailId) || null : null;
  const quickPatch = (o: PurchaseOrder, p: Parameters<typeof patchPurchase>[1]) => patchPurchase(o.id, p).then(onSaved).catch(e => alert((e as Error)?.message || 'Kaydedilemedi'));
  const tabs: [View, string][] = [['open', `Açık (${open.length})`], ['invoice', `Fatura bekliyor (${arrived.filter(o => !o.invoiceNo).length})`], ['done', 'Tamamlanan'], ['cancel', 'İptal']];

  return (
    <div className="space-y-4">
      {/* Araç çubuğu */}
      <div className="bg-white rounded-3xl border border-[#E8EEF5] p-2 sm:p-2.5 flex flex-col lg:flex-row gap-2 lg:items-center">
        <div className="flex p-1 rounded-xl bg-[#F1F4F8] shrink-0 overflow-x-auto no-scrollbar">
          {tabs.map(([k, l]) => (
            <button key={k} type="button" onClick={() => setView(k)}
              className={`h-9 px-3 sm:px-3.5 rounded-lg text-[13px] font-semibold whitespace-nowrap ${view === k ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{l}</button>
          ))}
        </div>
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Tedarikçi, müşteri, sipariş/fatura no, ürün kodu…"
            className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#E3E9F1] bg-[#FAFBFD] text-sm focus:outline-none focus:ring-2 focus:ring-sky-100 focus:border-sky-200" />
        </div>
        <div className="flex gap-2">
          {view === 'open' && (
            <button type="button" onClick={() => setMine(m => !m)} aria-pressed={mine}
              className={`h-10 px-3.5 rounded-xl border text-[13px] font-semibold whitespace-nowrap ${mine ? 'bg-sky-50 border-sky-200 text-sky-700' : 'bg-white border-[#E3E9F1] text-slate-500'}`}>Benim takibim</button>
          )}
          {canEdit && (
            <button type="button" onClick={() => setFormOpen(true)}
              className={`flex-1 sm:flex-none h-10 px-4 rounded-xl ${primary} text-sm font-semibold inline-flex items-center justify-center gap-1.5`}>
              <Plus className="w-5 h-5" /> Sipariş gir
            </button>
          )}
        </div>
      </div>

      {/* Açık siparişler: gruplara ayrılmış liste (bilgisayarda tablo, telefonda satır) */}
      {view === 'open' && (
        grouped.length === 0 ? (
          <Empty icon={Truck} text={open.length ? 'Bu aramaya uyan sipariş yok.' : 'Açık sipariş yok. Tedarikçiye sipariş verdiğinizde "Sipariş gir" ile ekleyin; terminine göre hatırlatırız.'} />
        ) : (
          <OrderList groups={grouped} today={today} names={names} canEdit={canEdit} onOpen={setDetailId}
            onArrived={o => quickPatch(o, { status: 'geldi', items: o.items.map(i => ({ ...i, received: i.qty })), receipt: { by: meId, at: new Date().toISOString(), issue: 'yok' } })} />
        )
      )}

      {view === 'invoice' && (
        <SimpleList items={waitingInvoice} empty="Faturası beklenen sipariş yok." onOpen={setDetailId}
          right={o => <Tag cls="bg-amber-50 text-amber-800">{Math.max(0, -(daysLeft(o.deliveredAt?.slice(0, 10), today) || 0))} gündür</Tag>}
          sub={o => `${o.shipDirect ? 'Müşteriye teslim' : 'Geldi'} ${fmt(o.deliveredAt)}${o.receipt?.waybillNo ? ` · irsaliye ${o.receipt.waybillNo}` : ''}`} />
      )}

      {view === 'done' && (
        <>
          {scorecard.length > 0 && (
            <div className="bg-white rounded-3xl border border-[#E8EEF5] p-3 sm:p-4">
              <div className="text-xs font-semibold text-slate-600 uppercase tracking-wider mb-2">Tedarikçi karnesi · termine uyma</div>
              <div className="flex gap-2 overflow-x-auto no-scrollbar">
                {scorecard.map(s => (
                  <div key={s.name} className="shrink-0 min-w-[150px] rounded-2xl border border-[#E2EAF3] px-3 py-2">
                    <div className="text-[13px] font-semibold text-slate-800 truncate max-w-[180px]">{s.name}</div>
                    {s.n >= 3 ? (
                      <div className="flex items-baseline gap-1.5">
                        <span className={`text-lg font-semibold tabular-nums ${s.rate >= 0.8 ? 'text-emerald-700' : s.rate >= 0.5 ? 'text-amber-600' : 'text-rose-600'}`}>%{Math.round(s.rate * 100)}</span>
                        <span className="text-[11px] text-slate-500">{s.onTime}/{s.n} zamanında</span>
                      </div>
                    ) : <div className="text-[12px] text-slate-500 py-1">{s.onTime}/{s.n} zamanında · az veri</div>}
                    {s.lateDays > 0 && <div className="text-[11px] text-slate-500">ort. {Math.round(s.lateDays / Math.max(1, s.n - s.onTime))} gün geç</div>}
                  </div>
                ))}
              </div>
            </div>
          )}
          <SimpleList items={done} empty="Tamamlanan sipariş yok." onOpen={setDetailId}
            right={o => { const d = deliveredLate(o); return d == null ? null : d >= 0 ? <Tag cls="bg-emerald-50 text-emerald-700">Zamanında</Tag> : <Tag cls="bg-rose-50 text-rose-700">{-d} gün geç</Tag>; }}
            sub={o => `${o.shipDirect ? 'Müşteriye teslim' : 'Geldi'} ${fmt(o.deliveredAt)} · fatura ${o.invoiceNo}${o.mikroDone ? ' · Mikro ✓' : ''}`} />
        </>
      )}
      {view === 'cancel' && <SimpleList items={cancelled} empty="İptal edilen sipariş yok." onOpen={setDetailId} sub={o => `Sipariş ${fmt(o.orderDate)}`} />}

      {formOpen && (
        <OrderForm customers={customers} quotes={quotes} orders={orders} people={people} meId={meId} suppliers={suppliers}
          onClose={() => setFormOpen(false)}
          onSaved={list => { setFormOpen(false); list.forEach(onSaved); if (list.length === 1) setDetailId(list[0].id); fetchPoSuppliers().then(setSuppliers, () => undefined); }} />
      )}
      {detail && (
        <OrderDetail o={detail} orders={orders} onOpenOrder={setDetailId} quotes={quotes} people={people} names={names} meId={meId} canEdit={canEdit} canDelete={canDelete}
          suppliers={suppliers} onSupplierSaved={upsertSupplier} rates={rates}
          onSaved={onSaved} onOpenQuote={onOpenQuote} onClose={() => setDetailId(null)} />
      )}
    </div>
  );
};

/* ---------- sipariş listesi ---------- */

type Group = { key: Lane; label: string; items: PurchaseOrder[] };

/** Kalan gün rozeti */
const DuePill: React.FC<{ o: PurchaseOrder; today: string }> = ({ o, today }) => {
  const d = daysLeft(o.dueDate, today);
  return <span className={`inline-flex items-center h-6 px-2 rounded-md text-[12px] font-semibold whitespace-nowrap ${LANE_TONE[laneOf(o, today)].chip}`}>{leftText(d)}</span>;
};

/** Gelen / sipariş adedi + ince çubuk */
const Progress: React.FC<{ o: PurchaseOrder }> = ({ o }) => {
  const pr = progressOf(o);
  const qty = o.items.reduce((s, i) => s + (i.qty || 0), 0);
  const got = o.items.reduce((s, i) => s + Math.min(i.received || 0, i.qty || 0), 0);
  if (!o.items.length) return <span className="text-xs text-slate-400">Kalem yok</span>;
  return (
    <span className="flex items-center gap-2 min-w-[110px]">
      <span className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden"><span className={`block h-full rounded-full ${pr >= 1 ? 'bg-emerald-300' : 'bg-sky-300'}`} style={{ width: `${Math.round(pr * 100)}%` }} /></span>
      <span className="text-[12px] text-slate-500 tabular-nums whitespace-nowrap">{got}/{qty}</span>
    </span>
  );
};

const STAGE_TONE: Record<Stage, string> = {
  onay: 'bg-violet-50 text-violet-600', onaylandi: 'bg-sky-50 text-sky-700', yolda: 'bg-teal-50 text-teal-700',
  fatura: 'bg-amber-50 text-amber-700', tamam: 'bg-emerald-50 text-emerald-700', iptal: 'bg-slate-100 text-slate-500',
};
const stageLabel = (o: PurchaseOrder) => {
  const st = stageOf(o);
  if (st === 'fatura') return o.shipDirect ? 'Teslim edildi · fatura bekliyor' : 'Geldi · fatura bekliyor';
  if (st === 'iptal') return 'İptal';
  return STAGES.find(x => x.key === st)!.label;
};
/** Aşama rozeti (Onay bekliyor / Onaylandı / Yolda …) */
const StageTag: React.FC<{ o: PurchaseOrder }> = ({ o }) => (
  <span className={`inline-flex items-center text-[11.5px] px-2 py-0.5 rounded-md font-semibold whitespace-nowrap ${STAGE_TONE[stageOf(o)]}`}>{stageLabel(o)}</span>
);

const ArrivedBtn: React.FC<{ onClick: () => void; direct?: boolean }> = ({ onClick, direct }) => (
  <button type="button" onClick={e => { e.stopPropagation(); onClick(); }} title={direct ? 'Müşteriye teslim edildi' : 'Hepsi geldi'}
    className="h-8 px-2.5 rounded-lg border border-emerald-100 bg-white text-emerald-700 text-xs font-semibold inline-flex items-center gap-1 hover:bg-emerald-50 whitespace-nowrap">
    <PackageCheck className="w-3.5 h-3.5" /> {direct ? 'Teslim edildi' : 'Geldi'}
  </button>
);

const OrderList: React.FC<{ groups: Group[]; today: string; names: Map<string, string>; canEdit: boolean; onOpen: (id: string) => void; onArrived: (o: PurchaseOrder) => void }> = ({ groups, today, names, canEdit, onOpen, onArrived }) => {
  const wide = useWide('lg');
  const who = (o: PurchaseOrder) => names.get(o.assignedTo || o.createdBy || '') || '—';
  const sub = (o: PurchaseOrder) => [o.customerName ? `→ ${o.customerName}` : 'Stok', o.orderNo && `No ${o.orderNo}`].filter(Boolean).join(' · ');
  const head = (g: Group, span?: number) => {
    const inner = (
      <span className="flex items-center gap-2">
        <span className={`w-2 h-2 rounded-full ${LANE_TONE[g.key].bar}`} />
        <span className="text-[12.5px] font-semibold text-slate-600">{g.label}</span>
        <span className="text-[12px] text-slate-400">{g.items.length}</span>
      </span>
    );
    return span ? <tr key={`h-${g.key}`}><td colSpan={span} className="px-5 pt-4 pb-1.5">{inner}</td></tr>
      : <div key={`h-${g.key}`} className="px-4 pt-3.5 pb-1">{inner}</div>;
  };
  return (
    <div className={`${card} overflow-hidden`}>
      {wide ? (
        <table className="w-full text-left text-sm">
          <thead className="text-[12px] text-slate-400 border-b border-[#EEF2F7]">
            <tr>
              <th className="py-2.5 px-3 pl-5 font-medium">Termin</th>
              <th className="py-2.5 px-3 font-medium">Tedarikçi → Müşteri</th>
              <th className="py-2.5 px-3 font-medium">Durum</th>
              <th className="py-2.5 px-3 font-medium">Gelen</th>
              <th className="py-2.5 px-3 font-medium">Takip</th>
              <th className="py-2.5 px-3 pr-5" />
            </tr>
          </thead>
          <tbody>
            {groups.map(g => [head(g, 6), ...g.items.map(o => (
              <tr key={o.id} onClick={() => onOpen(o.id)} className="cursor-pointer border-b border-[#F1F4F8] last:border-0 hover:bg-[#F8FAFD]">
                <td className="py-3 px-3 pl-5 whitespace-nowrap">
                  <DuePill o={o} today={today} />
                  <div className="text-[11.5px] text-slate-400 mt-1">{fmt(o.dueDate)}{o.dueHistory.length ? ` · ${o.dueHistory.length}× ertelendi` : ''}</div>
                </td>
                <td className="py-3 px-3 max-w-[380px]">
                  <div className="flex items-center gap-1.5 min-w-0"><span className="font-semibold text-slate-800 truncate">{o.supplierName}</span><ShipTag o={o} /></div>
                  <div className="text-[12.5px] text-slate-500 truncate">{sub(o)}</div>
                </td>
                <td className="py-3 px-3 whitespace-nowrap"><StageTag o={o} />{o.status === 'kismi' && <div className="text-[11.5px] text-amber-600 mt-1">Kısmen geldi</div>}</td>
                <td className="py-3 px-3"><Progress o={o} /></td>
                <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{who(o)}</td>
                <td className="py-3 px-3 pr-5 text-right">{canEdit && <ArrivedBtn direct={o.shipDirect} onClick={() => onArrived(o)} />}</td>
              </tr>
            ))])}
          </tbody>
        </table>
      ) : (
        <div className="pb-1">
          {groups.map(g => [head(g), ...g.items.map(o => (
            <div key={o.id} role="button" tabIndex={0} onClick={() => onOpen(o.id)} className="mx-2 px-2.5 py-2.5 flex items-center gap-3 rounded-xl active:bg-[#F5F8FC]">
              <span className="flex-1 min-w-0">
                <span className="flex items-center gap-1.5">
                  <span className="font-semibold text-slate-800 truncate">{o.supplierName}</span>
                  <ShipTag o={o} />
                </span>
                <span className="block text-[12.5px] text-slate-500 truncate">{sub(o)}</span>
                <span className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                  <DuePill o={o} today={today} />
                  <StageTag o={o} />
                  <span className="text-[11.5px] text-slate-400">{who(o)}</span>
                </span>
              </span>
              {canEdit && <ArrivedBtn direct={o.shipDirect} onClick={() => onArrived(o)} />}
            </div>
          ))])}
        </div>
      )}
    </div>
  );
};

const Tag: React.FC<{ cls: string; children: React.ReactNode }> = ({ cls, children }) => <span className={`text-[11px] px-2 py-0.5 rounded-full font-semibold whitespace-nowrap ${cls}`}>{children}</span>;

const Empty: React.FC<{ icon: React.ElementType; text: string }> = ({ icon: Icon, text }) => (
  <div className="bg-white rounded-3xl border border-[#E8EEF5] py-12 px-6 text-center">
    <span className="mx-auto mb-3 w-14 h-14 rounded-2xl bg-[#EAF5FC] text-sky-700 flex items-center justify-center"><Icon className="w-7 h-7" /></span>
    <p className="text-sm text-slate-600 max-w-sm mx-auto">{text}</p>
  </div>
);

const SimpleList: React.FC<{ items: PurchaseOrder[]; empty: string; onOpen: (id: string) => void; sub: (o: PurchaseOrder) => string; right?: (o: PurchaseOrder) => React.ReactNode }> = ({ items, empty, onOpen, sub, right }) => {
  const [n, setN] = useState(40);
  if (!items.length) return <Empty icon={PackageCheck} text={empty} />;
  return (
    <div className="bg-white rounded-3xl border border-[#E8EEF5] divide-y divide-slate-100 overflow-hidden">
      {items.slice(0, n).map(o => (
        <button key={o.id} type="button" onClick={() => onOpen(o.id)} className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-[#F8FAFC]">
          <span className="flex-1 min-w-0">
            <span className="block font-semibold text-slate-800 truncate">{o.supplierName}{o.customerName ? <span className="font-medium text-slate-600"> → {o.customerName}</span> : null}</span>
            <span className="block text-xs text-slate-500 truncate">{sub(o)}{o.orderNo ? ` · No ${o.orderNo}` : ''}</span>
          </span>
          {right?.(o)}
        </button>
      ))}
      {items.length > n && <button type="button" onClick={() => setN(n + 40)} className="w-full py-2.5 text-xs font-semibold text-sky-700">Daha fazla göster ({items.length - n})</button>}
    </div>
  );
};

/* ---------- pencere kabuğu ---------- */

const Shell: React.FC<{ title: string; sub?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean }> = ({ title, sub, onClose, children, footer, wide }) => (
  <div className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
    <div onClick={e => e.stopPropagation()} className={`bg-white w-full ${wide ? 'sm:max-w-4xl' : 'sm:max-w-2xl'} rounded-t-3xl sm:rounded-3xl shadow-xl max-h-[92vh] flex flex-col overflow-hidden`}>
      <div className="px-4 sm:px-6 py-3.5 pt-safe-3 flex items-center gap-3 shrink-0 border-b border-[#EEF2F7]">
        <span className="w-9 h-9 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0"><Truck className="w-[18px] h-[18px]" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-[17px] text-slate-800 truncate">{title}</h3>
          {sub && <p className="text-[12.5px] text-slate-500 truncate">{sub}</p>}
        </div>
        <button onClick={onClose} aria-label="Kapat" className="w-9 h-9 flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 shrink-0"><X className="w-[18px] h-[18px]" /></button>
      </div>
      <div className="p-4 sm:p-6 space-y-5 text-sm overflow-y-auto flex-1">{children}</div>
      {footer && <div className="px-4 sm:px-6 py-3 border-t border-[#EEF2F7] bg-white pb-safe shrink-0">{footer}</div>}
    </div>
  </div>
);

const lbl = 'block text-[12.5px] font-medium text-slate-500 mb-1.5';
const inp = 'w-full h-10 px-3 rounded-xl border border-[#E3E9F1] text-sm bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-100 focus:border-sky-300';

const parseNum = (s: string) => {
  const t = s.trim().replace(/\s|tl|₺/gi, '');
  if (!t) return 0;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Termin kısayolları */
const DueChips: React.FC<{ base: string; value: string; onPick: (v: string) => void }> = ({ base, value, onPick }) => (
  <div className="flex flex-wrap gap-1.5 mt-1.5">
    {[3, 7, 10, 15, 30].map(n => {
      const v = addDays(base, n);
      return <button key={n} type="button" onClick={() => onPick(v)}
        className={`h-7 px-2.5 rounded-lg text-[12px] font-medium ${value === v ? 'bg-sky-100 text-sky-800' : 'bg-[#F3F6FA] text-slate-500 hover:bg-sky-50 hover:text-sky-700'}`}>+{n} gün</button>;
    })}
  </div>
);

/**
 * Kalemin kod / ad kutusu: yazdıkça Malzemeler'de arar (yalnız bizim liste, firma listeleri değil);
 * seçilince kod, ad ve birim gelir. Listede olmayan ürün yine elle yazılabilir.
 */
const MatCell: React.FC<{ field: 'code' | 'name'; i: PoItem; set: (p: Partial<PoItem>) => void; className?: string }> = ({ field, i, set, className = '' }) => {
  // Ad kutusu: yazılmışsa tam ad birkaç satıra sarılarak görünür; dokununca arama kutusu açılır
  const [edit, setEdit] = useState(() => !i.name.trim());
  if (field === 'name' && !edit && i.name.trim()) {
    return (
      <button type="button" onClick={() => setEdit(true)} title="Değiştirmek için dokunun"
        className={`min-w-0 w-full min-h-8 px-2 py-1 rounded-lg border text-left text-[13px] leading-snug text-slate-800 whitespace-normal break-words hover:bg-[#F8FAFC] ${i.code ? 'border-emerald-300/35' : 'border-slate-200'} ${className}`}>
        {i.name}
      </button>
    );
  }
  return (
    <div className={`min-w-0 ${className}`} onBlur={() => field === 'name' && window.setTimeout(() => setEdit(false), 200)}>
      <MaterialPicker field={field} ownOnly autoFocus={field === 'name' && edit}
        value={field === 'code' ? i.code || '' : i.name}
        placeholder={field === 'code' ? 'Kod' : 'Malzeme adı ya da kod'}
        inputClassName={`w-full h-8 px-2 rounded-lg border text-[13px] min-w-0 ${field === 'code' ? 'font-semibold text-slate-600' : ''} ${i.code ? 'border-emerald-300/35' : 'border-slate-200'}`}
        onChange={t => set(field === 'code' ? { code: t } : { name: t })}
        onPick={(m: Material) => { set({ code: m.code, name: m.name, unit: m.unit || i.unit }); setEdit(false); }} />
    </div>
  );
};

/** Kalem tablosu (form ve detay ortak) */
const ItemsEditor: React.FC<{ items: PoItem[]; onChange: (i: PoItem[]) => void; receive?: boolean; readOnly?: boolean; gotLabel?: string }> = ({ items, onChange, receive, readOnly, gotLabel = 'Gelen' }) => {
  const set = (id: string, p: Partial<PoItem>) => onChange(items.map(i => (i.id === id ? { ...i, ...p } : i)));
  return (
    <div className="rounded-2xl border border-[#E2EAF3] overflow-hidden">
      <div className="grid grid-cols-[1fr_64px_64px_28px] sm:grid-cols-[1fr_80px_72px_28px] gap-1.5 px-2.5 py-2 bg-[#F8FAFC] text-[11px] font-semibold text-slate-600">
        <span>Ürün</span><span className="text-right">{receive ? gotLabel : 'Adet'}</span><span>{receive ? '/ Sipariş' : 'Birim'}</span><span />
      </div>
      {items.length === 0 && <p className="px-3 py-3 text-xs text-slate-500">Kalem yok.</p>}
      {items.map(i => (
        <div key={i.id} className="grid grid-cols-[1fr_64px_64px_28px] sm:grid-cols-[1fr_80px_72px_28px] gap-1.5 px-2.5 py-1.5 border-t border-[#F1F4F8] items-center">
          {receive || readOnly
            ? <span className="min-w-0 text-[13px] leading-snug text-slate-800 break-words">{i.name}{i.code ? <span className="block text-[11px] font-semibold text-slate-500">{i.code}</span> : null}</span>
            : <MatCell field="name" i={i} set={p => set(i.id, p)} />}
          {receive
            ? <input inputMode="decimal" value={String(i.received || 0)} disabled={readOnly} onChange={e => set(i.id, { received: Math.min(i.qty, parseNum(e.target.value)) })}
                className={`h-8 px-2 rounded-lg border text-[13px] text-right tabular-nums min-w-0 ${i.received >= i.qty ? 'border-emerald-300/40 bg-emerald-50 text-emerald-700 font-semibold' : 'border-slate-200'}`} />
            : readOnly ? <span className="text-right tabular-nums">{i.qty}</span>
              : <input inputMode="decimal" value={i.qty ? String(i.qty) : ''} onChange={e => set(i.id, { qty: parseNum(e.target.value) })} className="h-8 px-2 rounded-lg border border-slate-200 text-[13px] text-right tabular-nums min-w-0" />}
          {receive
            ? <span className="text-[12px] text-slate-600 tabular-nums truncate">/ {i.qty} {i.unit}</span>
            : readOnly ? <span className="text-[12px] text-slate-600">{i.unit}</span>
              : <input value={i.unit} onChange={e => set(i.id, { unit: e.target.value })} className="h-8 px-2 rounded-lg border border-slate-200 text-[12px] min-w-0" />}
          {receive
            ? (!readOnly && <button type="button" title="Hepsi geldi" onClick={() => set(i.id, { received: i.qty })} className={`w-7 h-7 rounded-lg flex items-center justify-center ${i.received >= i.qty ? 'text-[#34D399]' : 'text-slate-400 hover:text-[#34D399]'}`}><CheckCircle2 className="w-4 h-4" /></button>)
            : !readOnly ? <button type="button" title="Kaldır" onClick={() => onChange(items.filter(x => x.id !== i.id))} className="w-7 h-7 rounded-lg text-slate-400 hover:text-rose-600 flex items-center justify-center"><X className="w-4 h-4" /></button> : <span />}
        </div>
      ))}
      {!receive && !readOnly && (
        <button type="button" onClick={() => onChange([...items, { id: uid(), name: '', qty: 1, unit: 'Adet', received: 0 }])}
          className="w-full px-3 py-2 border-t border-[#F1F4F8] text-xs font-semibold text-sky-700 text-left hover:bg-[#F8FAFC] inline-flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> Kalem ekle</button>
      )}
    </div>
  );
};

/** Kişi seçimi (takip eden) */
const PeoplePick: React.FC<{ people: PoPerson[]; meId: string; value: string; onChange: (v: string) => void }> = ({ people, meId, value, onChange }) => {
  const list = [...people.filter(p => p.id === meId).map(p => ({ ...p, fullName: 'Ben' })), ...people.filter(p => p.id !== meId)];
  if (!list.some(p => p.id === meId)) list.unshift({ id: meId, fullName: 'Ben' });
  return (
    <div className="flex flex-wrap gap-1.5">
      {list.map(p => (
        <button key={p.id} type="button" onClick={() => onChange(p.id)}
          className={`h-9 px-3 rounded-xl border text-[13px] font-semibold ${value === p.id ? 'bg-sky-50 border-sky-200 text-sky-800' : 'bg-white border-[#E3E9F1] text-slate-500 hover:bg-slate-50'}`}>{p.fullName}</button>
      ))}
    </div>
  );
};

/** Sevk şekli: depomuza gelir / fabrikadan müşteriye direkt */
const ShipPick: React.FC<{ value: boolean; onChange: (v: boolean) => void }> = ({ value, onChange }) => (
  <div className="grid grid-cols-2 gap-2">
    {([[false, Warehouse, 'Depomuza gelecek', 'Biz teslim alıp müşteriye götürürüz'], [true, Factory, 'Fabrikadan direkt', 'Tedarikçi müşteriye sevk eder']] as const).map(([v, Icon, t, h]) => (
      <button key={String(v)} type="button" onClick={() => onChange(v)} aria-pressed={value === v}
        className={`text-left rounded-xl border px-3 py-2.5 flex items-start gap-2.5 ${value === v ? (v ? 'border-violet-200 bg-violet-50/60' : 'border-sky-200 bg-sky-50/60') : 'border-[#E3E9F1] bg-white hover:bg-slate-50'}`}>
        <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${value === v ? (v ? 'text-violet-500' : 'text-sky-600') : 'text-slate-300'}`} />
        <span className="min-w-0"><span className="block text-[13px] font-semibold text-slate-700">{t}</span><span className="block text-[11px] text-slate-500 leading-snug">{h}</span></span>
      </button>
    ))}
  </div>
);

/** Maliyet: Ürün bedeli + Nakliye (her biri tutar ve para birimi); eski kayıtlardaki başka kalemler altta durur */
const CostsEditor: React.FC<{ costs: PoCost[]; onChange: (c: PoCost[]) => void; readOnly?: boolean }> = ({ costs, onChange, readOnly }) => {
  const [text, setText] = useState<Record<string, string>>({});
  const defCur = costs[0]?.currency || 'TRY';
  const rows: PoCost[] = [
    ...COST_LABELS.map(l => costs.find(c => c.label === l) || { id: `v-${l}`, label: l, amount: 0, currency: defCur }),
    ...costs.filter(c => !COST_LABELS.includes(c.label)),
  ].filter(c => !readOnly || c.amount > 0);
  const set = (row: PoCost, p: Partial<PoCost>) => onChange(costs.some(c => c.id === row.id)
    ? costs.map(c => (c.id === row.id ? { ...c, ...p } : c))
    : [...costs, { ...row, id: uid(), ...p }]);
  const total = costTotals({ costs: costs.filter(c => c.amount > 0), amount: null, currency: 'TRY' });
  const totalText = (Object.keys(total) as PoCurrency[]).map(c => `${trMoney(total[c]!)} ${CUR[c]}`).join(' + ');
  return (
    <div className="rounded-2xl border border-[#E2EAF3] overflow-hidden">
      {rows.length === 0 && <p className="px-3 py-3 text-xs text-slate-500">Tutar girilmedi.</p>}
      {rows.map(c => (
        <div key={c.id} className="grid grid-cols-[1fr_120px_70px] sm:grid-cols-[1fr_150px_76px] gap-1.5 px-2.5 py-1.5 border-b border-[#F1F4F8] last:border-0 items-center">
          <span className="text-[13px] text-slate-800 truncate">{c.label === 'Ürün bedeli' ? 'Sipariş tutarı' : c.label}</span>
          {readOnly ? <span className="text-right tabular-nums text-[13px] font-semibold">{trMoney(c.amount)}</span>
            : <input inputMode="decimal" value={text[c.id] ?? (c.amount ? trMoney(c.amount) : '')} placeholder="0,00"
                onChange={e => { setText(t => ({ ...t, [c.id]: e.target.value })); set(c, { amount: parseNum(e.target.value) }); }}
                onBlur={() => setText(t => { const n = { ...t }; delete n[c.id]; return n; })}
                className="h-8 px-2 rounded-lg border border-slate-200 text-[13px] text-right tabular-nums min-w-0" />}
          {readOnly ? <span className="text-[12px] text-slate-600">{CUR[c.currency]}</span>
            : <select value={c.currency} onChange={e => set(c, { currency: e.target.value as PoCurrency })} className="h-8 px-1 rounded-lg border border-slate-200 text-[12px] bg-white min-w-0">
                {(['TRY', 'USD', 'EUR'] as const).map(x => <option key={x} value={x}>{CUR[x]}</option>)}
              </select>}
        </div>
      ))}
      {totalText && <div className="px-3 py-2 bg-[#F8FAFC] flex justify-between text-[13px]"><span className="font-semibold text-slate-600">Toplam (KDV hariç)</span><b className="tabular-nums text-slate-800">{totalText}</b></div>}
    </div>
  );
};

/* ---------- yeni sipariş ---------- */

/** Formda kalem: hangi tedarikçiden alınacağı (kayıtta her tedarikçi ayrı sipariş olur) */
type FormItem = PoItem & { supplier: string; pick: boolean };
/** Tedarikçi bazında sipariş bilgisi */
type SupGroup = { direct: boolean; due: string; orderNo: string; costs: PoCost[]; confirmed: boolean };
const emptyGroup = (): SupGroup => ({ direct: false, due: '', orderNo: '', costs: [], confirmed: true });
const supKey = (s: string) => foldTr(s.trim());

/** Kısa sevk seçimi (tedarikçi kutusunda) */
const ShipToggle: React.FC<{ value: boolean; onChange: (v: boolean) => void }> = ({ value, onChange }) => (
  <div className="inline-flex p-0.5 rounded-xl bg-[#F1F4F8]">
    {([[false, Warehouse, 'Depomuza'], [true, Factory, 'Fabrikadan direkt']] as const).map(([v, Icon, t]) => (
      <button key={String(v)} type="button" onClick={() => onChange(v)} aria-pressed={value === v}
        className={`h-8 px-2.5 rounded-lg text-[12.5px] font-semibold inline-flex items-center gap-1 ${value === v ? (v ? 'bg-white shadow-sm text-violet-600' : 'bg-white shadow-sm text-sky-700') : 'text-slate-500'}`}>
        <Icon className="w-3.5 h-3.5" />{t}
      </button>
    ))}
  </div>
);

const OrderForm: React.FC<{
  customers: Customer[]; quotes: Quote[]; orders: PurchaseOrder[]; people: PoPerson[]; meId: string; suppliers: PoSupplier[];
  onClose: () => void; onSaved: (o: PurchaseOrder[]) => void;
}> = ({ customers, quotes, orders, people, meId, suppliers: cards, onClose, onSaved }) => {
  const today = todayIso();
  const [customer, setCustomer] = useState('');
  const [stock, setStock] = useState(false);
  const [quoteId, setQuoteId] = useState<string | null>(null);
  const [items, setItems] = useState<FormItem[]>([]);
  const [skipped, setSkipped] = useState<FormItem[]>([]);
  const [bulk, setBulk] = useState('');
  const [groups, setGroups] = useState<Record<string, SupGroup>>({});
  const [orderDate, setOrderDate] = useState(today);
  const [by, setBy] = useState(meId);
  const [to, setTo] = useState(meId);
  const [note, setNote] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  // Tedarikçi önerisi: tedarikçi listesi + daha önce sipariş verilenler (sıklığa göre; yazım farkları tek ad)
  const suppliers = useMemo(() => {
    const m = new Map<string, { name: string; n: number }>();
    orders.forEach(o => { const k = supplierKey(o.supplierName); const x = m.get(k); m.set(k, { name: x?.name || o.supplierName.trim(), n: (x?.n || 0) + 1 }); });
    cards.forEach(c => { const k = supplierKey(c.name); if (!m.has(k)) m.set(k, { name: c.name, n: 0 }); else m.get(k)!.name = c.name; });
    return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'tr')).map(x => x.name);
  }, [orders, cards]);
  const custSuggest = useMemo(() => {
    const f = foldTr(customer.trim());
    if (!f || customers.some(c => foldTr(c.name) === f)) return [];
    const toks = f.split(/\s+/);
    return customers.filter(c => toks.every(t => foldTr(c.name).includes(t))).slice(0, 8);
  }, [customers, customer]);
  const cMatch = findCustomer(customers, customer);
  const custQuotes = useMemo(() => (cMatch && !stock
    ? quotes.filter(x => x.customerName === cMatch.name && x.status === 'onaylandi').sort((a, b) => (b.approvedAt || b.createdAt || '').localeCompare(a.approvedAt || a.createdAt || '')).slice(0, 8)
    : []), [quotes, cMatch, stock]);

  // Teklif seçilince kalemler gelir; bu tekliften daha önce siparişi verilmiş kalemler ayrı tutulur (çift sipariş olmasın)
  const pickQuote = (x: Quote) => {
    if (quoteId === x.id) { setQuoteId(null); setItems([]); setSkipped([]); return; }
    setQuoteId(x.id);
    const done = new Map<string, string>();
    orders.filter(o => o.quoteId === x.id && o.status !== 'iptal').forEach(o => o.items.forEach(i => done.set(foldTr(i.name), o.supplierName)));
    const all: FormItem[] = x.items.filter(i => i.productName?.trim()).map(i => ({ id: uid(), name: i.productName, code: i.code, qty: i.quantity || 1, unit: i.unit || 'Adet', received: 0, supplier: done.get(foldTr(i.productName)) || '', pick: false }));
    setItems(all.filter(i => !done.has(foldTr(i.name))));
    setSkipped(all.filter(i => done.has(foldTr(i.name))));
  };
  const setItem = (id: string, p: Partial<FormItem>) => setItems(list => list.map(i => (i.id === id ? { ...i, ...p } : i)));
  const picked = items.filter(i => i.pick);
  // Toplu atama: seçili kalemlere, seçili yoksa tedarikçisi boş olanlara
  const applyBulk = () => {
    if (!bulk.trim()) return;
    setItems(list => list.map(i => ((picked.length ? i.pick : !i.supplier.trim()) ? { ...i, supplier: bulk.trim(), pick: false } : i)));
    setBulk('');
  };

  // Tedarikçi grupları (kalemlerin sırasıyla); kalem yoksa tek tedarikçi (toplu kutudaki ad)
  const supList = useMemo(() => {
    const out: { key: string; name: string; items: FormItem[] }[] = [];
    items.forEach(i => {
      const k = supKey(i.supplier);
      if (!k) return;
      const g = out.find(x => x.key === k);
      if (g) g.items.push(i); else out.push({ key: k, name: i.supplier.trim(), items: [i] });
    });
    if (!items.length && bulk.trim()) out.push({ key: supKey(bulk), name: bulk.trim(), items: [] });
    return out;
  }, [items, bulk]);
  const grp = (k: string) => groups[k] || emptyGroup();
  const setGrp = (k: string, p: Partial<SupGroup>) => setGroups(g => ({ ...g, [k]: { ...(g[k] || emptyGroup()), ...p } }));
  const unassigned = items.filter(i => !i.supplier.trim()).length;

  const save = async () => {
    if (!stock && !customer.trim()) { setErr('Siparişin hangi müşteri için olduğunu seçin (ya da "Stok için" işaretleyin).'); return; }
    if (!supList.length) { setErr(items.length ? 'Kalemlere tedarikçi atayın.' : 'Tedarikçiyi yazın.'); return; }
    if (unassigned) { setErr(`${unassigned} kalemin tedarikçisi seçilmedi. Atayın ya da kalemi silin.`); return; }
    if (!stock && customer.trim() && !cMatch && !confirm(`"${customer}" carilerde yok. Yine de kaydedilsin mi?`)) return;
    setErr('');
    const saved: PurchaseOrder[] = [];
    try {
      for (const [n, g] of supList.entries()) {
        setBusy(supList.length > 1 ? `Kaydediliyor ${n + 1}/${supList.length}…` : 'Kaydediliyor…');
        const d = grp(g.key);
        const input: PoInput = {
          supplierName: g.name, customerName: stock ? '' : cMatch?.name || customer, quoteId: stock ? null : quoteId,
          orderNo: d.orderNo, orderDate, dueDate: d.due || null, shipDirect: !stock && d.direct, costs: d.costs.filter(c => c.amount > 0), amount: null, currency: d.costs[0]?.currency || 'TRY',
          items: g.items.map(({ supplier: _s, pick: _p, ...i }) => i), note, assignedTo: to, orderedBy: by,
        };
        saved.push(await createPurchase({ ...input, confirmedAt: d.due && d.confirmed ? new Date().toISOString() : null }));
        if (!cards.some(c => supplierKey(c.name) === supplierKey(g.name))) await ensurePoSupplier(g.name);
      }
      onSaved(saved);
    } catch (e) {
      if (saved.length) onSaved(saved);
      setErr(`${saved.length ? `${saved.length} sipariş kaydedildi; ` : ''}${(e as Error)?.message || 'Kaydedilemedi'}`); setBusy('');
    }
  };

  const listId = 'po-suppliers';
  const pickedOrEmpty = picked.length ? `Seçilen ${picked.length} kaleme ata` : unassigned ? `Boş ${unassigned} kaleme ata` : 'Ata';
  return (
    <Shell wide title="Sipariş gir" sub="Kalemleri tedarikçilere dağıtın; her tedarikçi ayrı sipariş olur." onClose={onClose}
      footer={<div className="flex items-center gap-3">
        {err ? <div className="flex-1 text-xs text-rose-600 bg-rose-50 rounded-lg px-3 py-2">{err}</div>
          : <div className="flex-1 hidden sm:block text-[12.5px] text-slate-400">{supList.length ? `${supList.length} tedarikçi · ${items.length} kalem` : 'Tedarikçi atayınca kaydedebilirsiniz'}</div>}
        <button type="button" onClick={onClose} className={`hidden sm:inline-flex h-11 px-5 rounded-xl ${ghost} text-sm font-semibold items-center`}>Vazgeç</button>
        <button type="button" onClick={save} disabled={!!busy} className={`flex-1 sm:flex-none h-11 px-6 rounded-xl ${primary} font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50`}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} {busy || (supList.length > 1 ? `${supList.length} siparişi kaydet` : 'Siparişi kaydet')}
        </button>
      </div>}>
      <datalist id={listId}>{suppliers.map(s => <option key={s} value={s} />)}</datalist>

      {/* Kimin için */}
      <Step title="Kimin için">
        <div className="flex gap-2">
          <div className="flex-1 min-w-0">
            {stock
              ? <div className={`${inp} flex items-center text-slate-400 bg-[#F8FAFC]`}>Müşterisiz · depo stoğu</div>
              : <SuggestInput<Customer> value={customer} onChange={v => { setCustomer(v); if (quoteId) { setQuoteId(null); setItems([]); setSkipped([]); } }} onPick={c => setCustomer(c.name)} suggestions={custSuggest} getKey={c => c.id}
                  placeholder="Müşteri adı yazın, listeden seçin" inputClassName={inp} autoFocus
                  renderItem={c => <span className="flex justify-between gap-2 text-sm"><span className="font-semibold text-slate-800 truncate">{c.name}</span><span className="text-xs text-slate-500">{c.city}</span></span>} />}
          </div>
          <button type="button" onClick={() => { setStock(v => !v); setQuoteId(null); }} aria-pressed={stock}
            className={`h-10 px-3.5 rounded-xl border text-[13px] font-semibold whitespace-nowrap ${stock ? 'bg-sky-50 border-sky-200 text-sky-800' : 'bg-white border-[#E3E9F1] text-slate-500'}`}>Stok için</button>
        </div>
        {!stock && cMatch && <p className="text-[12px] text-emerald-600 mt-1.5">✓ {cMatch.name}{cMatch.city ? ` · ${cMatch.city}` : ''}</p>}
        {!stock && customer.trim() && !cMatch && !custSuggest.length && <p className="text-[12px] text-amber-600 mt-1.5">Carilerde bu ad yok; listeden seçin.</p>}
        {custQuotes.length > 0 && (
          <div className="mt-3">
            <div className="text-[12.5px] text-slate-500 mb-1.5">Onaylı teklif seçin, kalemler gelsin</div>
            <div className="flex flex-wrap gap-1.5">
              {custQuotes.map(x => {
                const n = orders.filter(o => o.quoteId === x.id && o.status !== 'iptal').length;
                return (
                  <button key={x.id} type="button" onClick={() => pickQuote(x)}
                    className={`h-8 px-3 rounded-lg border text-[12.5px] font-medium ${quoteId === x.id ? 'bg-sky-50 border-sky-200 text-sky-800' : 'bg-white border-[#E3E9F1] text-slate-600 hover:bg-slate-50'}`}>
                    {quoteNo(x)} <span className="text-slate-400">· {x.items.length} kalem{n ? ` · ${n} sipariş var` : ''}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </Step>

      {/* Kalemler */}
      <Step title="Kalemler" right={items.length > 0 ? <span className="hidden sm:inline text-[12px] text-slate-400">İşaretleyip toplu tedarikçi atayabilirsiniz</span> : undefined}>
        <div className={`${card} overflow-hidden`}>
          {items.length > 0 && (
            <>
              <div className="flex flex-col sm:flex-row gap-2 p-2.5 bg-[#F8FAFC] border-b border-[#EEF2F7]">
                <input list={listId} value={bulk} onChange={e => setBulk(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); applyBulk(); } }}
                  placeholder="Tedarikçi yazın ya da seçin" className={`${inp} h-9 sm:flex-1`} />
                <button type="button" onClick={applyBulk} disabled={!bulk.trim()}
                  className="h-9 px-4 rounded-xl bg-sky-50 text-sky-700 border border-sky-100 text-[13px] font-semibold whitespace-nowrap hover:bg-sky-100 disabled:opacity-40">{pickedOrEmpty}</button>
              </div>
              <div className="hidden sm:grid grid-cols-[22px_110px_1fr_60px_56px_160px_26px] gap-1.5 px-3 py-2 text-[12px] text-slate-400 items-center">
                <input type="checkbox" checked={picked.length === items.length} onChange={e => setItems(l => l.map(i => ({ ...i, pick: e.target.checked })))} aria-label="Tümünü seç" />
                <span>Kod</span><span>Malzeme</span><span className="text-right">Adet</span><span>Birim</span><span>Tedarikçi</span><span />
              </div>
            </>
          )}
          {items.map(i => (
            <div key={i.id} className={`grid grid-cols-[22px_1fr_60px_26px] sm:grid-cols-[22px_110px_1fr_60px_56px_160px_26px] gap-1.5 px-3 py-1.5 border-t border-[#F1F4F8] items-center ${i.pick ? 'bg-sky-50/50' : ''}`}>
              <input type="checkbox" checked={i.pick} onChange={e => setItem(i.id, { pick: e.target.checked })} aria-label="Seç" />
              <MatCell className="hidden sm:block" field="code" i={i} set={p => setItem(i.id, p)} />
              <MatCell field="name" i={i} set={p => setItem(i.id, p)} />
              <input inputMode="decimal" value={i.qty ? String(i.qty) : ''} onChange={e => setItem(i.id, { qty: parseNum(e.target.value) })} className="h-8 px-2 rounded-lg border border-[#E3E9F1] text-[13px] text-right tabular-nums min-w-0" />
              <input value={i.unit} onChange={e => setItem(i.id, { unit: e.target.value })} className="hidden sm:block h-8 px-2 rounded-lg border border-[#E3E9F1] text-[12.5px] text-slate-600 min-w-0" />
              <input list={listId} value={i.supplier} onChange={e => setItem(i.id, { supplier: e.target.value })} placeholder="Tedarikçi"
                className={`hidden sm:block h-8 px-2 rounded-lg border text-[12.5px] min-w-0 ${i.supplier.trim() ? 'border-sky-100 bg-sky-50/60 text-slate-700' : 'border-amber-200 bg-amber-50/50'}`} />
              <button type="button" title="Kaldır" onClick={() => setItems(l => l.filter(x => x.id !== i.id))} className="w-6 h-7 rounded-lg text-slate-300 hover:text-rose-500 flex items-center justify-center"><X className="w-4 h-4" /></button>
              {/* Telefonda kod ve tedarikçi satırın altında */}
              <div className="sm:hidden col-start-2 col-span-2 grid grid-cols-[96px_1fr] gap-1.5">
                <MatCell field="code" i={i} set={p => setItem(i.id, p)} />
                <input list={listId} value={i.supplier} onChange={e => setItem(i.id, { supplier: e.target.value })} placeholder="Tedarikçi"
                  className={`h-8 px-2 rounded-lg border text-[12.5px] min-w-0 ${i.supplier.trim() ? 'border-sky-100 bg-sky-50/60' : 'border-amber-200 bg-amber-50/50'}`} />
              </div>
            </div>
          ))}
          {items.length === 0 && (
            <div className="p-3">
              <input list={listId} value={bulk} onChange={e => setBulk(e.target.value)} placeholder="Tedarikçi *" className={inp} />
              <p className="text-[12px] text-slate-400 mt-1.5">Onaylı teklif seçerseniz kalemler kendiliğinden gelir; seçmeden de kalem ekleyebilirsiniz.</p>
            </div>
          )}
          <button type="button" onClick={() => setItems(l => [...l, { id: uid(), name: '', qty: 1, unit: 'Adet', received: 0, supplier: bulk.trim(), pick: false }])}
            className="w-full px-3 py-2.5 border-t border-[#F1F4F8] text-[13px] font-medium text-sky-700 text-left hover:bg-[#F8FAFC] inline-flex items-center gap-1"><Plus className="w-4 h-4" /> Kalem ekle</button>
        </div>
        {skipped.length > 0 && (
          <div className="mt-2 rounded-xl bg-amber-50/70 px-3 py-2 text-[12.5px] text-amber-800 flex items-start gap-2">
            <span className="flex-1">Bu tekliften <b>{skipped.length} kalemin</b> siparişi zaten verilmiş ({[...new Set(skipped.map(i => i.supplier))].join(', ')}); listeye eklenmedi.</span>
            <button type="button" onClick={() => { setItems(l => [...l, ...skipped.map(i => ({ ...i, supplier: '' }))]); setSkipped([]); }} className="font-semibold text-sky-700 whitespace-nowrap">Yine de ekle</button>
          </div>
        )}
      </Step>

      {/* Tedarikçi başına: sevk, termin, sipariş no, tutar */}
      {supList.length > 0 && (
        <Step title={supList.length > 1 ? `Tedarikçi siparişleri (${supList.length})` : 'Tedarikçi siparişi'}>
          <div className="space-y-2.5">
            {supList.map(g => {
              const d = grp(g.key);
              return (
                <div key={g.key} className={`${card} p-3.5 space-y-3`}>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-slate-800">{g.name}</span>
                    {g.items.length > 0 && <span className="text-[12px] text-slate-400">{g.items.length} kalem</span>}
                    <span className="flex-1" />
                    {!stock && <ShipToggle value={d.direct} onChange={v => setGrp(g.key, { direct: v })} />}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div><label className={lbl}>Termin</label><DateInput value={d.due} onChange={v => setGrp(g.key, { due: v })} className={inp} /></div>
                    <div><label className={lbl}>Sipariş no</label><input value={d.orderNo} onChange={e => setGrp(g.key, { orderNo: e.target.value })} placeholder="Proforma / no" className={inp} /></div>
                    <CostInputs costs={d.costs} onChange={c => setGrp(g.key, { costs: c })} />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <DueChips base={orderDate || today} value={d.due} onPick={v => setGrp(g.key, { due: v })} />
                    {d.due
                      ? <label className="inline-flex items-center gap-1.5 text-[12.5px] text-slate-500"><input type="checkbox" checked={d.confirmed} onChange={e => setGrp(g.key, { confirmed: e.target.checked })} />Tedarikçi teyit etti</label>
                      : <span className="text-[12px] text-violet-500">Termin yoksa "Onay bekliyor" olarak açılır</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </Step>
      )}

      {/* Takip: varsayılanlar tek satırda, istenirse açılır */}
      <Step title="Takip">
        {!moreOpen ? (
          <button type="button" onClick={() => setMoreOpen(true)} className="w-full text-left rounded-xl bg-[#F8FAFC] px-3.5 py-2.5 flex items-center gap-2 hover:bg-[#F1F5F9]">
            <span className="flex-1 text-[13px] text-slate-500">
              Tarih <b className="font-semibold text-slate-700">{orderDate === today ? 'bugün' : fmt(orderDate)}</b> · Veren <b className="font-semibold text-slate-700">{by === meId ? 'Ben' : people.find(p => p.id === by)?.fullName || '—'}</b> · Takip <b className="font-semibold text-slate-700">{to === meId ? 'Ben' : people.find(p => p.id === to)?.fullName || '—'}</b>
            </span>
            <span className="text-[12.5px] font-medium text-sky-700 inline-flex items-center gap-1"><Pencil className="w-3.5 h-3.5" />Değiştir</span>
          </button>
        ) : (
          <div className="grid sm:grid-cols-[170px_1fr_1fr] gap-3 items-start">
            <div><label className={lbl}>Sipariş tarihi</label><DateInput value={orderDate} onChange={setOrderDate} className={inp} /></div>
            <div><label className={lbl}>Siparişi veren</label><PeoplePick people={people} meId={meId} value={by} onChange={setBy} /></div>
            <div><label className={lbl}>Takip eden (sabah hatırlatma alır)</label><PeoplePick people={people} meId={meId} value={to} onChange={setTo} /></div>
          </div>
        )}
        <input value={note} onChange={e => setNote(e.target.value)} placeholder="Not (ör. sevk adresi, şantiye teslim, nakliye bizde)" className={`${inp} mt-2.5`} />
      </Step>
    </Shell>
  );
};

/** Tutar + Nakliye: tutar ve para birimi tek kutuda (costs dizisine yazılır) */
const CostInputs: React.FC<{ costs: PoCost[]; onChange: (c: PoCost[]) => void }> = ({ costs, onChange }) => {
  const [text, setText] = useState<Record<string, string>>({});
  const get = (l: string) => costs.find(c => c.label === l);
  const set = (l: string, p: Partial<PoCost>) => {
    const c = get(l);
    onChange(c ? costs.map(x => (x === c ? { ...x, ...p } : x)) : [...costs, { id: uid(), label: l, amount: 0, currency: costs[0]?.currency || 'TRY', ...p }]);
  };
  return (
    <>
      {COST_LABELS.map(l => {
        const c = get(l);
        return (
          <div key={l}>
            <label className={lbl}>{l === 'Ürün bedeli' ? 'Tutar (KDV hariç)' : l}</label>
            <div className="flex h-10 rounded-xl border border-[#E3E9F1] bg-white overflow-hidden focus-within:ring-2 focus-within:ring-sky-100 focus-within:border-sky-300">
              <input inputMode="decimal" value={text[l] ?? (c?.amount ? trMoney(c.amount) : '')} placeholder="0,00"
                onChange={e => { setText(t => ({ ...t, [l]: e.target.value })); set(l, { amount: parseNum(e.target.value) }); }}
                onBlur={() => setText(t => { const n = { ...t }; delete n[l]; return n; })}
                className="flex-1 min-w-0 px-3 text-sm text-right tabular-nums outline-none" />
              <select value={c?.currency || costs[0]?.currency || 'TRY'} onChange={e => set(l, { currency: e.target.value as PoCurrency })}
                className="px-1.5 bg-[#F8FAFC] border-l border-[#EEF2F7] text-[12.5px] text-slate-500 outline-none">
                {(['TRY', 'USD', 'EUR'] as const).map(x => <option key={x} value={x}>{CUR[x]}</option>)}
              </select>
            </div>
          </div>
        );
      })}
    </>
  );
};

/** Form bölümü: sade başlık */
const Step: React.FC<{ title: string; right?: React.ReactNode; children: React.ReactNode }> = ({ title, right, children }) => (
  <section>
    <div className="flex items-baseline justify-between gap-2 mb-2">
      <h4 className="text-[14px] font-semibold text-slate-700">{title}</h4>
      {right}
    </div>
    {children}
  </section>
);

/* ---------- sipariş detayı ---------- */

/** Aşama çubuğu: Onay bekliyor → Onaylandı → Yolda → Teslim alındı → Faturalandı */
const StageSteps: React.FC<{ o: PurchaseOrder }> = ({ o }) => {
  const st = stageOf(o);
  const idx = st === 'iptal' ? -1 : STAGES.findIndex(x => x.key === st);
  return (
    <ol className="grid grid-cols-5 gap-1">
      {STAGES.map((x, i) => {
        const done = idx > i || st === 'tamam', cur = idx === i && st !== 'tamam';
        const label = x.key === 'fatura' && o.shipDirect ? 'Teslim edildi' : x.label;
        return (
          <li key={x.key} className="min-w-0">
            <span className={`block h-1.5 rounded-full ${done ? 'bg-emerald-300' : cur ? 'bg-sky-400' : 'bg-slate-200'}`} />
            <span className={`block mt-1 text-[10.5px] sm:text-[11.5px] leading-tight font-semibold ${done ? 'text-emerald-700' : cur ? 'text-sky-700' : 'text-slate-400'}`}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
};

/** wa.me için telefon: 0532… / 532… / +90 532… → 90532… */
const waPhone = (p?: string) => {
  const d = (p || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('90') && d.length === 12) return d;
  if (d.startsWith('0') && d.length === 11) return `9${d}`;
  if (d.length === 10) return `90${d}`;
  return d;
};
/** Tedarikçiye gidecek sipariş metni */
const orderText = (o: PurchaseOrder, contact?: string) => [
  `Merhaba${contact ? ` ${contact}` : ''},`,
  `Enyap Isı sipariş${o.orderNo ? ` (No ${o.orderNo})` : ''}:`,
  ...o.items.map(i => `• ${i.code ? `${i.code} ` : ''}${i.name} — ${i.qty} ${i.unit}`),
  `Teslim: ${o.shipDirect ? `müşterimize direkt sevk${o.customerName ? ` (${o.customerName})` : ''}` : 'depomuza'}`,
  o.dueDate ? `İstenen termin: ${fmt(o.dueDate)}` : '',
  o.note ? `Not: ${o.note}` : '',
  'Siparişi ve termini teyit eder misiniz? Teşekkürler.',
].filter(Boolean).join('\n');

const ISSUE: [ReceiptIssue, string][] = [['yok', 'Sorun yok'], ['eksik', 'Eksik geldi'], ['hasarli', 'Hasarlı geldi']];
type Panel = 'confirm' | 'receive' | 'invoice' | 'due' | null;

const OrderDetail: React.FC<{
  o: PurchaseOrder; orders: PurchaseOrder[]; onOpenOrder: (id: string) => void; quotes: Quote[]; people: PoPerson[]; names: Map<string, string>; meId: string; canEdit: boolean; canDelete: boolean;
  suppliers: PoSupplier[]; onSupplierSaved: (s: PoSupplier) => void; rates: { USD: number; EUR: number };
  onSaved: (o: PurchaseOrder) => void; onOpenQuote?: (id: string) => void; onClose: () => void;
}> = ({ o, orders, onOpenOrder, quotes, people, names, meId, canEdit, canDelete, suppliers, onSupplierSaved, rates, onSaved, onOpenQuote, onClose }) => {
  const [items, setItems] = useState<PoItem[]>(o.items);
  // Eski kayıtta yalnız "Tutar" varsa ürün bedeli olarak gösterilir
  const initCosts = (): PoCost[] => (o.costs.length ? o.costs : o.amount ? [{ id: 'amount', label: 'Ürün bedeli', amount: o.amount, currency: o.currency }] : []);
  const [costs, setCosts] = useState<PoCost[]>(initCosts);
  useEffect(() => { setItems(o.items); setCosts(initCosts()); }, [o.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const [panel, setPanel] = useState<Panel>(null);
  const [newDue, setNewDue] = useState(o.dueDate || '');
  const [reason, setReason] = useState('');
  const [recBy, setRecBy] = useState(meId);
  const [waybill, setWaybill] = useState(o.receipt?.waybillNo || '');
  const [issue, setIssue] = useState<ReceiptIssue>(o.receipt?.issue || 'yok');
  const [issueNote, setIssueNote] = useState(o.receipt?.issueNote || '');
  const [invNo, setInvNo] = useState(o.invoiceNo || '');
  const [invDate, setInvDate] = useState(o.invoiceDate || todayIso());
  const [mikro, setMikro] = useState(o.mikroDone);
  const [follow, setFollow] = useState('');
  const [editNote, setEditNote] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const today = todayIso();
  const d = daysLeft(o.dueDate, today);
  const open = isOpenPo(o);
  const st = stageOf(o);
  const tone = LANE_TONE[open ? laneOf(o, today) : 'later'];
  const quote = o.quoteId ? quotes.find(x => x.id === o.quoteId) : undefined;
  const card = suppliers.find(s => supplierKey(s.name) === supplierKey(o.supplierName));
  // Aynı teklifin başka tedarikçilere verilen siparişleri
  const siblings = o.quoteId ? orders.filter(x => x.quoteId === o.quoteId && x.id !== o.id) : [];
  const costsChanged = JSON.stringify(costs.filter(c => c.amount > 0)) !== JSON.stringify(initCosts().filter(c => c.amount > 0));
  const me = names.get(meId) || undefined;

  const run = async (msg: string, p: Parameters<typeof patchPurchase>[1]) => {
    setErr(''); setBusy(msg);
    try { onSaved(await patchPurchase(o.id, p)); return true; } catch (e) { setErr((e as Error)?.message || 'Olmadı'); return false; } finally { setBusy(''); }
  };
  const confirmOrder = () => {
    if (!newDue) { setErr('Tedarikçinin verdiği termini girin.'); return; }
    const p: Parameters<typeof patchPurchase>[1] = { confirmedAt: new Date().toISOString(), dueDate: newDue };
    if (o.dueDate && newDue !== o.dueDate) p.dueHistory = [...o.dueHistory, { from: o.dueDate, to: newDue, reason: 'Tedarikçi teyidi', at: new Date().toISOString(), by: me }];
    run('Kaydediliyor…', p).then(ok => ok && setPanel(null));
  };
  const saveReceipt = () => {
    const all = items.length === 0 || items.every(i => (i.received || 0) >= i.qty);
    const any = items.some(i => (i.received || 0) > 0);
    run('Kaydediliyor…', {
      items, status: all ? 'geldi' : any ? 'kismi' : o.status,
      receipt: { by: recBy, at: new Date().toISOString(), waybillNo: waybill.trim() || undefined, issue, issueNote: issue !== 'yok' ? issueNote.trim() || undefined : undefined },
    }).then(ok => ok && setPanel(null));
  };
  const saveInvoice = () => {
    if (!invNo.trim()) { setErr('Fatura no girin.'); return; }
    run('Kaydediliyor…', { invoiceNo: invNo, invoiceDate: invDate, mikroDone: mikro }).then(ok => ok && setPanel(null));
  };
  const moveDue = () => {
    if (!newDue || newDue === o.dueDate) { setPanel(null); return; }
    const h: DueChange = { from: o.dueDate || null, to: newDue, reason: reason.trim() || undefined, at: new Date().toISOString(), by: me };
    run('Termin değişiyor…', { dueDate: newDue, dueHistory: [...o.dueHistory, h] }).then(ok => { if (ok) { setPanel(null); setReason(''); } });
  };
  const addFollow = () => {
    const t = follow.trim();
    if (!t) return;
    const n: FollowNote = { at: new Date().toISOString(), by: me, text: t };
    run('Kaydediliyor…', { followLog: [...o.followLog, n] }).then(ok => ok && setFollow(''));
  };
  const send = async () => {
    const text = orderText(o, card?.contact);
    const ph = waPhone(card?.phone);
    if (ph) { window.open(`https://wa.me/${ph}?text=${encodeURIComponent(text)}`, '_blank'); return; }
    if (navigator.share) { navigator.share({ text }).catch(() => undefined); return; }
    await navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(true); setTimeout(() => setCopied(false), 2000);
  };

  // Satış / alış / kâr (KDV hariç, teklif kalem fiyatlarından; döviz bugünkü kurla)
  const sale = saleOf(o, quote, rates);
  const buy = costTl({ costs: costs.filter(c => c.amount > 0), amount: null, currency: o.currency }, rates);

  // Geçmiş: sipariş, onay, yola çıkış, termin değişiklikleri, teslim, fatura ve takip notları tek zaman çizelgesinde
  const events = useMemo(() => {
    const ev: { at: string; tone: string; text: React.ReactNode; by?: string }[] = [];
    ev.push({ at: o.createdAt, tone: 'bg-slate-400', text: `Sipariş verildi${o.orderNo ? ` · No ${o.orderNo}` : ''}`, by: names.get(o.orderedBy || o.createdBy || '') });
    if (o.confirmedAt) ev.push({ at: o.confirmedAt, tone: 'bg-sky-400', text: `Tedarikçi onayladı${o.dueDate ? ` · termin ${fmt(o.dueDate)}` : ''}` });
    if (o.shippedAt) ev.push({ at: o.shippedAt, tone: 'bg-teal-500', text: 'Yola çıktı' });
    o.dueHistory.forEach(h => ev.push({ at: h.at, tone: 'bg-amber-400', by: h.by, text: <><span className="line-through text-slate-500">{fmt(h.from)}</span> → <b>{fmt(h.to)}</b>{h.reason ? ` · ${h.reason}` : ''}</> }));
    if (o.receipt) ev.push({ at: o.receipt.at, tone: o.receipt.issue && o.receipt.issue !== 'yok' ? 'bg-rose-500' : 'bg-emerald-300', by: names.get(o.receipt.by || ''),
      text: `${o.shipDirect ? 'Teslim edildi' : 'Teslim alındı'}${o.receipt.waybillNo ? ` · irsaliye ${o.receipt.waybillNo}` : ''}${o.receipt.issue && o.receipt.issue !== 'yok' ? ` · ${ISSUE.find(x => x[0] === o.receipt!.issue)![1]}${o.receipt.issueNote ? `: ${o.receipt.issueNote}` : ''}` : ''}` });
    if (o.invoiceNo) ev.push({ at: o.invoiceDate ? `${o.invoiceDate}T12:00:00` : o.updatedAt, tone: 'bg-violet-500', text: `Fatura ${o.invoiceNo}${o.mikroDone ? ' · Mikro\'ya işlendi' : ''}` });
    o.followLog.forEach(n => ev.push({ at: n.at, tone: 'bg-sky-400', by: n.by, text: n.text }));
    return ev.sort((a, b) => b.at.localeCompare(a.at));
  }, [o, names]);

  const btn = 'h-10 px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50';
  return (
    <Shell title={o.supplierName} sub={[o.customerName ? `→ ${o.customerName}` : 'Stok', o.shipDirect && 'Fabrikadan direkt sevk', o.orderNo && `No ${o.orderNo}`].filter(Boolean).join(' · ')} onClose={onClose}>
      {/* Termin kutusu */}
      <div className={`rounded-2xl border p-3.5 flex items-center gap-3 ${open ? tone.soft : o.status === 'geldi' ? 'bg-emerald-50 border-emerald-300/25' : 'bg-slate-50 border-slate-200'}`}>
        <span className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${open ? tone.chip : o.status === 'geldi' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-400 text-white'}`}>
          {o.status === 'geldi' ? <PackageCheck className="w-6 h-6" /> : <AlarmClock className="w-6 h-6" />}
        </span>
        <div className="flex-1 min-w-0">
          <div className={`text-lg font-semibold ${open ? tone.text : 'text-slate-800'}`}>{open ? leftText(d) : stageLabel(o)}</div>
          <div className="text-xs text-slate-600">
            Sipariş {fmt(o.orderDate)} · Termin <b>{fmt(o.dueDate)}</b>{o.deliveredAt ? ` · ${o.shipDirect ? 'Teslim' : 'Geldi'} ${fmt(o.deliveredAt)}` : ''}
          </div>
        </div>
        {canEdit && open && st !== 'onay' && <button type="button" onClick={() => { setNewDue(o.dueDate || ''); setPanel(panel === 'due' ? null : 'due'); }} className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-[13px] font-semibold text-slate-600 shrink-0">Termin değişti</button>}
      </div>

      {/* Aşama + sıradaki iş */}
      <div className="rounded-2xl border border-[#E2EAF3] p-3 space-y-3">
        <StageSteps o={o} />
        {canEdit && st !== 'iptal' && (
          <div className="flex flex-wrap gap-2">
            {st === 'onay' && <button type="button" onClick={() => { setNewDue(o.dueDate || ''); setPanel(panel === 'confirm' ? null : 'confirm'); }} className={`${btn} flex-1 bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-100`}><CheckCircle2 className="w-4 h-4" /> Tedarikçi onayladı</button>}
            {st === 'onaylandi' && <button type="button" disabled={!!busy} onClick={() => run('Kaydediliyor…', { shippedAt: new Date().toISOString() })} className={`${btn} flex-1 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-100`}><Truck className="w-4 h-4" /> Yola çıktı</button>}
            {open && <button type="button" onClick={() => setPanel(panel === 'receive' ? null : 'receive')} className={`${btn} flex-1 ${st === 'yolda' ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200' : 'bg-white border border-emerald-100 text-emerald-700 hover:bg-emerald-50'}`}><PackageCheck className="w-4 h-4" /> {o.shipDirect ? 'Teslim edildi' : 'Teslim al'}</button>}
            {(st === 'fatura' || st === 'tamam') && <button type="button" onClick={() => setPanel(panel === 'invoice' ? null : 'invoice')} className={`${btn} flex-1 ${st === 'fatura' ? 'bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-100' : 'bg-white border border-[#E3E9F1] text-slate-600'}`}><FileText className="w-4 h-4" /> {st === 'fatura' ? 'Fatura geldi' : `Fatura ${o.invoiceNo}${o.mikroDone ? ' · Mikro ✓' : ' · Mikro\'ya işlenmedi'}`}</button>}
          </div>
        )}

        {panel === 'confirm' && (
          <div className="rounded-xl bg-indigo-50/60 border border-indigo-100 p-3 space-y-2">
            <label className={lbl}>Tedarikçinin verdiği termin</label>
            <DateInput value={newDue} onChange={setNewDue} className={inp} />
            <DueChips base={today} value={newDue} onPick={setNewDue} />
            <button type="button" onClick={confirmOrder} disabled={!!busy} className={`${btn} w-full ${primary}`}>Onayı kaydet</button>
          </div>
        )}
        {panel === 'due' && (
          <div className="rounded-xl bg-amber-50/60 border border-amber-100 p-3 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div><label className={lbl}>Yeni termin</label><DateInput value={newDue} onChange={setNewDue} className={inp} /></div>
              <div><label className={lbl}>Neden</label><input value={reason} onChange={e => setReason(e.target.value)} placeholder="Ör. fabrikada stok yok" className={inp} /></div>
            </div>
            <DueChips base={today} value={newDue} onPick={setNewDue} />
            <button type="button" onClick={moveDue} disabled={!!busy} className={`${btn} w-full ${primary}`}>Termini kaydet</button>
          </div>
        )}
        {panel === 'receive' && (
          <div className="rounded-xl bg-emerald-50/50 border border-emerald-300/20 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className={lbl + ' mb-0'}>{o.shipDirect ? 'Teslim edilen adet' : 'Gelen adet'}</span>
              {items.length > 0 && <button type="button" onClick={() => setItems(items.map(i => ({ ...i, received: i.qty })))} className="text-xs font-semibold text-emerald-700">Hepsi {o.shipDirect ? 'teslim edildi' : 'geldi'}</button>}
            </div>
            <ItemsEditor items={items} onChange={setItems} receive gotLabel={o.shipDirect ? 'Teslim' : 'Gelen'} />
            <div className="grid sm:grid-cols-2 gap-2">
              <div><label className={lbl}>İrsaliye no</label><input value={waybill} onChange={e => setWaybill(e.target.value)} placeholder="İsteğe bağlı" className={inp} /></div>
              <div><label className={lbl}>{o.shipDirect ? 'Teslimi takip eden' : 'Teslim alan'}</label><PeoplePick people={people} meId={meId} value={recBy} onChange={setRecBy} /></div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ISSUE.map(([k, l]) => <button key={k} type="button" onClick={() => setIssue(k)} className={`h-8 px-3 rounded-xl border text-[12.5px] font-semibold ${issue === k ? (k === 'yok' ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-rose-50 border-rose-200 text-rose-700') : 'bg-white border-[#E3E9F1] text-slate-600'}`}>{l}</button>)}
            </div>
            {issue !== 'yok' && <input value={issueNote} onChange={e => setIssueNote(e.target.value)} placeholder="Ne eksik / ne hasarlı?" className={inp} />}
            <button type="button" onClick={saveReceipt} disabled={!!busy} className={`${btn} w-full ${primary}`}>Kaydet</button>
          </div>
        )}
        {panel === 'invoice' && (
          <div className="rounded-xl bg-violet-50/60 border border-violet-100 p-3 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div><label className={lbl}>Fatura no</label><input value={invNo} onChange={e => setInvNo(e.target.value)} className={inp} /></div>
              <div><label className={lbl}>Fatura tarihi</label><DateInput value={invDate} onChange={setInvDate} className={inp} /></div>
            </div>
            <label className="flex items-center gap-2 text-[13px] font-semibold text-slate-700"><input type="checkbox" checked={mikro} onChange={e => setMikro(e.target.checked)} />Mikro'ya işlendi</label>
            <button type="button" onClick={saveInvoice} disabled={!!busy} className={`${btn} w-full ${primary}`}>Faturayı kaydet</button>
          </div>
        )}
      </div>

      {/* Kalemler */}
      {panel !== 'receive' && (
        <div>
          <span className={lbl}>Kalemler · {o.shipDirect ? 'teslim edilen' : 'gelen'}</span>
          <ItemsEditor items={o.items} onChange={() => undefined} receive readOnly gotLabel={o.shipDirect ? 'Teslim' : 'Gelen'} />
        </div>
      )}

      {/* Tedarikçi kartı + siparişi gönder */}
      <SupplierCard name={o.supplierName} card={card} canEdit={canEdit} onSaved={onSupplierSaved}
        action={<button type="button" onClick={send} className={`${btn} w-full sm:w-auto bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-100`}>{copied ? <><Copy className="w-4 h-4" /> Kopyalandı</> : <><Send className="w-4 h-4" /> Siparişi gönder</>}</button>} />

      {/* Tutar ve kâr */}
      <div>
        <label className={lbl}>Tutar (alış)</label>
        <CostsEditor costs={costs} onChange={setCosts} readOnly={!canEdit} />
        {canEdit && costsChanged && (
          <button type="button" onClick={() => run('Kaydediliyor…', { costs: costs.filter(c => c.amount > 0), amount: null })} disabled={!!busy}
            className={`${btn} mt-2 w-full ${primary}`}>Tutarı kaydet</button>
        )}
        {sale && (
          <div className="mt-2 grid grid-cols-3 gap-2">
            <Info k="Satış (tekliften)" v={`${trMoney(sale.tl)} TL`} />
            <Info k="Alış" v={buy ? `${trMoney(buy)} TL` : '—'} />
            <Info k="Kâr" v={buy ? <span className={sale.tl - buy >= 0 ? 'text-emerald-700' : 'text-rose-600'}>{trMoney(sale.tl - buy)} TL · %{Math.round(((sale.tl - buy) / (sale.tl || 1)) * 100)}</span> : 'Tutar girilince'} />
          </div>
        )}
        {sale && <p className="mt-1 text-[11px] text-slate-500">KDV hariç; satış teklifin kalem fiyatlarından{sale.matched < o.items.length ? ` (${o.items.length - sale.matched} kalem teklifte bulunamadı)` : ''}; döviz bugünkü kurla.</p>}
      </div>

      {/* Bilgiler */}
      <div className="grid grid-cols-2 gap-2 text-[13px]">
        <Info k="Sevk şekli" v={o.shipDirect ? 'Fabrikadan müşteriye direkt' : 'Depomuza gelecek'} />
        <Info k="Teklif" v={quote ? <button type="button" onClick={() => { onClose(); onOpenQuote?.(quote.id); }} className="font-semibold text-sky-700 underline">{quoteNo(quote)}</button> : '—'} />
        {!(canEdit && open) && <Info k="Siparişi veren" v={names.get(o.orderedBy || '') || '—'} />}
        {!(canEdit && open) && <Info k="Takip eden" v={names.get(o.assignedTo || '') || '—'} />}
      </div>

      {canEdit && open && (
        <div className="grid sm:grid-cols-2 gap-3">
          <div><label className={lbl}>Siparişi veren</label><PeoplePick people={people} meId={meId} value={o.orderedBy || ''} onChange={v => run('Kaydediliyor…', { orderedBy: v })} /></div>
          <div><label className={lbl}>Takip eden</label><PeoplePick people={people} meId={meId} value={o.assignedTo || ''} onChange={v => run('Kaydediliyor…', { assignedTo: v })} /></div>
        </div>
      )}
      {canEdit && open && (
        <div><label className={lbl}>Sevk şekli</label><ShipPick value={o.shipDirect} onChange={v => { if (v !== o.shipDirect) run('Kaydediliyor…', { shipDirect: v }); }} /></div>
      )}

      <Docs o={o} canEdit={canEdit} onSaved={onSaved} onError={setErr} />

      {siblings.length > 0 && (
        <div>
          <label className={lbl}>Bu teklifin diğer siparişleri</label>
          <div className="rounded-2xl border border-[#E2EAF3] divide-y divide-[#EEF3F9] overflow-hidden">
            {siblings.map(x => (
              <button key={x.id} type="button" onClick={() => onOpenOrder(x.id)} className="w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-[#F8FAFC]">
                <Truck className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                <span className="font-semibold text-slate-800 truncate">{x.supplierName}</span>
                <span className="text-xs text-slate-500 truncate flex-1">{x.items.length} kalem · termin {fmt(x.dueDate)}</span>
                <StageTag o={x} />
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <label className={lbl}>Not</label>
        {editNote == null
          ? <button type="button" disabled={!canEdit} onClick={() => setEditNote(o.note || '')} className="w-full text-left min-h-10 px-3 py-2 rounded-xl border border-dashed border-slate-200 text-[13px] text-slate-700">{o.note || <span className="text-slate-400">Not ekle…</span>}</button>
          : <div className="flex gap-2"><input autoFocus value={editNote} onChange={e => setEditNote(e.target.value)} className={inp} />
              <button type="button" onClick={() => run('Kaydediliyor…', { note: editNote }).then(() => setEditNote(null))} className="h-10 px-4 rounded-xl bg-[#3B82C4] text-white text-sm font-semibold">Kaydet</button></div>}
      </div>

      {/* Geçmiş + takip notu */}
      <div>
        <label className={lbl}>Geçmiş ve takip notları</label>
        {canEdit && (
          <div className="flex gap-2 mb-3">
            <input value={follow} onChange={e => setFollow(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addFollow(); } }}
              placeholder="Ör. Aradım, cuma çıkacak dedi" className={inp} />
            <button type="button" onClick={addFollow} disabled={!follow.trim() || !!busy} className={`h-10 px-4 rounded-xl ${primary} text-sm font-semibold whitespace-nowrap disabled:opacity-40`}>Not ekle</button>
          </div>
        )}
        <ol className="relative border-l-2 border-[#E2EAF3] ml-2 space-y-2.5">
          {events.map((h, i) => (
            <li key={i} className="pl-4 relative">
              <span className={`absolute -left-[7px] top-1 w-3 h-3 rounded-full border-2 border-white ${h.tone}`} />
              <div className="text-[13px] text-slate-800">{h.text}</div>
              <div className="text-[11px] text-slate-500">{fmt(h.at)}{h.by ? ` · ${h.by}` : ''}</div>
            </li>
          ))}
        </ol>
      </div>

      {err && <div className="text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
      {busy && <div className="text-xs text-slate-500 inline-flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {busy}</div>}

      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {open && <button type="button" onClick={() => { if (confirm('Sipariş iptal edilsin mi?')) run('Kaydediliyor…', { status: 'iptal' }); }} className="h-10 px-4 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600">İptal et</button>}
          {!open && <button type="button" onClick={() => run('Kaydediliyor…', { status: o.items.some(i => i.received > 0) && o.status === 'geldi' ? 'kismi' : 'acik' })} className="h-10 px-4 rounded-xl border border-slate-200 text-sm font-semibold text-sky-700">Yeniden aç</button>}
          {canDelete && <button type="button" onClick={() => { if (confirm(`${o.supplierName} siparişi silinsin mi?`)) { setBusy('Siliniyor…'); removePurchase(o.id).then(r => { onSaved(r); onClose(); }, e => { setErr((e as Error)?.message || 'Silinemedi'); setBusy(''); }); } }}
            className="ml-auto h-10 px-3 text-xs font-semibold text-rose-700 inline-flex items-center gap-1"><Trash2 className="w-3.5 h-3.5" /> Sil</button>}
        </div>
      )}
    </Shell>
  );
};

/** Tedarikçi kartı: telefon, yetkili; ara / WhatsApp / düzenle */
const SupplierCard: React.FC<{ name: string; card?: PoSupplier; canEdit: boolean; onSaved: (s: PoSupplier) => void; action: React.ReactNode }> = ({ name, card, canEdit, onSaved, action }) => {
  const [edit, setEdit] = useState<PoSupplier | null>(null);
  const [busy, setBusy] = useState(false);
  const ph = waPhone(card?.phone);
  if (edit) {
    return (
      <div className="rounded-2xl border border-[#E2EAF3] p-3 space-y-2">
        <div className={lbl + ' mb-0'}>Tedarikçi kartı</div>
        <div className="grid sm:grid-cols-2 gap-2">
          <input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} placeholder="Firma adı" className={inp} />
          <input value={edit.contact || ''} onChange={e => setEdit({ ...edit, contact: e.target.value })} placeholder="Yetkili (ör. Ahmet Bey)" className={inp} />
          <input value={edit.phone || ''} onChange={e => setEdit({ ...edit, phone: e.target.value })} inputMode="tel" placeholder="Telefon" className={inp} />
          <input value={edit.email || ''} onChange={e => setEdit({ ...edit, email: e.target.value })} inputMode="email" placeholder="E-posta" className={inp} />
        </div>
        <div className="flex gap-2">
          <button type="button" disabled={busy || !edit.name.trim()} onClick={() => { setBusy(true); savePoSupplier(edit).then(s => { onSaved(s); setEdit(null); }, e => alert((e as Error)?.message || 'Kaydedilemedi')).finally(() => setBusy(false)); }}
            className="flex-1 h-10 rounded-xl bg-[#3B82C4] text-white text-sm font-semibold disabled:opacity-50">Kaydet</button>
          <button type="button" onClick={() => setEdit(null)} className="h-10 px-4 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600">Vazgeç</button>
        </div>
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-[#E2EAF3] p-3 flex flex-wrap items-center gap-2">
      <span className="w-10 h-10 rounded-xl bg-[#EAF5FC] text-sky-700 flex items-center justify-center shrink-0"><Truck className="w-5 h-5" /></span>
      <span className="flex-1 min-w-[140px]">
        <span className="block font-semibold text-slate-800 truncate">{card?.name || name}</span>
        <span className="block text-xs text-slate-500 truncate">{[card?.contact, card?.phone].filter(Boolean).join(' · ') || 'Telefon girilmedi'}</span>
      </span>
      {ph && <a href={`tel:+${ph}`} className="h-10 w-10 rounded-xl border border-slate-200 flex items-center justify-center text-sky-700" aria-label="Ara"><Phone className="w-4 h-4" /></a>}
      {ph && <a href={`https://wa.me/${ph}`} target="_blank" rel="noreferrer" className="h-10 w-10 rounded-xl border border-slate-200 flex items-center justify-center text-[#1eb658]" aria-label="WhatsApp"><MessageCircle className="w-4 h-4" /></a>}
      {canEdit && <button type="button" onClick={() => setEdit(card || { id: '', name })} className="h-10 w-10 rounded-xl border border-slate-200 flex items-center justify-center text-slate-500" aria-label="Tedarikçi kartını düzenle"><Pencil className="w-4 h-4" /></button>}
      {action}
    </div>
  );
};

/** Belgeler: sipariş formu, proforma, irsaliye, fatura (gizli kovada; dokununca 1 saatlik bağlantı) */
const Docs: React.FC<{ o: PurchaseOrder; canEdit: boolean; onSaved: (o: PurchaseOrder) => void; onError: (e: string) => void }> = ({ o, canEdit, onSaved, onError }) => {
  const ref = React.useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<PoFileKind>('proforma');
  const [busy, setBusy] = useState(false);
  const pick = (k: PoFileKind) => { setKind(k); ref.current?.click(); };
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const added: PoFile[] = [];
      for (const f of Array.from(files)) added.push(await uploadPoFile(o.id, f, kind));
      onSaved(await patchPurchase(o.id, { files: [...o.files, ...added] }));
    } catch (e) { onError((e as Error)?.message || 'Yüklenemedi'); } finally { setBusy(false); if (ref.current) ref.current.value = ''; }
  };
  const openFile = async (f: PoFile) => {
    const w = window.open('', '_blank');
    try { const url = await poFileUrl(f.path); if (w) w.location.href = url; else window.location.href = url; } catch (e) { w?.close(); onError((e as Error)?.message || 'Açılamadı'); }
  };
  const label = (k: PoFileKind) => FILE_KINDS.find(x => x[0] === k)?.[1] || 'Belge';
  return (
    <div>
      <label className={lbl}>Belgeler</label>
      <div className="rounded-2xl border border-[#E2EAF3] overflow-hidden">
        {o.files.length === 0 && <p className="px-3 py-2.5 text-xs text-slate-500">Belge yok. Proforma, irsaliye ya da fatura fotoğrafını ekleyin.</p>}
        {o.files.map(f => (
          <button key={f.path} type="button" onClick={() => openFile(f)} className="w-full text-left px-3 py-2 flex items-center gap-2 border-b border-[#F1F4F8] last:border-0 hover:bg-[#F8FAFC]">
            <Paperclip className="w-4 h-4 text-slate-400 shrink-0" />
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#EAF5FC] text-sky-700 shrink-0">{label(f.kind)}</span>
            <span className="flex-1 min-w-0 text-[13px] text-slate-800 truncate">{f.name}</span>
            <span className="text-[11px] text-slate-500 shrink-0">{fmt(f.at)}</span>
          </button>
        ))}
        {canEdit && (
          <div className="px-2.5 py-2 bg-[#FAFCFE] flex flex-wrap items-center gap-1.5 border-t border-[#F1F4F8]">
            {busy ? <span className="text-xs text-slate-500 inline-flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Yükleniyor…</span>
              : FILE_KINDS.map(([k, l]) => <button key={k} type="button" onClick={() => pick(k)} className="h-7 px-2.5 rounded-full border border-[#E2EAF3] bg-white text-[11.5px] font-semibold text-sky-700 hover:bg-[#EAF5FC] inline-flex items-center gap-1"><Plus className="w-3 h-3" />{l}</button>)}
          </div>
        )}
      </div>
      <input ref={ref} type="file" multiple accept="image/*,application/pdf,.xlsx,.xls,.doc,.docx" className="hidden" onChange={e => upload(e.target.files)} />
    </div>
  );
};

const Info: React.FC<{ k: string; v: React.ReactNode }> = ({ k, v }) => (
  <div className="rounded-xl bg-[#F5F9FD] px-3 py-2"><div className="text-[11px] text-slate-500">{k}</div><div className="font-semibold text-slate-800 truncate">{v}</div></div>
);
