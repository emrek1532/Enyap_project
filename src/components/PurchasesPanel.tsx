import { AskItem, ChatSplit, ChatTag } from './JobChat';
import type { JobRef } from '../lib/jobChat';
import React, { createContext, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useKept } from '../lib/kept';
import { createPortal, flushSync } from 'react-dom';
import { AlarmClock, CheckCircle2, ChevronLeft, ChevronRight, Factory, MessageCircle, Paperclip, Pencil, Phone, Warehouse, Loader2, PackageCheck, Plus, Search, Trash2, Truck, X } from 'lucide-react';
import { useRates } from '../lib/rates';
import type { Customer, Quote, QuoteItem } from '../types';
import { MATERIAL_UNITS, foldTr } from '../lib/materials';
import { moveFocus } from '../lib/touchTab';
import { findCustomer } from '../lib/customers';
import { trMoney } from '../lib/num';
import { quoteNo } from '../lib/quoteRules';
import { SuggestInput } from './SuggestInput';
import { MaterialPicker } from './MaterialPicker';
import type { Material } from '../lib/materials';
import { ChoiceInput } from './ChoiceInput';
import { DateInput } from './DateInput';
import { DecimalInput } from './DecimalInput';
import { ListWait, OfflineNote, rowCls, theadCls, useWide } from './ListUI';
import { addressLine, taxLine } from '../lib/cariInfo';
import {
  DueChange, FILE_KINDS, FollowNote, LANES, Lane, PoCost, PoCurrency, PoFile, PoFileKind, PoInput, PoItem, PoPerson, PoSupplier, PurchaseOrder,
  ReceiptIssue, STAGES, Stage, costTl, costTotals, createPurchase, daysLeft, ensurePoSupplier, fetchPoSuppliers, fetchPurchaseAssignees, isOpenPo, laneOf,
  patchPurchase, poFileUrl, progressOf, removePurchase, saleOf, savePoSupplier, stageOf, supplierKey, todayIso, uploadPoFile,
  convertCur, fetchMaterialPrices, needsLateReason, lateReasonPatch, lateReasonsOf, fetchSupplierPhone,
} from '../lib/purchases';
type Rates = { USD: number; EUR: number };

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

/** Sevk şekli rozeti */
const ShipTag: React.FC<{ o: Pick<PurchaseOrder, 'shipDirect'> }> = ({ o }) => (o.shipDirect
  ? <span title="Fabrikadan müşteriye direkt sevk" className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-md font-semibold whitespace-nowrap bg-violet-50 text-violet-600"><Factory className="w-3 h-3" />Direkt</span>
  : null);

type View = 'open' | 'done' | 'cancel';

/* ---------- ana ekran ---------- */

export const PurchasesPanel: React.FC<{
  orders: PurchaseOrder[];
  /** Siparişler indi mi (inene kadar "yok" yazılmaz) */
  ready?: boolean;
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
}> = ({ orders, ready = true, customers, quotes, meId, people: given, canEdit, canDelete, onSaved, onOpenQuote, openId, onOpenedId, newRequest }) => {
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
  const [keptSuppliers, setSuppliers] = useKept<PoSupplier[]>('po-suppliers');
  const suppliers = keptSuppliers || NO_SUPPLIERS;
  useEffect(() => { fetchPoSuppliers().then(setSuppliers, () => undefined); }, []);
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
  const done = arrived.filter(match).sort((a, b) => (b.deliveredAt || '').localeCompare(a.deliveredAt || ''));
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
  const tabs: [View, string][] = [['open', ready ? `Açık (${open.length})` : 'Açık'], ['done', 'Tamamlanan'], ['cancel', 'İptal']];
  // Sipariş detayı her ekranda pencerede (geniş ekranda büyük); önceki/sonraki okları görünen sırayla gezer
  const seq = view === 'open' ? grouped.flatMap(g => g.items) : view === 'done' ? done : cancelled;
  const at = detail ? seq.findIndex(o => o.id === detail.id) : -1;
  const nav = at >= 0 ? {
    pos: `${at + 1} / ${seq.length}`,
    prev: at > 0 ? () => setDetailId(seq[at - 1].id) : undefined,
    next: at < seq.length - 1 ? () => setDetailId(seq[at + 1].id) : undefined,
  } : undefined;

  return (
    <div>
    <div className="space-y-3 min-w-0">
      {/* Araç çubuğu */}
      <div className={`bg-white rounded-2xl border border-[#E8EEF5] p-1.5 flex gap-1.5 flex-col lg:flex-row lg:items-center`}>
        <div className="flex p-1 rounded-xl bg-[#F1F4F8] shrink-0 overflow-x-auto no-scrollbar">
          {tabs.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
              className={`h-8 px-3 rounded-lg text-[13px] font-semibold whitespace-nowrap ${view === k ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{l}</button>
          ))}
        </div>
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Tedarikçi, müşteri, ürün kodu…"
            className="w-full h-9 pl-9 pr-3 rounded-xl border border-[#E3E9F1] bg-[#FAFBFD] text-sm focus:outline-none focus:ring-2 focus:ring-sky-100 focus:border-sky-200" />
        </div>
        <div className="flex gap-2">
          {view === 'open' && (
            <button type="button" onClick={() => setMine(m => !m)} aria-pressed={mine}
              className={`h-9 px-3 rounded-xl border text-[13px] font-semibold whitespace-nowrap ${mine ? 'bg-sky-50 border-sky-200 text-sky-700' : 'bg-white border-[#E3E9F1] text-slate-500'}`}>Benim takibim</button>
          )}
          {canEdit && (
            /* Verilmiş siparişler inmeden form açılmaz: siparişi verilmiş kalem yeniden gelmesin */
            <button type="button" onClick={() => setFormOpen(true)} disabled={!ready}
              className={`disabled:opacity-50 flex-1 sm:flex-none h-9 px-3.5 rounded-xl ${primary} text-sm font-semibold inline-flex items-center justify-center gap-1.5`}>
              <Plus className="w-4 h-4" /> Sipariş gir
            </button>
          )}
        </div>
      </div>

      {/* Açık siparişler: gruplara ayrılmış liste (bilgisayarda tablo, telefonda satır) */}
      {!ready && <OfflineNote />}
      {view === 'open' && (
        grouped.length === 0 ? !ready ? <ListWait /> : (
          <Empty icon={Truck} text={open.length ? 'Bu aramaya uyan sipariş yok.' : 'Açık sipariş yok. Tedarikçiye sipariş verdiğinizde "Sipariş gir" ile ekleyin; terminine göre hatırlatırız.'} />
        ) : (
          <OrderList groups={grouped} today={today} names={names} canEdit={canEdit} onOpen={setDetailId} selectedId={detailId}
            onArrived={o => quickPatch(o, { status: 'geldi', items: o.items.map(i => ({ ...i, received: i.qty })), receipt: { by: meId, at: new Date().toISOString(), issue: 'yok' } })} />
        )
      )}

      {view === 'done' && (
        <>
          {scorecard.length > 0 && (
            <div className="bg-white rounded-3xl border border-[#E8EEF5] p-3 sm:p-4">
              <div className="text-xs font-semibold text-slate-600 uppercase tracking-wider mb-2">Tedarikçi karnesi · termine uyma</div>
              <div className="flex gap-2 overflow-x-auto no-scrollbar">
                {scorecard.map(s => (
                  <div key={s.name} className="shrink-0 min-w-[150px] rounded-2xl border border-[#E2EAF3] px-3 py-2">
                    <div className="text-[13px] font-semibold text-slate-800 break-words leading-snug">{s.name}</div>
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
          <SimpleList items={done} empty={ready ? 'Tamamlanan sipariş yok.' : 'Yükleniyor…'} onOpen={setDetailId} selectedId={detailId}
            right={o => { const d = deliveredLate(o); return d == null ? null : d >= 0 ? <Tag cls="bg-emerald-50 text-emerald-700">Zamanında</Tag> : <Tag cls="bg-rose-50 text-rose-700">{-d} gün geç</Tag>; }}
            sub={o => `${o.shipDirect ? 'Müşteriye teslim' : 'Geldi'} ${fmt(o.deliveredAt)}${o.receipt?.waybillNo ? ` · irsaliye ${o.receipt.waybillNo}` : ''}`} />
        </>
      )}
      {view === 'cancel' && <SimpleList items={cancelled} empty={ready ? 'İptal edilen sipariş yok.' : 'Yükleniyor…'} onOpen={setDetailId} selectedId={detailId} sub={o => `Sipariş ${fmt(o.orderDate)}`} />}

    </div>

      {formOpen && (
        <OrderForm customers={customers} quotes={quotes} orders={orders} people={people} meId={meId} suppliers={suppliers} rates={rates}
          onClose={() => setFormOpen(false)}
          onSaved={list => { setFormOpen(false); list.forEach(onSaved); if (list.length === 1) setDetailId(list[0].id); fetchPoSuppliers().then(setSuppliers, () => undefined); }} />
      )}
      {detail && (
        <OrderDetail wide nav={nav} o={detail} orders={orders} onOpenOrder={setDetailId} quotes={quotes} people={people} names={names} meId={meId} canEdit={canEdit} canDelete={canDelete}
          suppliers={suppliers} rates={rates}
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
  tamam: 'bg-emerald-50 text-emerald-700', iptal: 'bg-slate-100 text-slate-500',
};
const stageLabel = (o: PurchaseOrder) => {
  const st = stageOf(o);
  if (st === 'tamam') return o.shipDirect ? 'Teslim edildi' : 'Teslim alındı';
  if (st === 'iptal') return 'İptal';
  return STAGES.find(x => x.key === st)!.label;
};
/** Aşama rozeti (Onay bekliyor / Onaylandı / Yolda …) */
const StageTag: React.FC<{ o: PurchaseOrder }> = ({ o }) => (<>
  <span className={`inline-flex items-center text-[11.5px] px-2 py-0.5 rounded-md font-semibold whitespace-nowrap ${STAGE_TONE[stageOf(o)]}`}>{stageLabel(o)}</span>
  {o.removeRequest && <span title={`Silme isteği: ${o.removeRequest.reason}`} className="ml-1 inline-flex items-center text-[11.5px] px-2 py-0.5 rounded-md font-semibold whitespace-nowrap bg-rose-50 text-rose-600">Silme isteği</span>}
  {needsLateReason(o) && <span className="ml-1 inline-flex items-center text-[11.5px] px-2 py-0.5 rounded-md font-semibold whitespace-nowrap bg-rose-50 text-rose-600">Sebep girilmedi</span>}
</>);

const ArrivedBtn: React.FC<{ onClick: () => void; direct?: boolean }> = ({ onClick, direct }) => (
  <button type="button" onClick={e => { e.stopPropagation(); onClick(); }} title={direct ? 'Müşteriye teslim edildi' : 'Hepsi geldi'}
    className="h-8 px-2.5 rounded-lg border border-emerald-100 bg-white text-emerald-700 text-xs font-semibold inline-flex items-center gap-1 hover:bg-emerald-50 whitespace-nowrap">
    <PackageCheck className="w-3.5 h-3.5" /> {direct ? 'Teslim edildi' : 'Geldi'}
  </button>
);

const OrderList: React.FC<{ groups: Group[]; today: string; names: Map<string, string>; canEdit: boolean; onOpen: (id: string) => void; onArrived: (o: PurchaseOrder) => void; narrow?: boolean; selectedId?: string | null }> = ({ groups, today, names, canEdit, onOpen, onArrived, narrow, selectedId }) => {
  const wide = useWide('lg') && !narrow;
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
    return span ? <tr key={`h-${g.key}`}><td colSpan={span} className="px-4 pt-3 pb-1">{inner}</td></tr>
      : <div key={`h-${g.key}`} className="px-3.5 pt-2.5 pb-0.5">{inner}</div>;
  };
  return (
    <div className={`${card} overflow-hidden`}>
      {wide ? (
        <table className="w-full text-left text-sm">
          <thead className="text-[12px] text-slate-400 border-b border-[#EEF2F7]">
            <tr>
              <th className="py-2 px-3 pl-4 font-medium">Termin</th>
              <th className="py-2 px-3 font-medium">Tedarikçi → Müşteri</th>
              <th className="py-2 px-3 font-medium">Durum</th>
              <th className="py-2 px-3 font-medium">Takip</th>
              <th className="py-2 px-3 pr-4" />
            </tr>
          </thead>
          <tbody>
            {groups.map(g => [head(g, 5), ...g.items.map(o => (
              <tr key={o.id} onClick={() => onOpen(o.id)} className="cursor-pointer border-b border-[#F1F4F8] last:border-0 hover:bg-[#F8FAFD]">
                <td className="py-2 px-3 pl-4 whitespace-nowrap">
                  <DuePill o={o} today={today} />
                  <div className="text-[11px] text-slate-400 mt-0.5">{fmt(o.dueDate)}{o.dueHistory.length ? ` · ${o.dueHistory.length}× ertelendi` : ''}</div>
                </td>
                <td className="py-2 px-3 max-w-[380px]">
                  <div className="flex items-center gap-1.5 min-w-0"><span className="font-semibold text-slate-800 break-words leading-snug">{o.supplierName}</span><ShipTag o={o} /><ChatTag job={{ purchaseId: o.id, quoteId: o.quoteId, src: 'siparis' }} /></div>
                  <div className="text-[12.5px] text-slate-500 break-words leading-snug">{sub(o)}</div>
                </td>
                <td className="py-2 px-3 whitespace-nowrap"><StageTag o={o} /><div className="mt-1 max-w-[140px]"><Progress o={o} /></div></td>
                <td className="py-2 px-3 text-slate-600 whitespace-nowrap">{who(o)}</td>
                <td className="py-2 px-3 pr-4 text-right">{canEdit && <ArrivedBtn direct={o.shipDirect} onClick={() => onArrived(o)} />}</td>
              </tr>
            ))])}
          </tbody>
        </table>
      ) : (
        <div className="pb-1">
          {groups.map(g => [head(g), ...g.items.map(o => (
            <div key={o.id} role="button" tabIndex={0} onClick={() => onOpen(o.id)} className={`mx-1.5 px-2.5 py-2 flex items-center gap-2.5 rounded-xl cursor-pointer active:bg-[#F5F8FC] ${selectedId === o.id ? 'bg-sky-50' : 'hover:bg-[#F8FAFD]'}`}>
              <span className="flex-1 min-w-0">
                <span className="flex items-center gap-1.5">
                  <span className="font-semibold text-slate-800 break-words leading-snug">{o.supplierName}</span>
                  <ShipTag o={o} />
                </span>
                <span className="block text-[12.5px] text-slate-500 break-words leading-snug">{sub(o)}</span>
                <span className="flex items-center gap-1.5 mt-1 flex-wrap">
                  <DuePill o={o} today={today} />
                  <StageTag o={o} />
                  <ChatTag job={{ purchaseId: o.id, quoteId: o.quoteId, src: 'siparis' }} />
                  <span className="text-[11.5px] text-slate-400">{who(o)}</span>
                </span>
              </span>
              {canEdit && !narrow && <ArrivedBtn direct={o.shipDirect} onClick={() => onArrived(o)} />}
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

const SimpleList: React.FC<{ items: PurchaseOrder[]; empty: string; onOpen: (id: string) => void; sub: (o: PurchaseOrder) => string; right?: (o: PurchaseOrder) => React.ReactNode; selectedId?: string | null }> = ({ items, empty, onOpen, sub, right, selectedId }) => {
  const [n, setN] = useState(40);
  if (!items.length) return <Empty icon={PackageCheck} text={empty} />;
  return (
    <div className="bg-white rounded-2xl border border-[#E8EEF5] divide-y divide-slate-100 overflow-hidden">
      {items.slice(0, n).map(o => (
        <button key={o.id} type="button" onClick={() => onOpen(o.id)} className={`w-full text-left px-3.5 py-2 flex items-center gap-3 ${selectedId === o.id ? 'bg-sky-50' : 'hover:bg-[#F8FAFC]'}`}>
          <span className="flex-1 min-w-0">
            <span className="block font-semibold text-slate-800 break-words leading-snug">{o.supplierName}{o.customerName ? <span className="font-medium text-slate-600"> → {o.customerName}</span> : null}</span>
            <span className="block text-xs text-slate-500 break-words leading-snug">{sub(o)}{o.orderNo ? ` · No ${o.orderNo}` : ''}</span>
          </span>
          {right?.(o)}
        </button>
      ))}
      {items.length > n && <button type="button" onClick={() => setN(n + 40)} className="w-full py-2.5 text-xs font-semibold text-sky-700">Daha fazla göster ({items.length - n})</button>}
    </div>
  );
};

/* ---------- pencere kabuğu ---------- */

type DetailNav = { pos: string; prev?: () => void; next?: () => void };
const NavArrows: React.FC<{ nav?: DetailNav; className?: string }> = ({ nav, className = '' }) => !nav ? null : (
  <div className={`items-center gap-1 shrink-0 ${className}`}>
    <button type="button" onClick={nav.prev} disabled={!nav.prev} aria-label="Önceki sipariş" className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ChevronLeft className="w-4 h-4" /></button>
    <span className="text-[11.5px] text-slate-500 tabular-nums">{nav.pos}</span>
    <button type="button" onClick={nav.next} disabled={!nav.next} aria-label="Sonraki sipariş" className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ChevronRight className="w-4 h-4" /></button>
  </div>
);

const Shell: React.FC<{ title: string; sub?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean; xl?: boolean; nav?: DetailNav; job?: JobRef; /** Kapatılamaz: ✕ yok, her şeyin üstünde, küçük */ locked?: boolean }> = ({ title, sub, onClose, children, footer, wide, xl, nav, job, locked }) => createPortal(( /* body'ye: üstte açılan pencereler kesilmesin */
  <div className={`fixed inset-0 ${locked ? 'z-[90]' : 'z-50'} bg-slate-900/35 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4`} onClick={onClose}>
    <div onClick={e => e.stopPropagation()} role={locked ? 'alertdialog' : undefined} aria-modal={locked || undefined} aria-label={locked ? title : undefined} className={`bg-white w-full ${locked ? 'sm:max-w-md' : xl ? 'sm:max-w-[1180px]' : wide ? 'sm:max-w-4xl' : 'sm:max-w-2xl'} ${job ? 'max-sm:h-[92vh]' : ''} rounded-t-3xl sm:rounded-3xl shadow-xl max-h-[92vh] flex flex-col overflow-hidden`}>
      <div className="px-4 sm:px-6 py-3.5 pt-safe-3 flex items-center gap-3 shrink-0 border-b border-[#EEF2F7]">
        <span className="hidden sm:flex w-9 h-9 rounded-xl bg-sky-50 text-sky-600 items-center justify-center shrink-0"><Truck className="w-[18px] h-[18px]" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-[17px] text-slate-800 break-words leading-snug">{title}</h3>
          {sub && <p className="text-[12.5px] text-slate-500 break-words leading-snug">{sub}</p>}
          {/* Telefonda oklar başlığın altında (yanda adı daraltıyordu) */}
          <NavArrows nav={nav} className="flex sm:hidden -ml-2 mt-0.5" />
        </div>
        <NavArrows nav={nav} className="hidden sm:flex" />
        {!locked && <button onClick={onClose} aria-label="Kapat" className="w-9 h-9 flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 shrink-0"><X className="w-[18px] h-[18px]" /></button>}
      </div>
      {job ? <ChatSplit job={job} className="p-4 sm:p-6 space-y-5 text-sm">{children}</ChatSplit>
        : <div className="p-4 sm:p-6 space-y-5 text-sm overflow-y-auto flex-1">{children}</div>}
      {footer && <div className="px-4 sm:px-6 py-3 border-t border-[#EEF2F7] bg-white pb-safe shrink-0">{footer}</div>}
    </div>
  </div>
), document.body);

const lbl = 'block text-[12.5px] font-medium text-slate-500 mb-1.5';
const inp = 'w-full h-10 px-3 rounded-xl border border-[#E3E9F1] text-sm bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-100 focus:border-sky-300';

const parseNum = (s: string) => {
  const t = s.trim().replace(/\s|tl|₺/gi, '');
  if (!t) return 0;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Termin kısayolları */
/**
 * Kalemin kod / ad kutusu: yazdıkça Malzemeler'de arar (yalnız bizim liste, firma listeleri değil);
 * seçilince kod, ad ve birim gelir. Listede olmayan ürün yine elle yazılabilir.
 */
/** Teklifsiz girişte müşterinin onaylı tekliflerindeki ürünler: kod/ad kutusunda önce bunlar önerilir */
type CustQuoteItems = { mats: Material[]; hits: Map<Material, { q: Quote; it: QuoteItem }[]> };
const CustItemsCtx = createContext<CustQuoteItems | null>(null);

const MatCell: React.FC<{ field: 'code' | 'name'; i: PoItem; set: (p: Partial<PoItem>) => void; className?: string }> = ({ field, i, set, className = '' }) => {
  const ci = useContext(CustItemsCtx);
  const local = useMemo(() => {
    if (!ci?.mats.length) return undefined;
    const toks = foldTr((field === 'code' ? i.code || '' : i.name).trim()).split(/\s+/).filter(Boolean);
    const items = ci.mats.filter(m => { const h = foldTr(`${m.code} ${m.name}`); return toks.every(t => h.includes(t)); }).slice(0, 15);
    return items.length ? { items, label: 'Bu müşterinin teklifleri', tag: (m: Material) => { const h = ci.hits.get(m) || []; return `${quoteNo(h[0].q)}${h.length > 1 ? ` +${h.length - 1}` : ''}`; } } : undefined;
  }, [ci, field, i.code, i.name]);
  // Teklifteki üründen seçilince adet de tekliften gelir; liste fiyatı Malzemeler'den tek sorguyla
  const pickLocal = (m: Material) => {
    const it = ci?.hits.get(m)?.[0]?.it;
    set({ code: m.code || undefined, name: m.name, unit: (m.unit || i.unit) as PoItem['unit'], ...(it?.quantity ? { qty: it.quantity } : {}), listPrice: undefined, listCur: undefined, price: undefined });
    if (m.code) fetchMaterialPrices([m.code]).then(r => { const p = r.get(m.code.trim()); if (p) set({ listPrice: p.price, listCur: p.currency }); }, () => undefined);
  };
  return (
    <MaterialPicker field={field} ownOnly local={local} className={`min-w-0 ${className}`} focusAfterPick={focusQty}
      value={field === 'code' ? i.code || '' : i.name}
      placeholder={field === 'code' ? 'Kod' : 'Malzeme adı'}
      inputClassName="qf"
      onChange={t => set(field === 'code' ? { code: t } : { name: t })}
      onPick={(m: Material) => {
        if (ci?.hits.has(m)) { pickLocal(m); return; }
        set({ code: m.code, name: m.name, unit: m.unit || i.unit, ...(m.price > 0 ? { listPrice: m.price, listCur: (m.currency || 'TRY') as PoCurrency, price: undefined } : { listPrice: undefined, listCur: undefined }) });
      }} />
  );
};
/** Malzeme seçilince odak aynı satırın miktarına geçer */
const focusQty = (input: HTMLInputElement) => {
  const q = input.closest('[data-po-row]')?.querySelector<HTMLInputElement>('input[data-qty]');
  if (!q) return false;
  q.focus(); q.select();
  return true;
};

/** Kalem tablosu (form ve detay ortak) */
const ItemsEditor: React.FC<{ items: PoItem[]; onChange: (i: PoItem[]) => void; receive?: boolean; readOnly?: boolean; gotLabel?: string; cur?: PoCurrency }> = ({ items, onChange, receive, readOnly, gotLabel = 'Gelen', cur = 'TRY' }) => {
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
            ? <span className="min-w-0 text-[13px] leading-snug text-slate-800 break-words">{i.name}{i.code ? <span className="block text-[11px] font-semibold text-slate-500">{i.code}</span> : null}{i.price ? <span className="block text-[11.5px] text-slate-500 tabular-nums">{trMoney(i.price)} × {i.qty} = <b className="font-semibold text-slate-600">{trMoney(i.price * i.qty)} {CUR[cur]}</b>{i.listPrice ? ` · liste ${trMoney(i.listPrice)} ${CUR[i.listCur || cur]}${i.disc ? ` −%${String(i.disc).replace('.', ',')}` : ''}` : ''}</span> : null}</span>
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


/* ---------- yeni sipariş ---------- */

/** Formda kalem: hangi tedarikçiden alınacağı (kayıtta her tedarikçi ayrı sipariş olur) */
/** sale/saleCur: teklifteki satış birim fiyatı (iskonto sonrası; yalnız formda ipucu, kaydedilmez) */
type FormItem = PoItem & { supplier: string; pick: boolean; sale?: number; saleCur?: string };
/** Kayda giden kalem: formdaki yardımcı alanlar atılır */
const cleanItem = ({ supplier: _s, pick: _p, sale: _sa, saleCur: _sc, ...i }: FormItem, cur: PoCurrency): PoItem => {
  // İskontosuz ve sipariş para birimindeyse liste fiyatı = alış; ayrıca saklanmaz
  const list = !!i.listPrice && (!!i.disc || (i.listCur || cur) !== cur);
  return { ...i, price: i.price || undefined, listPrice: list ? i.listPrice : undefined, listCur: list ? i.listCur || cur : undefined, disc: list ? i.disc || undefined : undefined };
};
const newItem = (supplier = ''): FormItem => ({ id: uid(), name: '', qty: 1, unit: 'Adet', received: 0, supplier, pick: false });
const isBlank = (i: PoItem) => !i.name.trim() && !i.code?.trim();
/** Toplu iskonto: fiyatı olan kaleme uygulanır (elle yazılan fiyat liste fiyatı sayılır) */
const withDisc = (i: FormItem, disc: number | undefined, cur: PoCurrency): FormItem => (i.listPrice ? { ...i, disc } : i.price && disc ? { ...i, listPrice: i.price, listCur: cur, disc } : i);
const lineSum = (list: PoItem[]) => list.reduce((t, i) => t + (i.price || 0) * (i.qty || 0), 0);
/** Tedarikçi bazında sipariş bilgisi: termin gün/hafta olarak girilir */
type DueUnit = 'gun' | 'hafta';
type SupGroup = { direct: boolean; n: string; unit: DueUnit; costs: PoCost[]; confirmed: boolean };
const emptyGroup = (): SupGroup => ({ direct: false, n: '', unit: 'gun', costs: [], confirmed: true });
const supKey = (s: string) => foldTr(s.trim());
const spanDays = (n: string, unit: DueUnit) => { const x = Math.round(parseNum(n)); return x > 0 ? x * (unit === 'hafta' ? 7 : 1) : 0; };
const DAY_NAMES = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const dayName = (iso: string) => DAY_NAMES[new Date(`${iso}T12:00:00`).getDay()];

/** Termin: kaç gün / kaç hafta (tarih hesaplanıp altında gösterilir) */
const DueSpan: React.FC<{ base: string; n: string; unit: DueUnit; onChange: (n: string, unit: DueUnit) => void; hint?: string }> = ({ base, n, unit, onChange, hint = 'Boşsa "Onay bekliyor"' }) => {
  const days = spanDays(n, unit);
  return (
    <div>
      <div className="flex h-10 rounded-xl border border-[#E3E9F1] bg-white overflow-hidden focus-within:ring-2 focus-within:ring-sky-100 focus-within:border-sky-300">
        <input inputMode="numeric" value={n} onChange={e => onChange(e.target.value.replace(/[^\d]/g, ''), unit)} placeholder="Kaç"
          className="w-full min-w-0 px-3 text-sm tabular-nums outline-none" />
        <div className="flex p-0.5 gap-0.5 bg-[#F8FAFC] border-l border-[#EEF2F7]">
          {([['gun', 'gün'], ['hafta', 'hafta']] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => onChange(n, k)} aria-pressed={unit === k}
              className={`px-2.5 rounded-lg text-[12.5px] font-semibold ${unit === k ? 'bg-white shadow-sm text-sky-700' : 'text-slate-400'}`}>{l}</button>
          ))}
        </div>
      </div>
      <div className="mt-1 text-[12px] text-slate-400 h-4">{days ? <>→ <b className="font-semibold text-slate-600">{fmt(addDays(base, days))}</b> {dayName(addDays(base, days))}</> : hint}</div>
    </div>
  );
};
/** Detayda termin girişi: gün/hafta → tarih (onay ve termin değişikliği için) */
const DueSpanDate: React.FC<{ base: string; onChange: (iso: string) => void }> = ({ base, onChange }) => {
  const [n, setN] = useState(''); const [unit, setUnit] = useState<DueUnit>('gun');
  return <DueSpan base={base} n={n} unit={unit} hint="Kaç gün ya da hafta sonra?" onChange={(a, u) => { setN(a); setUnit(u); const d = spanDays(a, u); onChange(d ? addDays(base, d) : ''); }} />;
};

/** Tedarikçi kutusu: yazdıkça (ya da dokununca) tedarikçi listesi açılır; listede olmayan ad da yazılabilir */
const SupplierInput: React.FC<{ value: string; onChange: (v: string) => void; list: SupOption[]; placeholder?: string; className: string; wrap?: string; focusAfterPick?: (el: HTMLInputElement) => boolean }> = ({ value, onChange, list, placeholder = 'Tedarikçi', className, wrap = '', focusAfterPick }) => {
  const sugg = useMemo(() => {
    const f = foldTr(value.trim());
    if (f && list.some(s => foldTr(s.name) === f)) return [];
    const toks = f.split(/\s+/).filter(Boolean);
    return list.filter(s => toks.every(t => foldTr(s.name).includes(t))).slice(0, 10);
  }, [value, list]);
  return (
    <SuggestInput<SupOption> value={value} onChange={onChange} onPick={s => onChange(s.name)} suggestions={sugg} getKey={s => s.name} minChars={0}
      placeholder={placeholder} inputClassName={className} className={wrap} focusAfterPick={focusAfterPick} dataAttrs={{ 'data-supplier': '' }}
      renderItem={s => <span className="flex justify-between gap-2 text-sm"><span className="font-semibold text-slate-800 break-words leading-snug">{s.name}</span><span className="text-xs text-slate-400 shrink-0">{s.sub}</span></span>} />
  );
};
type SupOption = { name: string; sub: string };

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
  customers: Customer[]; quotes: Quote[]; orders: PurchaseOrder[]; people: PoPerson[]; meId: string; suppliers: PoSupplier[]; rates: Rates;
  onClose: () => void; onSaved: (o: PurchaseOrder[]) => void;
}> = ({ customers, quotes, orders, people, meId, suppliers: cards, rates, onClose, onSaved }) => {
  const today = todayIso();
  const [customer, setCustomer] = useState('');
  const [stock, setStock] = useState(false);
  const [quoteId, setQuoteId] = useState<string | null>(null);
  const [noQuote, setNoQuote] = useState(false);
  const [items, setItems] = useState<FormItem[]>([]);
  const [skipped, setSkipped] = useState<FormItem[]>([]);
  const [bulk, setBulk] = useState('');
  const [groups, setGroups] = useState<Record<string, SupGroup>>({});
  const [orderDate, setOrderDate] = useState(today);
  const [by, setBy] = useState(meId);
  const [to, setTo] = useState(meId);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [allQuotes, setAllQuotes] = useState(false);

  // Tedarikçi önerisi: Tedarikçiler listesi + daha önce sipariş verilenler (sıklığa göre; yazım farkları tek ad)
  const supOptions = useMemo<SupOption[]>(() => {
    const m = new Map<string, { name: string; n: number; sub: string }>();
    cards.forEach(c => m.set(supplierKey(c.name), { name: c.name, n: 0, sub: c.contact || c.phone || '' }));
    orders.forEach(o => { const k = supplierKey(o.supplierName); const x = m.get(k); m.set(k, { name: x?.name || o.supplierName.trim(), n: (x?.n || 0) + 1, sub: x?.sub || '' }); });
    return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'tr')).map(x => ({ name: x.name, sub: x.n ? `${x.n} sipariş` : x.sub }));
  }, [orders, cards]);
  // Müşteri: boşken onaylı teklifi olanlar açılır, yazınca carilerde arar
  const approvedCustomers = useMemo(() => {
    const names = new Set(quotes.filter(x => x.status === 'onaylandi').map(x => x.customerName));
    return customers.filter(c => names.has(c.name)).slice(0, 10);
  }, [customers, quotes]);
  const custSuggest = useMemo(() => {
    const f = foldTr(customer.trim());
    if (!f) return approvedCustomers;
    if (customers.some(c => foldTr(c.name) === f)) return [];
    const toks = f.split(/\s+/);
    return customers.filter(c => toks.every(t => foldTr(c.name).includes(t))).slice(0, 8);
  }, [customers, customer, approvedCustomers]);
  const cMatch = findCustomer(customers, customer);
  const custQuotes = useMemo(() => (cMatch && !stock
    ? quotes.filter(x => x.customerName === cMatch.name && x.status === 'onaylandi').sort((a, b) => (b.approvedAt || b.createdAt || '').localeCompare(a.approvedAt || a.createdAt || ''))
    : []), [quotes, cMatch, stock]);
  const ready = stock || (!!customer.trim() && (!!quoteId || noQuote));
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  // Teklifsiz girişte: müşterinin onaylı tekliflerindeki ürünler (bellekten, sorgu yok); kod/ad kutusunda önce bunlar çıkar
  const custItems = useMemo<CustQuoteItems | null>(() => {
    if (!noQuote || !custQuotes.length) return null;
    const by = new Map<string, Material>();
    const hits = new Map<Material, { q: Quote; it: QuoteItem }[]>();
    custQuotes.forEach(q => q.items.forEach(it => {
      if (!it.productName?.trim()) return;
      const k = foldTr((it.code || it.productName).trim());
      let m = by.get(k);
      if (!m) { m = { code: it.code?.trim() || '', name: it.productName.trim(), price: 0, currency: 'TRY', unit: it.unit || 'Adet', vatRate: it.vatRate || 20 }; by.set(k, m); hits.set(m, []); }
      const h = hits.get(m)!;
      if (!h.some(x => x.q.id === q.id)) h.push({ q, it });
    }));
    return { mats: [...by.values()], hits };
  }, [noQuote, custQuotes]);
  /** Kalem müşterinin bir teklifinde var mı (kod, yoksa ad tam eşleşir) */
  const inQuote = (q: Quote, i: { code?: string; name: string }) => {
    const c = foldTr(i.code?.trim() || ''); const n = foldTr(i.name.trim());
    return q.items.find(x => (c && x.code && foldTr(x.code.trim()) === c) || (!c && n && foldTr(x.productName.trim()) === n));
  };
  // Girilen kod müşterinin bir teklifinde varsa sorulur: "Bu teklifteki malzeme mi?"
  const ask = useMemo(() => {
    if (!noQuote || quoteId) return null;
    for (const i of items) {
      if (!i.code?.trim() && !i.name.trim()) continue;
      const qs = custQuotes.filter(q => !dismissed.has(q.id) && inQuote(q, i));
      if (qs.length) return { item: i, qs: qs.slice(0, 4) };
    }
    return null;
  }, [noQuote, quoteId, items, custQuotes, dismissed]); // eslint-disable-line react-hooks/exhaustive-deps
  // Teklife bağla: girilen kalemler kalır, sipariş o teklife bağlanır; teklifteki kalemlerin satış fiyatı gelir
  const linkQuote = (q: Quote) => {
    setQuoteId(q.id);
    setItems(list => list.map(i => { const x = inQuote(q, i); return x ? { ...i, sale: (x.unitPrice || 0) * (1 - (x.discount || 0) / 100), saleCur: x.currency || q.currency } : i; }));
  };
  const linked = noQuote && quoteId ? custQuotes.find(q => q.id === quoteId) : undefined;

  const resetPick = () => { setQuoteId(null); setNoQuote(false); setItems([]); setSkipped([]); setDismissed(new Set()); };
  // Teklif seçilince kalemler gelir; bu tekliften daha önce siparişi verilmiş kalemler ayrı tutulur (çift sipariş olmasın)
  const pickQuote = (x: Quote) => {
    if (quoteId === x.id && !noQuote) { resetPick(); return; }
    setQuoteId(x.id); setNoQuote(false);
    const done = new Map<string, string>();
    orders.filter(o => o.quoteId === x.id && o.status !== 'iptal').forEach(o => o.items.forEach(i => done.set(foldTr(i.name), o.supplierName)));
    const all: FormItem[] = x.items.filter(i => i.productName?.trim()).map(i => ({ id: uid(), name: i.productName, code: i.code, qty: i.quantity || 1, unit: i.unit || 'Adet', received: 0, supplier: done.get(foldTr(i.productName)) || '', pick: false, sale: (i.unitPrice || 0) * (1 - (i.discount || 0) / 100), saleCur: i.currency || x.currency }));
    setItems(all.filter(i => !done.has(foldTr(i.name))));
    setSkipped(all.filter(i => done.has(foldTr(i.name))));
    // Malzemeler'de fiyatı olan kalemlere liste fiyatı gelir (tek sorgu); alış iskontosu girilir
    fetchMaterialPrices(all.map(i => i.code || '')).then(m => {
      if (!m.size) return;
      const add = (l: FormItem[]) => l.map(i => { const p = i.code && m.get(i.code.trim()); return p && i.listPrice == null ? { ...i, listPrice: p.price, listCur: p.currency } : i; });
      setItems(add); setSkipped(add);
    }, () => undefined);
  };
  // Teklif yoksa / eski teklif görünmüyorsa: malzeme kodu ya da adı yazarak giriş
  const startManual = () => {
    setQuoteId(null); setSkipped([]);
    if (noQuote) { setNoQuote(false); setItems([]); return; }
    setNoQuote(true); setItems([newItem()]);
  };
  /** Tedarikçi kartının para birimi: elle seçilen, yoksa teklifte satıldığı para birimi, yoksa liste fiyatınınki */
  const curOf = (g: { key: string; items: FormItem[] }): PoCurrency =>
    (groups[g.key]?.costs[0]?.currency || g.items.find(i => i.saleCur)?.saleCur || g.items.find(i => i.listCur)?.listCur || 'TRY') as PoCurrency;
  const setItem = (id: string, p: Partial<FormItem>) => setItems(list => list.map(i => (i.id === id ? { ...i, ...p } : i)));
  const picked = items.filter(i => i.pick && !isBlank(i));
  // Toplu atama: seçili kalemlere, seçili yoksa tedarikçisi boş olanlara
  const applyBulk = () => {
    if (!bulk.trim()) return;
    setItems(list => list.filter(i => !isBlank(i) || i.supplier.trim()).map(i => (!isBlank(i) && (picked.length ? i.pick : !i.supplier.trim()) ? { ...i, supplier: bulk.trim(), pick: false } : i)));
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
  const looseRows = items.filter(i => !i.supplier.trim());
  const unassigned = looseRows.filter(i => !isBlank(i)).length; // boş satır sayılmaz, kaydedilmez
  const filledCount = items.filter(i => !isBlank(i)).length;
  const noteRef = useRef<HTMLInputElement>(null);
  const bulkRef = useRef<HTMLDivElement>(null);
  /** Kalemler bitti: tedarikçi boşsa oraya, yazılıysa "ata" düğmesine */
  const finishLoose = () => bulkRef.current?.querySelector<HTMLElement>(bulk.trim() ? 'button[data-assign]' : 'input[data-supplier]')?.focus();
  const afterSupplier = () => {
    const el = unassigned ? bulkRef.current?.querySelector<HTMLElement>('button[data-assign]') : document.querySelector<HTMLElement>('[data-po-loose] [data-a="kod"] input');
    el?.focus();
    return !!el;
  };

  const save = async () => {
    if (!stock && !customer.trim()) { setErr('Siparişin hangi müşteri için olduğunu seçin (ya da "Stok için" işaretleyin).'); return; }
    if (!ready) { setErr('Onaylı teklifi seçin ya da "Teklifsiz devam" deyin.'); return; }
    if (supList.some(g => g.items.some(i => !isBlank(i) && !i.name.trim()))) { setErr('Yalnız kodu yazılan kalem var; malzeme adını da girin.'); return; }
    if (items.length && !filledCount) { setErr('Kalem girin ya da boş satırı silin.'); return; }
    if (!supList.length) { setErr(items.length ? 'Kalemlere tedarikçi atayın.' : 'Tedarikçiyi yazın.'); return; }
    if (unassigned) { setErr(`${unassigned} kalemin tedarikçisi seçilmedi. Atayın ya da kalemi silin.`); return; }
    if (!stock && customer.trim() && !cMatch && !confirm(`"${customer}" carilerde yok. Yine de kaydedilsin mi?`)) return;
    setErr('');
    const saved: PurchaseOrder[] = [];
    const toSave = supList.filter(g => !g.items.length || g.items.some(i => !isBlank(i)));
    try {
      for (const [n, g0] of toSave.entries()) {
        const g = { ...g0, items: g0.items.filter(i => !isBlank(i)) };
        setBusy(toSave.length > 1 ? `Kaydediliyor ${n + 1}/${toSave.length}…` : 'Kaydediliyor…');
        const d = grp(g.key);
        const days = spanDays(d.n, d.unit);
        const due = days ? addDays(orderDate, days) : null;
        const cur = curOf(g);
        const auto = lineSum(g.items);
        const costs = auto > 0 ? [{ id: uid(), label: 'Ürün bedeli', amount: Math.round(auto * 100) / 100, currency: cur }] : d.costs.filter(c => c.amount > 0);
        const input: PoInput = {
          supplierName: g.name, customerName: stock ? '' : cMatch?.name || customer, quoteId: stock ? null : quoteId,
          orderNo: '', orderDate, dueDate: due, shipDirect: !stock && d.direct, costs, amount: null, currency: cur,
          items: g.items.map(i => cleanItem(i, cur)), note, assignedTo: to, orderedBy: by,
        };
        saved.push(await createPurchase({ ...input, confirmedAt: due && d.confirmed ? new Date().toISOString() : null }));
        if (!cards.some(c => supplierKey(c.name) === supplierKey(g.name))) await ensurePoSupplier(g.name);
      }
      onSaved(saved);
    } catch (e) {
      if (saved.length) onSaved(saved);
      setErr(`${saved.length ? `${saved.length} sipariş kaydedildi; ` : ''}${(e as Error)?.message || 'Kaydedilemedi'}`); setBusy('');
    }
  };

  return (
    <Shell xl title="Sipariş gir" sub="Önce müşteri ve onaylı teklif; sonra kalemleri tedarikçilere dağıtın." onClose={onClose}
      footer={<div className="flex items-center gap-3">
        {err ? <div className="flex-1 text-xs text-rose-600 bg-rose-50 rounded-lg px-3 py-2">{err}</div>
          : <div className="flex-1 hidden sm:block text-[12.5px] text-slate-400">{supList.length ? `${supList.length} tedarikçi · ${filledCount} kalem` : ready ? 'Tedarikçi atayınca kaydedebilirsiniz' : 'Müşteri ve teklif seçin'}</div>}
        <button type="button" onClick={onClose} className={`hidden sm:inline-flex h-11 px-5 rounded-xl ${ghost} text-sm font-semibold items-center`}>Vazgeç</button>
        <button type="button" onClick={save} disabled={!!busy || !ready} className={`flex-1 sm:flex-none h-11 px-6 rounded-xl ${primary} font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50`}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} {busy || (supList.length > 1 ? `${supList.length} siparişi kaydet` : 'Siparişi kaydet')}
        </button>
      </div>}>

      {/* 1) Müşteri ve teklif */}
      <Step title="Müşteri ve teklif">
        <div className="flex gap-2">
          <div className="flex-1 min-w-0">
            {stock
              ? <div className={`${inp} flex items-center text-slate-400 bg-[#F8FAFC]`}>Müşterisiz · depo stoğu</div>
              : <SuggestInput<Customer> value={customer} onChange={v => { setCustomer(v); resetPick(); }} onPick={c => { setCustomer(c.name); resetPick(); }} suggestions={custSuggest} getKey={c => c.id} minChars={0}
                  header={!customer.trim() && custSuggest.length ? <div className="px-2.5 py-1.5 text-[11.5px] text-slate-400 bg-[#F8FAFC] border-b border-slate-100">Onaylı teklifi olan müşteriler</div> : undefined}
                  placeholder="Müşteri adı yazın ya da listeden seçin" inputClassName={inp} autoFocus
                  renderItem={c => <span className="flex justify-between gap-2 text-sm"><span className="font-semibold text-slate-800 break-words leading-snug">{c.name}</span><span className="text-xs text-slate-500">{c.city}</span></span>} />}
          </div>
          <button type="button" onClick={() => { setStock(v => !v); resetPick(); }} aria-pressed={stock}
            className={`h-10 px-3.5 rounded-xl border text-[13px] font-semibold whitespace-nowrap ${stock ? 'bg-sky-50 border-sky-200 text-sky-800' : 'bg-white border-[#E3E9F1] text-slate-500'}`}>Stok için</button>
        </div>
        {!stock && customer.trim() && !cMatch && !custSuggest.length && <p className="text-[12px] text-amber-600 mt-1.5">Carilerde bu ad yok; listeden seçin.</p>}
        {!stock && customer.trim() && (cMatch || !custSuggest.length) && (
          <div className="mt-3">
            <div className="text-[12.5px] text-slate-500 mb-1.5">{custQuotes.length ? 'Onaylı teklifi seçin, kalemler gelsin; teklif bulunamıyorsa malzeme kodu / adıyla girin' : 'Bu müşterinin onaylı teklifi yok; malzeme kodu / adıyla girin'}</div>
            <div className="flex flex-wrap gap-1.5">
              {(allQuotes ? custQuotes : custQuotes.slice(0, 8)).map(x => {
                const n = orders.filter(o => o.quoteId === x.id && o.status !== 'iptal').length;
                return (
                  <button key={x.id} type="button" onClick={() => pickQuote(x)}
                    className={`h-9 px-3 rounded-lg border text-[12.5px] font-medium ${quoteId === x.id ? 'bg-sky-50 border-sky-200 text-sky-800' : 'bg-white border-[#E3E9F1] text-slate-600 hover:bg-slate-50'}`}>
                    {quoteNo(x)} <span className="text-slate-400">· {x.items.length} kalem{n ? ` · ${n} sipariş var` : ''}</span>
                  </button>
                );
              })}
              {!allQuotes && custQuotes.length > 8 && <button type="button" onClick={() => setAllQuotes(true)} className="h-9 px-3 rounded-lg text-[12.5px] font-semibold text-sky-700">Eski teklifler ({custQuotes.length - 8})</button>}
              <button type="button" onClick={startManual}
                className={`h-9 px-3 rounded-lg border border-dashed text-[12.5px] font-medium inline-flex items-center gap-1 ${noQuote ? 'bg-sky-50 border-sky-200 text-sky-800' : 'bg-white border-[#D9E1EC] text-slate-600 hover:bg-slate-50'}`}><Search className="w-3.5 h-3.5" /> Malzeme kodu / adıyla gir</button>
            </div>
            {ask && (
              <div className="mt-2 rounded-xl bg-sky-50/80 border border-sky-100 px-3 py-2.5 text-[12.5px] text-slate-700">
                <div><b className="font-semibold break-words">{ask.item.code || ask.item.name}</b> bu müşterinin {ask.qs.length > 1 ? 'şu tekliflerinde' : 'teklifinde'} var. Bu teklifteki malzeme mi?</div>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {ask.qs.map(q => { const x = inQuote(q, ask.item); return (
                    <button key={q.id} type="button" onClick={() => linkQuote(q)} className={`h-8 px-3 rounded-lg ${primary} text-[12.5px] font-semibold`}>
                      Evet, {quoteNo(q)}{x ? <span className="font-normal opacity-80"> · {x.quantity} {x.unit}</span> : null}
                    </button>); })}
                  <button type="button" onClick={() => setDismissed(d => new Set([...d, ...ask.qs.map(q => q.id)]))} className={`h-8 px-3 rounded-lg ${ghost} text-[12.5px] font-semibold`}>Hayır</button>
                </div>
              </div>
            )}
            {linked && (
              <div className="mt-2 rounded-xl bg-emerald-50/70 px-3 py-2 text-[12.5px] text-emerald-800 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="flex-1 min-w-0">Sipariş <b>{quoteNo(linked)}</b> teklifine bağlandı.</span>
                <button type="button" onClick={() => pickQuote(linked)} className="font-semibold text-sky-700">Teklifin tüm kalemlerini getir</button>
                <button type="button" onClick={() => { setQuoteId(null); setDismissed(d => new Set([...d, linked.id])); }} className="font-semibold text-slate-500">Bağı kaldır</button>
              </div>
            )}
          </div>
        )}
      </Step>

      {ready && (<CustItemsCtx.Provider value={custItems}>
      {/* 2) Kalemleri tedarikçilere dağıt: atanmamış kalemler + toplu atama */}
      {(looseRows.length > 0 || items.length === 0) && (
        <Step title={items.length ? `Kalemler ve tedarikçi (${unassigned} kalem)` : 'Tedarikçi'}
          right={items.length > 1 && unassigned > 0 ? <button type="button" onClick={() => setItems(l => l.map(i => (i.supplier.trim() || isBlank(i) ? i : { ...i, pick: !picked.length })))} className="text-[12.5px] font-semibold text-sky-700">{picked.length ? 'Seçimi kaldır' : 'Hepsini seç'}</button> : undefined}>
          <div className={`${card} overflow-hidden`}>
            <div ref={bulkRef} className="flex flex-col sm:flex-row gap-2 p-2.5 bg-[#F8FAFC] border-b border-[#EEF2F7]">
              <SupplierInput value={bulk} onChange={setBulk} list={supOptions} placeholder={items.length ? 'Tedarikçi yazın ya da seçin' : 'Tedarikçi *'} className={`${inp} h-10`} wrap="sm:flex-1" focusAfterPick={afterSupplier} />
              {items.length > 0 && (
                <button type="button" data-assign onClick={applyBulk} disabled={!bulk.trim() || !unassigned}
                  className={`h-10 px-4 rounded-xl ${primary} text-[13px] font-semibold whitespace-nowrap disabled:opacity-40`}>{picked.length ? `Seçilen ${picked.length} kaleme ata` : `${unassigned} kalemin hepsine ata`}</button>
              )}
            </div>
            {looseRows.length > 0 && <div data-po-loose><ItemTable rows={looseRows} setItem={setItem} pick onRemove={i => setItems(l => l.filter(x => x.id !== i.id))} onFinish={finishLoose}
              onAdd={() => setItems(l => [...l, { ...newItem(), listCur: looseRows[looseRows.length - 1]?.listCur }])} /></div>}
            {items.length === 0 && <p className="px-3 py-2 text-[12px] text-slate-400">Kalem eklemeden de tek tedarikçiye sipariş girebilirsiniz.</p>}
            {noQuote && items.length > 0 && <p className="px-3 py-1.5 text-[12px] text-slate-400 border-t border-[#F1F4F8]">Kod ya da ad yazın, Malzemeler'den seçin: fiyatı varsa liste fiyatı gelir, alış iskontosunu girersiniz. Listede olmayanı elle yazın.</p>}
            {items.length === 0 && <button type="button" onClick={() => setItems([newItem()])} className={addRowCls}><Plus className="w-4 h-4" /> Kalem ekle</button>}
          </div>
          {skipped.length > 0 && (
            <div className="mt-2 rounded-xl bg-amber-50/70 px-3 py-2 text-[12.5px] text-amber-800 flex items-start gap-2">
              <span className="flex-1">Bu tekliften <b>{skipped.length} kalemin</b> siparişi zaten verilmiş ({[...new Set(skipped.map(i => i.supplier))].join(', ')}); listeye eklenmedi.</span>
              <button type="button" onClick={() => { setItems(l => [...l, ...skipped.map(i => ({ ...i, supplier: '' }))]); setSkipped([]); }} className="font-semibold text-sky-700 whitespace-nowrap">Yine de ekle</button>
            </div>
          )}
        </Step>
      )}

      {/* 3) Tedarikçi kartları: kendi kalemleri + termin (tek dokunuş) + tutar */}
      {supList.length > 0 && (
        <Step title={supList.length > 1 ? `Siparişler (${supList.length} tedarikçi)` : 'Sipariş'}>
          <div className="space-y-3">
            {supList.map(g => {
              const d = grp(g.key);
              const gc = curOf(g);
              return (
                <div key={g.key} className={`${card} overflow-hidden`}>
                  <div className="px-3.5 pt-3 pb-2 flex items-start gap-2">
                    <span className="w-8 h-8 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center shrink-0"><Factory className="w-4 h-4" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-800 break-words leading-snug">{g.name}</div>
                      <div className="text-[12px] text-slate-400">{g.items.length ? `${g.items.filter(i => !isBlank(i)).length} kalem` : 'Kalemsiz sipariş'}</div>
                    </div>
                    {g.items.some(i => i.listPrice || i.price) && <DiscAll onApply={v => setItems(l => l.map(i => (supKey(i.supplier) === g.key ? withDisc(i, v, gc) : i)))} />}
                  </div>
                  {g.items.length > 0 && <ItemTable rows={g.items} setItem={setItem} cur={gc} rates={rates} removeTitle="Bu tedarikçiden çıkar"
                    onRemove={i => (isBlank(i) ? setItems(l => l.filter(x => x.id !== i.id)) : setItem(i.id, { supplier: '', pick: false }))}
                    onAdd={() => setItems(l => [...l, newItem(g.name)])} onFinish={() => noteRef.current?.focus()} />}
                  <div className="px-3.5 py-3 border-t border-[#EEF2F7] bg-[#FAFBFD] space-y-3">
                    <div>
                      <div className={lbl}>Termin</div>
                      <DueQuick base={orderDate || today} n={d.n} unit={d.unit} onChange={(n, unit) => setGrp(g.key, { n, unit })} />
                      {spanDays(d.n, d.unit) > 0 && (
                        <label className="mt-1.5 inline-flex items-center gap-1.5 text-[12.5px] text-slate-500"><input type="checkbox" checked={d.confirmed} onChange={e => setGrp(g.key, { confirmed: e.target.checked })} />Tedarikçi teyit etti</label>
                      )}
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3 items-end">
                      <CostInputs costs={d.costs} onChange={c => setGrp(g.key, { costs: c })} auto={lineSum(g.items)} cur={gc} />
                      {!stock && <div><div className={lbl}>Teslim</div><ShipToggle value={d.direct} onChange={v => setGrp(g.key, { direct: v })} /></div>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {looseRows.length === 0 && items.length > 0 && (
            <button type="button" onClick={() => setItems(l => [...l, newItem()])}
              className="mt-2 text-[13px] font-medium text-sky-700 inline-flex items-center gap-1"><Plus className="w-4 h-4" /> Başka tedarikçi için kalem ekle</button>
          )}
        </Step>
      )}

      {/* 4) Takip: hep açık */}
      <Step title="Takip">
        <div className="grid sm:grid-cols-[170px_1fr_1fr] gap-3 items-start">
          <div><label className={lbl}>Sipariş tarihi</label><DateInput value={orderDate} onChange={setOrderDate} className={inp} /></div>
          <div><label className={lbl}>Siparişi veren</label><PeoplePick people={people} meId={meId} value={by} onChange={setBy} /></div>
          <div><label className={lbl}>Takip eden (sabah hatırlatma alır)</label><PeoplePick people={people} meId={meId} value={to} onChange={setTo} /></div>
        </div>
        <input ref={noteRef} value={note} onChange={e => setNote(e.target.value)} placeholder="Not (ör. sevk adresi, şantiye teslim)" className={`${inp} mt-2.5`} />
      </Step>
      </CustItemsCtx.Provider>)}
    </Shell>
  );
};

const PO_UNIT_OPTS = MATERIAL_UNITS.map(u => ({ value: u as string, label: u as string }));
const PO_CUR_OPTS = (['TRY', 'USD', 'EUR'] as const).map(c => ({ value: c as string, label: CUR[c] }));
const addRowCls = 'w-full px-3 py-2.5 border-t border-[#F1F4F8] text-[13px] font-medium text-sky-700 text-left hover:bg-[#F8FAFC] inline-flex items-center gap-1';

/**
 * Kalem tablosu: teklif formuyla aynı sütun sırası (Kod · Ad · Miktar · Birim · B.Fiyat · Dvz · İsk% · Net) ve klavye akışı.
 * Son kutuda Tab/Enter → yeni satır; boş yeni satırda ad da boş geçilirse satır silinir, `onFinish` çalışır.
 * `cur` verilmezse (tedarikçi atanmamış) her satır kendi para biriminde kalır.
 */
const ItemTable: React.FC<{
  rows: FormItem[]; setItem: (id: string, p: Partial<FormItem>) => void; onRemove: (i: FormItem) => void; onAdd: () => void; onFinish: () => void;
  pick?: boolean; removeTitle?: string; cur?: PoCurrency; rates?: Rates;
}> = ({ rows, setItem, onRemove, onAdd, onFinish, pick, removeTitle = 'Sil', cur, rates }) => {
  const box = useRef<HTMLDivElement>(null);
  // Tek boş satırla açılan tablo (ör. "Malzeme kodu / adıyla gir") Kod kutusuna odaklanır
  const focusNew = useRef(rows.length === 1 && isBlank(rows[0]));
  useLayoutEffect(() => {
    if (!focusNew.current) return;
    focusNew.current = false;
    const els = box.current?.querySelectorAll<HTMLElement>('[data-po-row]');
    const row = els?.[els.length - 1];
    row?.scrollIntoView({ block: 'nearest' });
    row?.querySelector<HTMLInputElement>('[data-a="kod"] input')?.focus();
  }, [rows.length]);
  // Satır hemen çizilsin, odak aynı tuş vuruşunda geçsin (tablet gecikmeli odağı yok sayabiliyor)
  const add = () => { focusNew.current = true; flushSync(onAdd); };

  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (!(t instanceof HTMLInputElement) || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || (e.key !== 'Tab' && e.key !== 'Enter')) return;
    const els = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-po-row]'));
    const at = els.findIndex(x => x.contains(t));
    const row = rows[at];
    if (!row) return;
    const last = at === rows.length - 1;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    const cell = t.closest('[data-a]')?.getAttribute('data-a');
    if (cell === 'isk') {
      if (last && !isBlank(row)) { stop(); add(); } else if (e.key === 'Enter') { stop(); moveFocus(t); }
    } else if (cell === 'ad' && last && rows.length > 1 && isBlank(row)) {
      stop(); onFinish(); onRemove(row);
    } else if ((cell === 'kod' || cell === 'ad') && !t.value.trim()) {
      stop(); moveFocus(t); // boş kutuda Tab açık önerinin ilkini seçmesin
    } else if (e.key === 'Enter' && (cell === 'qty' || cell === 'fiyat')) { stop(); moveFocus(t); }
  };

  return (
    <div ref={box}>
      <div className="qrow qrow-po hidden lg:grid px-2 py-1 text-[11px] font-bold text-slate-500 uppercase bg-[#F7FAFD] border-b border-[#E0EAF4]">
        <span data-a="no" className="text-right">{pick ? '' : '#'}</span>
        <span data-a="kod">Kod</span>
        <span data-a="ad">Malzeme Adı</span>
        <span data-a="qty" className="text-right">Miktar</span>
        <span data-a="br">Birim</span>
        <span data-a="fiyat" className="text-right">Alış Fiyatı</span>
        <span data-a="dvz">Dvz</span>
        <span data-a="isk" className="text-right">İsk%</span>
        <span data-a="tut" className="text-right">Net Tutar</span>
        <span data-a="tools" />
      </div>
      <div className="divide-y divide-slate-200" onKeyDownCapture={onKey}>
        {rows.map((i, n) => (
          <ItemRow key={i.id} n={n} i={i} set={p => setItem(i.id, p)} onRemove={() => onRemove(i)} pick={pick} removeTitle={removeTitle}
            cur={cur || i.listCur || (i.saleCur as PoCurrency | undefined) || 'TRY'} rates={rates} />
        ))}
      </div>
      <button type="button" onClick={add} className={addRowCls}>
        <Plus className="w-4 h-4" /> Kalem ekle <span className="hidden md:inline ml-auto text-[11px] font-normal text-slate-400">Son kutuda Tab → yeni kalem</span>
      </button>
    </div>
  );
};

/** Kalem satırı (geniş ekranda tek satır, telefonda üç kısa satır; `.qrow`) */
const ItemRow: React.FC<{ n: number; i: FormItem; set: (p: Partial<FormItem>) => void; onRemove: () => void; pick?: boolean; removeTitle: string; cur: PoCurrency; rates?: Rates }> = ({ n, i, set, onRemove, pick, removeTitle, cur, rates = { USD: 1, EUR: 1 } }) => {
  const lc = (i.listCur || cur) as PoCurrency;
  // Alış = yazılan fiyat × (1 − iskonto), sipariş para birimine çevrilir (fiyat, iskonto ya da para birimi değişince)
  useEffect(() => {
    if (!i.listPrice) return;
    const v = lc === cur && !i.disc ? i.listPrice : Math.round(convertCur(i.listPrice * (1 - (i.disc || 0) / 100), lc, cur, rates) * 100) / 100;
    if (v !== i.price) set({ price: v });
  }, [i.listPrice, i.disc, lc, cur]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sipariş para biriminde iskontosuz fiyat doğrudan alış fiyatıdır; değilse liste fiyatı + para birimi + iskonto tutulur
  const setPrice = (v: number) => (!pick && i.listPrice == null && !i.listCur && !i.disc
    ? set({ price: v || undefined })
    : set({ listPrice: v, listCur: lc, ...(v ? {} : { price: undefined }) }));
  const setDisc = (v: number) => {
    const disc = Math.min(100, Math.max(0, v)) || undefined;
    set(i.listPrice == null && i.price ? { listPrice: i.price, listCur: lc, disc } : { disc });
  };
  const line = (i.price || 0) * (i.qty || 0);
  const cap = 'lg:hidden block text-[11px] font-bold text-slate-500 mb-0.5';
  return (
    <div data-po-row className={`qrow qrow-po px-2 py-1.5 ${i.pick ? 'bg-sky-50/60' : n % 2 ? 'bg-slate-50/70' : 'bg-white'} focus-within:bg-brand-50/50`}>
      <span data-a="no" className="text-[11px] font-bold text-slate-500 tabular-nums lg:text-right">
        {pick ? <input type="checkbox" tabIndex={-1} checked={i.pick} onChange={e => set({ pick: e.target.checked })} aria-label="Seç" className="w-4 h-4 align-middle" /> : `${n + 1}.`}
      </span>
      <div data-a="kod" className="min-w-0"><MatCell field="code" i={i} set={set} /></div>
      <div data-a="ad" className="min-w-0" title={i.name}><MatCell field="name" i={i} set={set} /></div>
      <div data-a="qty">
        <span className={cap}>Miktar</span>
        <DecimalInput data-qty value={i.qty || 0} onValueChange={qty => set({ qty })} onFocus={e => e.target.select()} placeholder="Miktar" title="Miktar" className="qf text-right tabular-nums" />
      </div>
      <div data-a="br">
        <span className={cap}>Birim</span>
        <ChoiceInput value={i.unit} options={PO_UNIT_OPTS} onChange={unit => set({ unit })} className="qf !px-1" title="Birim (harf yazın: a → Adet)" />
      </div>
      <div data-a="fiyat">
        <span className={cap}>Alış Fiyatı</span>
        <DecimalInput value={i.listPrice ?? i.price ?? 0} onValueChange={setPrice} placeholder="B.Fiyat" title="Alış birim fiyatı (iskontosuz)" className="qf text-right tabular-nums" />
      </div>
      <div data-a="dvz">
        <span className={cap}>Döviz</span>
        <ChoiceInput value={lc} options={PO_CUR_OPTS} onChange={c => set({ listPrice: i.listPrice ?? i.price ?? 0, listCur: c as PoCurrency })} className="qf !px-1" title="Para birimi (t/u/e)" />
      </div>
      <div data-a="isk">
        <span className={cap}>İsk%</span>
        <DecimalInput value={i.disc || 0} onValueChange={setDisc} placeholder="İsk%" title="Alış iskontosu %" className="qf text-right tabular-nums" />
      </div>
      <div data-a="tut" className="text-xs font-bold text-slate-700 tabular-nums lg:text-right">
        {line > 0 ? `${trMoney(line)} ${CUR[cur]}` : <span className="text-slate-300 font-normal">—</span>}
        {!pick && !!i.sale && <span className="block text-[11px] font-normal text-slate-500" title="Teklifteki satış birim fiyatı">Satış {trMoney(i.sale)} {CUR[(i.saleCur || 'TRY') as PoCurrency] || i.saleCur}</span>}
      </div>
      <button data-a="tools" type="button" tabIndex={-1} title={removeTitle} aria-label={removeTitle} onClick={onRemove} className="p-1.5 lg:p-1 text-slate-400 hover:text-rose-600"><X className="w-4 h-4" /></button>
    </div>
  );
};

/** Tedarikçinin tüm (liste fiyatlı) kalemlerine aynı alış iskontosu */
const DiscAll: React.FC<{ onApply: (v: number | undefined) => void }> = ({ onApply }) => {
  const [v, setV] = useState('');
  return (
    <div className="flex items-center gap-1 shrink-0">
      <input inputMode="decimal" value={v} onChange={e => setV(e.target.value)} placeholder="İsk. %" aria-label="Hepsine iskonto"
        className="w-16 h-8 px-2 rounded-lg border border-[#E3E9F1] text-[12.5px] text-right tabular-nums" />
      <button type="button" disabled={!v.trim()} onClick={() => { onApply(Math.min(100, parseNum(v)) || undefined); setV(''); }} className="h-8 px-2 rounded-lg text-[12px] font-semibold text-sky-700 disabled:opacity-40">Hepsine</button>
    </div>
  );
};

/** Termin: tek dokunuşla hazır seçenekler; "Diğer" gün/hafta yazdırır. Seçilen tarih altta görünür. */
const DUE_PRESETS: { t: string; n: string; unit: DueUnit }[] = [
  { t: 'Belli değil', n: '', unit: 'gun' }, { t: '2 gün', n: '2', unit: 'gun' }, { t: '3 gün', n: '3', unit: 'gun' },
  { t: '1 hafta', n: '1', unit: 'hafta' }, { t: '2 hafta', n: '2', unit: 'hafta' },
];
const DueQuick: React.FC<{ base: string; n: string; unit: DueUnit; onChange: (n: string, u: DueUnit) => void }> = ({ base, n, unit, onChange }) => {
  const preset = DUE_PRESETS.find(p => p.n === n && (p.n === '' || p.unit === unit));
  const [other, setOther] = useState(() => !preset);
  const days = spanDays(n, unit);
  const chip = (on: boolean) => `h-9 px-3 rounded-xl text-[13px] font-semibold border ${on ? 'bg-sky-600 border-sky-600 text-white' : 'bg-white border-[#E3E9F1] text-slate-600 hover:bg-slate-50'}`;
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {DUE_PRESETS.map(p => (
          <button key={p.t} type="button" onClick={() => { setOther(false); onChange(p.n, p.unit); }} className={chip(!other && p === preset)}>{p.t}</button>
        ))}
        <button type="button" onClick={() => { setOther(true); if (preset) onChange('', unit); }} className={chip(other)}>Diğer</button>
      </div>
      {other && <div className="mt-2 max-w-xs"><DueSpan base={base} n={n} unit={unit} hint="Kaç gün ya da hafta sonra?" onChange={onChange} /></div>}
      {!other && <div className="mt-1 text-[12px] text-slate-400 h-4">{days ? <>→ <b className="font-semibold text-slate-600">{fmt(addDays(base, days))}</b> {dayName(addDays(base, days))}</> : 'Termin girilmezse "Onay bekliyor" olur'}</div>}
    </div>
  );
};

/** Tutar: tutar ve para birimi tek kutuda (costs dizisine "Ürün bedeli" olarak yazılır) */
const CostInputs: React.FC<{ costs: PoCost[]; onChange: (c: PoCost[]) => void; auto?: number; cur?: PoCurrency }> = ({ costs, onChange, auto = 0, cur = 'TRY' }) => {
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const l = 'Ürün bedeli';
  const c = costs.find(x => x.label === l);
  const set = (p: Partial<PoCost>) => onChange(c ? costs.map(x => (x === c ? { ...x, ...p } : x)) : [...costs, { id: uid(), label: l, amount: 0, currency: cur, ...p }]);
  return (
    <div>
      <label className={lbl}>Tutar (KDV hariç){auto > 0 && <span className="font-normal text-slate-400"> · kalemlerden</span>}</label>
      <div className="flex h-10 rounded-xl border border-[#E3E9F1] bg-white overflow-hidden focus-within:ring-2 focus-within:ring-sky-100 focus-within:border-sky-300">
        <input inputMode="decimal" value={auto > 0 ? trMoney(auto) : typing ? text : c?.amount ? trMoney(c.amount) : ''} placeholder="0,00" readOnly={auto > 0}
          onChange={e => { setTyping(true); setText(e.target.value); set({ amount: parseNum(e.target.value) }); }}
          onBlur={() => setTyping(false)}
          className={`flex-1 min-w-0 px-3 text-sm text-right tabular-nums outline-none ${auto > 0 ? 'bg-[#F8FAFC] font-semibold text-slate-700' : ''}`} />
        <select value={c?.currency || cur} onChange={e => set({ currency: e.target.value as PoCurrency })}
          className="px-1.5 bg-[#F8FAFC] border-l border-[#EEF2F7] text-[12.5px] text-slate-500 outline-none">
          {(['TRY', 'USD', 'EUR'] as const).map(x => <option key={x} value={x}>{CUR[x]}</option>)}
        </select>
      </div>
    </div>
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
    <ol className="grid grid-cols-4 gap-1">
      {STAGES.map((x, i) => {
        const done = idx > i || st === 'tamam', cur = idx === i && st !== 'tamam';
        const label = x.key === 'tamam' && o.shipDirect ? 'Teslim edildi' : x.label;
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
const ISSUE: [ReceiptIssue, string][] = [['yok', 'Sorun yok'], ['eksik', 'Eksik geldi'], ['hasarli', 'Hasarlı geldi']];
type Panel = 'confirm' | 'receive' | 'due' | 'remove' | null;
/** "148.500,00 TL + 300,00 USD" */
const curText = (t: Partial<Record<PoCurrency, number>>) => (Object.keys(t) as PoCurrency[]).filter(c => t[c]).map(c => `${trMoney(t[c]!)}\u00A0${CUR[c]}`).join(' + '); // tutar ile para birimi arasında bölünmeyen boşluk: "TL" alt satıra inmez
const mapCur = (t: Partial<Record<PoCurrency, number>>, f: (v: number) => number) => Object.fromEntries((Object.keys(t) as PoCurrency[]).filter(c => t[c]).map(c => [c, Math.round(f(t[c]!) * 100) / 100])) as Partial<Record<PoCurrency, number>>;
/** KDV %20 ve KDV dahil tutar (detaydaki Alış/Satış kutularında) */
const VatLine: React.FC<{ t: Partial<Record<PoCurrency, number>> }> = ({ t }) => (
  <span className="block text-[11.5px] font-medium text-slate-500">KDV %20 {curText(mapCur(t, v => v * 0.2))} · <span className="text-slate-700">KDV dahil {curText(mapCur(t, v => v * 1.2))}</span></span>
);

/** Geciken siparişte sebep penceresi: sebep zorunlu, yeni termin isteğe bağlı */
const LateReasonForm: React.FC<{ o: PurchaseOrder; days: number; phone?: string; busy: boolean; err: string; onSave: (text: string, due: string) => void; onArrived: () => void; /** Yoksa pencere kapatılamaz */ onClose?: () => void; onSkip?: () => void; left?: number }> = ({ o, days, phone, busy, err, onSave, onArrived, onClose, onSkip, left = 1 }) => {
  const [text, setText] = useState('');
  const [due, setDue] = useState('');
  return (
    <Shell title="Neden gecikti?" sub={`${o.supplierName}${o.customerName ? ` → ${o.customerName}` : ''}`} onClose={onClose || (() => undefined)} locked={!onClose}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1 min-w-[180px] text-[13px] text-slate-600">Termin <b>{fmt(o.dueDate)}</b> · <b className="text-rose-600">{days} gün gecikti</b></span>
        {phone && <a href={`tel:+${phone}`} className="h-9 px-3.5 rounded-xl border border-sky-100 text-[13px] font-semibold text-sky-700 inline-flex items-center gap-1.5"><Phone className="w-4 h-4" /> Tedarikçiyi ara</a>}
      </div>
      {!onClose && o.items.length > 0 && <p className="text-[12.5px] text-slate-500 break-words">{o.items.slice(0, 3).map(i => `${i.name} · ${i.qty} ${i.unit}`).join(', ')}{o.items.length > 3 ? ` ve ${o.items.length - 3} kalem daha` : ''}</p>}
      <div>
        <label className={lbl} htmlFor="late-reason">Gecikme sebebi</label>
        <textarea id="late-reason" value={text} onChange={e => setText(e.target.value)} rows={3} placeholder="Ör. fabrikada stok yok, nakliye bekliyor" className={`${inp} h-auto py-2`} />
      </div>
      <div><label className={lbl}>Yeni termin (bugünden, isteğe bağlı)</label><DueSpanDate base={todayIso()} onChange={setDue} /></div>
      {err && <p role="alert" className="text-[13px] font-semibold text-rose-600">{err}</p>}
      <button type="button" disabled={text.trim().length < 3 || busy} onClick={() => onSave(text.trim(), due)} className={`h-11 w-full rounded-xl text-sm font-semibold disabled:opacity-40 ${primary}`}>{busy ? 'Kaydediliyor…' : 'Sebebi kaydet'}</button>
      <div className="flex justify-between">
        <button type="button" disabled={busy} onClick={onArrived} className="h-10 text-[13px] font-semibold text-emerald-700">{o.shipDirect ? 'Teslim edildi' : 'Malzeme geldi'}</button>
        {onClose && <button type="button" onClick={onClose} className="h-10 text-[13px] font-semibold text-slate-500">Sonra yazarım</button>}
        {onSkip && <button type="button" onClick={onSkip} className="h-10 text-[13px] font-semibold text-slate-500">Kaydedilemedi, şimdilik geç</button>}
      </div>
      <p className="text-[12px] text-slate-500">{onClose ? 'Sebep yazılana kadar gün içinde hatırlatma gelir.' : `Devam etmek için sebebi yazın.${left > 1 ? ` Sebep bekleyen ${left} sipariş var.` : ''}`}</p>
    </Shell>
  );
};

/**
 * Geciken siparişin sebebi yazılana kadar uygulamayı kilitler (yönetici olmayan takipçi). Çıkış: sebep ya da "Malzeme geldi".
 * Kayıt hata verirse (internet yok) 5 dakikalığına geçilebilir; yoksa kişi uygulamaya hiç giremezdi.
 */
const NO_SUPPLIERS: PoSupplier[] = [];
export const LateReasonGate: React.FC<{ orders: PurchaseOrder[]; meId: string; meName?: string; onSaved: (o: PurchaseOrder) => void }> = ({ orders, meId, meName, onSaved }) => {
  const list = lateReasonsOf(orders, meId);
  const o = list[0];
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [skip, setSkip] = useState(false);
  const [phone, setPhone] = useState('');
  const show = !!o && !skip;
  useEffect(() => { if (!skip) return; const t = setTimeout(() => setSkip(false), 5 * 60000); return () => clearTimeout(t); }, [skip]);
  // Arkadaki sayfa klavyeyle de kullanılamasın
  useEffect(() => {
    const root = document.getElementById('root');
    if (!show || !root) return;
    root.inert = true;
    return () => { root.inert = false; };
  }, [show]);
  useEffect(() => {
    setErr(''); setPhone('');
    if (!o) return;
    let on = true;
    fetchSupplierPhone(o.supplierName).then(p => { if (on) setPhone(waPhone(p)); }, () => undefined);
    return () => { on = false; };
  }, [o?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!show) return null;
  const save = async (p: Parameters<typeof patchPurchase>[1]) => {
    setErr(''); setBusy(true);
    try { onSaved(await patchPurchase(o.id, p)); } catch (e) { setErr((e as Error)?.message || 'Kaydedilemedi'); } finally { setBusy(false); }
  };
  return (
    <LateReasonForm key={o.id} o={o} days={-(daysLeft(o.dueDate) || 0)} phone={phone || undefined} busy={busy} err={err} left={list.length}
      onSave={(text, due) => save(lateReasonPatch(o, text, due, meName))}
      onArrived={() => { if (confirm(`${o.supplierName}: malzemenin hepsi ${o.shipDirect ? 'teslim edildi' : 'geldi'} mi?`)) save({ status: 'geldi', items: o.items.map(i => ({ ...i, received: i.qty })), receipt: { by: meId, at: new Date().toISOString(), issue: 'yok' } }); }}
      onSkip={err ? () => setSkip(true) : undefined} />
  );
};

const OrderDetail: React.FC<{
  o: PurchaseOrder; orders: PurchaseOrder[]; onOpenOrder: (id: string) => void; quotes: Quote[]; people: PoPerson[]; names: Map<string, string>; meId: string; canEdit: boolean; canDelete: boolean;
  suppliers: PoSupplier[]; rates: { USD: number; EUR: number };
  onSaved: (o: PurchaseOrder) => void; onOpenQuote?: (id: string) => void; onClose: () => void; wide?: boolean; nav?: DetailNav;
}> = ({ o, orders, onOpenOrder, quotes, people, names, meId, canEdit, canDelete, suppliers, rates, onSaved, onOpenQuote, onClose, wide, nav }) => {
  const [items, setItems] = useState<PoItem[]>(o.items);
  // Eski kayıtta yalnız "Tutar" varsa ürün bedeli olarak gösterilir
  const initCosts = (): PoCost[] => (o.costs.length ? o.costs : o.amount ? [{ id: 'amount', label: 'Ürün bedeli', amount: o.amount, currency: o.currency }] : []);
  const [costs, setCosts] = useState<PoCost[]>(initCosts);
  useEffect(() => { setItems(o.items); setCosts(initCosts()); }, [o.id, o.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const [panel, setPanel] = useState<Panel>(null);
  const [newDue, setNewDue] = useState(o.dueDate || '');
  const [reason, setReason] = useState('');
  const [recBy, setRecBy] = useState(meId);
  const [waybill, setWaybill] = useState(o.receipt?.waybillNo || '');
  const [issue, setIssue] = useState<ReceiptIssue>(o.receipt?.issue || 'yok');
  const [issueNote, setIssueNote] = useState(o.receipt?.issueNote || '');
  const [follow, setFollow] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [more, setMore] = useState(false);
  const [allEvents, setAllEvents] = useState(false);
  const [editing, setEditing] = useState(false);
  const [rmReason, setRmReason] = useState('');
  // Başka siparişe geçince açık paneller kapanır (yan panelde bileşen aynı kalır)
  useEffect(() => { setPanel(null); setFollow(''); setErr(''); setRecBy(meId); setWaybill(o.receipt?.waybillNo || ''); setIssue(o.receipt?.issue || 'yok'); setIssueNote(o.receipt?.issueNote || ''); }, [o.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const today = todayIso();
  // Gecikme sebebi: takip eden siparişi açınca sorulur, yazılana kadar her açılışta yeniden
  const lateMissing = needsLateReason(o, today);
  const [lateAsk, setLateAsk] = useState(false);
  useEffect(() => { setLateAsk(canEdit && needsLateReason(o) && (o.assignedTo || o.createdBy) === meId); }, [o.id, meId, canEdit]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = daysLeft(o.dueDate, today);
  const open = isOpenPo(o);
  const st = stageOf(o);
  const tone = LANE_TONE[open ? laneOf(o, today) : 'later'];
  const quote = o.quoteId ? quotes.find(x => x.id === o.quoteId) : undefined;
  const card = suppliers.find(s => supplierKey(s.name) === supplierKey(o.supplierName));
  // Aynı teklifin başka tedarikçilere verilen siparişleri
  const siblings = o.quoteId ? orders.filter(x => x.quoteId === o.quoteId && x.id !== o.id) : [];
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
    // Adet girilmeden "Kaydet" = hepsi geldi (yoksa teslim kaydı yazılıp sipariş "Yolda" kalıyordu)
    const none = !items.some(i => (i.received || 0) > (o.items.find(x => x.id === i.id)?.received || 0));
    const got = none ? items.map(i => ({ ...i, received: i.qty })) : items;
    const all = got.length === 0 || got.every(i => (i.received || 0) >= i.qty);
    const any = got.some(i => (i.received || 0) > 0);
    run('Kaydediliyor…', {
      items: got, status: all ? 'geldi' : any ? 'kismi' : o.status,
      receipt: { by: recBy, at: new Date().toISOString(), waybillNo: waybill.trim() || undefined, issue, issueNote: issue !== 'yok' ? issueNote.trim() || undefined : undefined },
    }).then(ok => ok && setPanel(null));
  };
  const moveDue = () => {
    if (!newDue || newDue === o.dueDate) { setPanel(null); return; }
    const h: DueChange = { from: o.dueDate || null, to: newDue, reason: reason.trim() || undefined, at: new Date().toISOString(), by: me };
    run('Termin değişiyor…', { dueDate: newDue, dueHistory: [...o.dueHistory, h] }).then(ok => { if (ok) { setPanel(null); setReason(''); } });
  };
  const saveLate = (text: string, due: string) => run('Kaydediliyor…', lateReasonPatch(o, text, due, me)).then(ok => ok && setLateAsk(false));
  const addFollow = () => {
    const t = follow.trim();
    if (!t) return;
    const n: FollowNote = { at: new Date().toISOString(), by: me, text: t };
    run('Kaydediliyor…', { followLog: [...o.followLog, n] }).then(ok => ok && setFollow(''));
  };
  // Satış / alış / kâr (KDV hariç, teklif kalem fiyatlarından; döviz bugünkü kurla)
  const sale = saleOf(o, quote, rates);
  const buy = costTl({ costs: costs.filter(c => c.amount > 0), amount: null, currency: o.currency }, rates);
  // Satış hangi para birimindeyse o gösterilir; alış da aynı para birimindeyse kâr da o birimde, değilse TL
  const buyCur = costTotals({ costs: costs.filter(c => c.amount > 0), amount: null, currency: o.currency });
  const saleCurs = sale ? (Object.keys(sale.byCur) as PoCurrency[]).filter(c => sale.byCur[c]) : [];
  const buyCurs = (Object.keys(buyCur) as PoCurrency[]).filter(c => buyCur[c]);
  const one = saleCurs.length === 1 && (!buyCurs.length || (buyCurs.length === 1 && buyCurs[0] === saleCurs[0])) ? saleCurs[0] : null;
  const profit = sale && buy ? (one ? sale.byCur[one]! - (buyCur[one] || 0) : sale.tl - buy) : null;
  const profitBase = sale ? (one ? sale.byCur[one]! : sale.tl) : 0;
  // Silme: yönetici siler; diğerleri neden yazıp istek gönderir
  const doRemove = () => {
    if (!confirm(`${o.supplierName} siparişi silinsin mi?`)) return;
    setBusy('Siliniyor…');
    removePurchase(o.id).then(r => { onSaved(r); onClose(); }, e => { setErr((e as Error)?.message || 'Silinemedi'); setBusy(''); });
  };
  const sendRemove = () => {
    const t = rmReason.trim();
    if (!t) { setErr('Silme nedenini yazın.'); return; }
    run('Gönderiliyor…', { removeRequest: { by: meId, byName: me, at: new Date().toISOString(), reason: t } }).then(ok => { if (ok) { setPanel(null); setRmReason(''); } });
  };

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

  const supPhone = waPhone(card?.phone);
  const btn = 'h-9 px-3.5 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50';
  return (
    <Shell wide={wide} nav={nav} title={o.supplierName} sub={[o.customerName ? `→ ${o.customerName}` : 'Stok', o.shipDirect && 'Fabrikadan direkt sevk', o.orderNo && `No ${o.orderNo}`].filter(Boolean).join(' · ')} onClose={onClose} job={{ purchaseId: o.id, quoteId: o.quoteId, src: 'siparis' }}>
      {/* Durum: kalan gün, tarihler, aşama ve sıradaki iş tek kutuda */}
      <div className={`rounded-2xl border p-3 space-y-2.5 ${open ? tone.soft : o.status === 'geldi' ? 'bg-emerald-50/60 border-emerald-300/25' : 'bg-slate-50 border-slate-200'}`}>
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <div className={`text-[15px] font-semibold leading-tight ${open ? tone.text : 'text-slate-800'}`}>{open ? leftText(d) : stageLabel(o)}</div>
            <div className="text-[12px] text-slate-600">
              Sipariş {fmt(o.orderDate)} · Termin <b>{fmt(o.dueDate)}</b>{o.deliveredAt ? ` · ${o.shipDirect ? 'Teslim' : 'Geldi'} ${fmt(o.deliveredAt)}` : ''}
            </div>
          </div>
          {canEdit && open && st !== 'onay' && <button type="button" onClick={() => { setNewDue(o.dueDate || ''); setPanel(panel === 'due' ? null : 'due'); }} className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-[12px] font-semibold text-slate-600 shrink-0">Termin değişti</button>}
        </div>
        {lateMissing && (
          <div className="flex items-center gap-2 rounded-xl bg-white border border-rose-200 px-3 py-2 text-[12.5px] font-semibold text-rose-600">
            <span className="flex-1">Gecikme sebebi girilmedi</span>
            {canEdit && <button type="button" onClick={() => setLateAsk(true)} className="h-8 px-3 rounded-lg bg-rose-50 text-rose-700">Sebep yaz</button>}
          </div>
        )}
        {open && !lateMissing && d != null && d < 0 && o.lateReason && <div className="text-[12.5px] text-slate-700 break-words"><span className="text-slate-500">Gecikme sebebi · </span>{o.lateReason.text}</div>}
        <StageSteps o={o} />
        {canEdit && st !== 'iptal' && open && (
          <div className="flex flex-wrap gap-2">
            {st === 'onay' && <button type="button" onClick={() => { setNewDue(o.dueDate || ''); setPanel(panel === 'confirm' ? null : 'confirm'); }} className={`${btn} flex-1 bg-white hover:bg-violet-50 text-violet-700 border border-violet-100`}><CheckCircle2 className="w-4 h-4" /> Tedarikçi onayladı</button>}
            {st === 'onaylandi' && <button type="button" disabled={!!busy} onClick={() => run('Kaydediliyor…', { shippedAt: new Date().toISOString() })} className={`${btn} flex-1 bg-white hover:bg-sky-50 text-sky-700 border border-sky-100`}><Truck className="w-4 h-4" /> Yola çıktı</button>}
            <button type="button" onClick={() => setPanel(panel === 'receive' ? null : 'receive')} className={`${btn} flex-1 bg-white hover:bg-emerald-50 text-emerald-700 border ${st === 'yolda' ? 'border-emerald-200' : 'border-emerald-100'}`}><PackageCheck className="w-4 h-4" /> {o.shipDirect ? 'Teslim edildi' : 'Teslim al'}</button>
          </div>
        )}

        {panel === 'confirm' && (
          <div className="rounded-xl bg-indigo-50/60 border border-indigo-100 p-3 space-y-2">
            <label className={lbl}>Tedarikçinin verdiği termin (bugünden kaç gün / hafta)</label>
            <DueSpanDate base={today} onChange={setNewDue} />
            <button type="button" onClick={confirmOrder} disabled={!!busy} className={`${btn} w-full ${primary}`}>Onayı kaydet</button>
          </div>
        )}
        {panel === 'due' && (
          <div className="rounded-xl bg-amber-50/60 border border-amber-100 p-3 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div><label className={lbl}>Yeni termin (bugünden)</label><DueSpanDate base={today} onChange={setNewDue} /></div>
              <div><label className={lbl}>Neden</label><input value={reason} onChange={e => setReason(e.target.value)} placeholder="Ör. fabrikada stok yok" className={inp} /></div>
            </div>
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
            <p className="text-[11.5px] text-slate-500">Adet girmeden kaydederseniz hepsi {o.shipDirect ? 'teslim edildi' : 'geldi'} sayılır.</p>
            <button type="button" onClick={saveReceipt} disabled={!!busy} className={`${btn} w-full ${primary}`}>Kaydet</button>
          </div>
        )}
      </div>

      {/* Kalemler: sade liste (ad, kod, gelen/sipariş adedi, alış fiyatı); düzeltme "Düzenle"de */}
      {panel !== 'receive' && (
        <div className="rounded-2xl border border-[#E2EAF3] divide-y divide-[#F1F4F8] overflow-hidden">
          {o.items.length === 0 && <p className="px-3 py-2.5 text-xs text-slate-500">Kalem yok.</p>}
          {o.items.map(i => {
            const full = (i.received || 0) >= i.qty;
            return (
              <div key={i.id} className="px-3 py-2 flex items-start gap-3">
                <span className="flex-1 min-w-0 text-[13px] text-slate-800 break-words leading-snug">{i.name}
                  <span className="block text-[11.5px] text-slate-500">{[i.code, i.price ? `${trMoney(i.price)} ${CUR[o.currency]}` : ''].filter(Boolean).join(' · ')}</span>
                </span>
                <span className={`shrink-0 text-[13px] tabular-nums whitespace-nowrap ${full ? 'text-emerald-700 font-semibold' : 'text-slate-600'}`}>
                  {full && <CheckCircle2 className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />}{i.received || 0}/{i.qty} {i.unit}
                </span>
                <AskItem item={`${i.name} · ${i.qty} ${i.unit}`} />
              </div>
            );
          })}
        </div>
      )}

      {/* Tutar ve kâr: tek satır (düzeltme "Düzenle"de) */}
      {(buy > 0 || sale) && (
        <div className={`grid gap-2 ${sale ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1'}`}>
          <Info k="Alış (KDV hariç)" v={buy ? <>{curText(buyCur)}<VatLine t={buyCur} /></> : '—'} />
          {sale && <Info k="Satış (KDV hariç)" v={<>{curText(sale.byCur)}<VatLine t={sale.byCur} /></>} />}
          {sale && <Info k="Kâr" v={profit != null ? <span className={profit >= 0 ? 'text-emerald-700' : 'text-rose-600'}>%{Math.round((profit / (profitBase || 1)) * 100)} <span className="block text-[12px] font-medium">{trMoney(profit)}{'\u00A0'}{one ? CUR[one] : 'TL'}</span></span>
            : !buy ? <span className="block text-[12.5px] font-medium leading-snug text-slate-500">Alış fiyatı girilmemiş{canEdit && <> · <button type="button" onClick={() => setEditing(true)} className="font-semibold text-sky-700 underline underline-offset-2">gir</button></>}</span>
            : '—'} />}
        </div>
      )}

      {/* Kısa bilgi: teklif, kişiler, sevk, tedarikçiyi ara/WhatsApp, not */}
      <div className="rounded-2xl bg-[#F7FAFD] px-3 py-2.5 space-y-1.5 text-[12.5px] text-slate-600">
        <div className="flex flex-wrap gap-x-4 gap-y-1 items-center">
          {quote && <span>Teklif <button type="button" onClick={() => onOpenQuote?.(quote.id)} className="font-semibold text-sky-700 underline">{quoteNo(quote)}</button></span>}
          <span>Veren <b className="font-semibold text-slate-800">{names.get(o.orderedBy || '') || '—'}</b></span>
          <span>Takip <b className="font-semibold text-slate-800">{names.get(o.assignedTo || '') || '—'}</b></span>
          <span>{o.shipDirect ? 'Fabrikadan direkt' : 'Depomuza gelecek'}</span>
          {supPhone && <span className="inline-flex gap-1.5">
            <a href={`tel:+${supPhone}`} className="inline-flex items-center gap-1 font-semibold text-sky-700"><Phone className="w-3.5 h-3.5" />Ara</a>
            <a href={`https://wa.me/${supPhone}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-[#1eb658]"><MessageCircle className="w-3.5 h-3.5" />WhatsApp</a>
          </span>}
        </div>
        {o.note && <div className="text-slate-700 break-words"><span className="text-slate-400">Not · </span>{o.note}</div>}
      </div>

      {/* Takip notu ekle + geçmiş (son 3, gerisi açılır) */}
      <div>
        {canEdit && (
          <div className="flex gap-2 mb-2.5">
            <input value={follow} onChange={e => setFollow(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addFollow(); } }}
              placeholder="Takip notu: ör. aradım, cuma çıkacak" className={inp} />
            <button type="button" onClick={addFollow} disabled={!follow.trim() || !!busy} className={`h-10 px-4 rounded-xl ${primary} text-sm font-semibold whitespace-nowrap disabled:opacity-40`}>Ekle</button>
          </div>
        )}
        <ol className="relative border-l-2 border-[#E2EAF3] ml-2 space-y-1.5">
          {(allEvents ? events : events.slice(0, 3)).map((h, i) => (
            <li key={i} className="pl-4 relative">
              <span className={`absolute -left-[7px] top-1 w-3 h-3 rounded-full border-2 border-white ${h.tone}`} />
              <div className="text-[13px] text-slate-800">{h.text}</div>
              <div className="text-[11px] text-slate-500">{fmt(h.at)}{h.by ? ` · ${h.by}` : ''}</div>
            </li>
          ))}
        </ol>
        {events.length > 3 && <button type="button" onClick={() => setAllEvents(v => !v)} className="mt-1.5 ml-6 text-[12px] font-semibold text-sky-700">{allEvents ? 'Daha az göster' : `Tüm geçmiş (${events.length})`}</button>}
      </div>

      {/* Ayrıntılar: kişiler, sevk, belgeler, bu teklifin diğer siparişleri */}
      <div className="rounded-2xl border border-[#E2EAF3]">
        <button type="button" onClick={() => setMore(m => !m)} aria-expanded={more} className="w-full px-3 py-2 flex items-center justify-between text-[13px] font-semibold text-slate-600">
          <span>Ayrıntılar · belgeler{o.files.length ? ` (${o.files.length})` : ''}{siblings.length ? ` · diğer siparişler (${siblings.length})` : ''}</span>
          <span className="text-slate-400">{more ? '−' : '+'}</span>
        </button>
        {more && (
          <div className="px-3 pb-3 space-y-3">
            {canEdit && open && (
              <>
                <div><label className={lbl}>Siparişi veren</label><PeoplePick people={people} meId={meId} value={o.orderedBy || ''} onChange={v => run('Kaydediliyor…', { orderedBy: v })} /></div>
                <div><label className={lbl}>Takip eden</label><PeoplePick people={people} meId={meId} value={o.assignedTo || ''} onChange={v => run('Kaydediliyor…', { assignedTo: v })} /></div>
                <div><label className={lbl}>Sevk şekli</label><ShipPick value={o.shipDirect} onChange={v => { if (v !== o.shipDirect) run('Kaydediliyor…', { shipDirect: v }); }} /></div>
              </>
            )}
            <Docs o={o} canEdit={canEdit} onSaved={onSaved} onError={setErr} />
            {siblings.length > 0 && (
              <div>
                <label className={lbl}>Bu teklifin diğer siparişleri</label>
                <div className="rounded-2xl border border-[#E2EAF3] divide-y divide-[#EEF3F9] overflow-hidden">
                  {siblings.map(x => (
                    <button key={x.id} type="button" onClick={() => onOpenOrder(x.id)} className="w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-[#F8FAFC]">
                      <span className="flex-1 min-w-0"><span className="block font-semibold text-slate-800 break-words leading-snug">{x.supplierName}</span>
                        <span className="block text-xs text-slate-500">{x.items.length} kalem · termin {fmt(x.dueDate)}</span></span>
                      <StageTag o={x} />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {o.removeRequest && (
        <div className="rounded-xl bg-rose-50/70 border border-rose-100 p-3 space-y-2">
          <div className="text-[13px] text-rose-800"><b className="font-semibold">Silme isteği</b> · {o.removeRequest.byName || names.get(o.removeRequest.by) || '—'} · {fmt(o.removeRequest.at)}</div>
          <div className="text-[13px] text-slate-700">Neden: {o.removeRequest.reason}</div>
          {canDelete ? (
            <div className="flex gap-2">
              <button type="button" disabled={!!busy} onClick={doRemove} className={`${btn} flex-1 bg-rose-600 hover:bg-rose-700 text-white`}><Trash2 className="w-4 h-4" /> Onayla ve sil</button>
              <button type="button" disabled={!!busy} onClick={() => run('Kaydediliyor…', { removeRequest: null })} className={`${btn} flex-1 ${ghost}`}>Reddet</button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="flex-1 text-[12px] text-slate-500">Yönetici onayı bekleniyor.</span>
              {o.removeRequest.by === meId && <button type="button" disabled={!!busy} onClick={() => run('Kaydediliyor…', { removeRequest: null })} className="text-[12.5px] font-semibold text-sky-700">İsteği geri al</button>}
            </div>
          )}
        </div>
      )}
      {panel === 'remove' && !o.removeRequest && (
        <div className="rounded-xl bg-rose-50/60 border border-rose-100 p-3 space-y-2">
          <label className={lbl}>Neden silinsin? (yöneticiye onaya gider)</label>
          <input autoFocus value={rmReason} onChange={e => setRmReason(e.target.value)} placeholder="Ör. yanlışlıkla iki kez girildi" className={inp} />
          <button type="button" onClick={sendRemove} disabled={!!busy || !rmReason.trim()} className={`${btn} w-full ${primary}`}>Yöneticiye gönder</button>
        </div>
      )}

      {err && <div className="text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
      {busy && <div className="text-xs text-slate-500 inline-flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {busy}</div>}

      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="button" onClick={() => setEditing(true)} className="h-10 px-4 rounded-xl border border-slate-200 text-sm font-semibold text-sky-700 inline-flex items-center gap-1.5"><Pencil className="w-4 h-4" /> Düzenle</button>
          {open && <button type="button" onClick={() => { if (confirm('Sipariş iptal edilsin mi?')) run('Kaydediliyor…', { status: 'iptal' }); }} className="h-10 px-4 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600">İptal et</button>}
          {!open && <button type="button" onClick={() => run('Kaydediliyor…', { status: o.items.some(i => i.received > 0) && o.status === 'geldi' ? 'kismi' : 'acik' })} className="h-10 px-4 rounded-xl border border-slate-200 text-sm font-semibold text-sky-700">Yeniden aç</button>}
          {canDelete && <button type="button" onClick={doRemove}
            className="ml-auto h-10 px-3 text-xs font-semibold text-rose-700 inline-flex items-center gap-1"><Trash2 className="w-3.5 h-3.5" /> Sil</button>}
          {!canDelete && !o.removeRequest && <button type="button" onClick={() => setPanel(panel === 'remove' ? null : 'remove')}
            className="ml-auto h-10 px-3 text-xs font-semibold text-rose-700 inline-flex items-center gap-1"><Trash2 className="w-3.5 h-3.5" /> Silme isteği</button>}
        </div>
      )}
      {lateAsk && lateMissing && <LateReasonForm key={o.id} o={o} days={-(d || 0)} phone={supPhone || undefined} busy={!!busy} err={err} onSave={saveLate}
        onArrived={() => { setLateAsk(false); setPanel('receive'); }} onClose={() => setLateAsk(false)} />}
      {editing && <OrderEdit o={o} quote={quote} suppliers={suppliers} orders={orders} rates={rates} onClose={() => setEditing(false)} onSaved={r => { onSaved(r); setEditing(false); }} />}
    </Shell>
  );
};

/** Girilmiş siparişi düzeltme: tedarikçi, müşteri, tarih, kalemler (liste fiyatı / iskonto / alış), para birimi, tutar, not */
const OrderEdit: React.FC<{ o: PurchaseOrder; quote?: Quote; suppliers: PoSupplier[]; orders: PurchaseOrder[]; rates: Rates; onClose: () => void; onSaved: (o: PurchaseOrder) => void }> = ({ o, quote, suppliers: cards, orders, rates, onClose, onSaved }) => {
  const saleMap = useMemo(() => {
    const m = new Map<string, { sale: number; cur: string }>();
    quote?.items.forEach(qi => {
      const v = { sale: (qi.unitPrice || 0) * (1 - (qi.discount || 0) / 100), cur: qi.currency || quote.currency };
      if (qi.code) m.set(foldTr(qi.code), v);
      if (qi.productName) m.set(foldTr(qi.productName), v);
    });
    return m;
  }, [quote]);
  const toForm = (i: PoItem): FormItem => { const s2 = (i.code && saleMap.get(foldTr(i.code))) || saleMap.get(foldTr(i.name)); return { ...i, supplier: o.supplierName, pick: false, sale: s2?.sale, saleCur: s2?.cur }; };
  const [supplier, setSupplier] = useState(o.supplierName);
  const [customer, setCustomer] = useState(o.customerName || '');
  const [orderDate, setOrderDate] = useState(o.orderDate);
  const [items, setItems] = useState<FormItem[]>(() => o.items.map(toForm));
  const initCosts = o.costs.length ? o.costs : o.amount ? [{ id: 'amount', label: 'Ürün bedeli', amount: o.amount, currency: o.currency }] : [];
  const [costs, setCosts] = useState<PoCost[]>(initCosts);
  const [note, setNote] = useState(o.note || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const cur = (costs.find(c => c.label === 'Ürün bedeli')?.currency || costs[0]?.currency || o.currency) as PoCurrency;
  const auto = lineSum(items);
  const noteRef = useRef<HTMLInputElement>(null);
  const supOptions = useMemo<SupOption[]>(() => {
    const m = new Map<string, SupOption>();
    cards.forEach(c => m.set(supplierKey(c.name), { name: c.name, sub: c.contact || c.phone || '' }));
    orders.forEach(x => { const k = supplierKey(x.supplierName); if (!m.has(k)) m.set(k, { name: x.supplierName.trim(), sub: '' }); });
    return [...m.values()];
  }, [cards, orders]);
  const setItem = (id: string, p: Partial<FormItem>) => setItems(l => l.map(i => (i.id === id ? { ...i, ...p } : i)));
  const save = async () => {
    if (!supplier.trim()) { setErr('Tedarikçiyi yazın.'); return; }
    const list = items.filter(i => i.name.trim()).map(i => cleanItem(i, cur));
    const other = costs.filter(c => c.label !== 'Ürün bedeli' && c.amount > 0);
    const next = auto > 0 ? [{ id: uid(), label: 'Ürün bedeli', amount: Math.round(auto * 100) / 100, currency: cur }, ...other] : costs.filter(c => c.amount > 0);
    setBusy(true); setErr('');
    try {
      const r = await patchPurchase(o.id, { supplierName: supplier, customerName: customer, orderDate, items: list, costs: next, amount: null, currency: cur, note });
      if (!cards.some(c => supplierKey(c.name) === supplierKey(supplier))) await ensurePoSupplier(supplier);
      onSaved(r);
    } catch (e) { setErr((e as Error)?.message || 'Kaydedilemedi'); setBusy(false); }
  };
  return (
    <Shell xl title="Siparişi düzenle" sub={o.supplierName} onClose={onClose}
      footer={<div className="flex items-center gap-3">
        {err ? <div className="flex-1 text-xs text-rose-600 bg-rose-50 rounded-lg px-3 py-2">{err}</div> : <div className="flex-1" />}
        <button type="button" onClick={onClose} className={`hidden sm:inline-flex h-11 px-5 rounded-xl ${ghost} text-sm font-semibold items-center`}>Vazgeç</button>
        <button type="button" onClick={save} disabled={busy} className={`flex-1 sm:flex-none h-11 px-6 rounded-xl ${primary} font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50`}>
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Kaydet
        </button>
      </div>}>
      <div className="grid sm:grid-cols-[1fr_1fr_170px] gap-3">
        <div><label className={lbl}>Tedarikçi</label><SupplierInput value={supplier} onChange={setSupplier} list={supOptions} className={inp} /></div>
        <div><label className={lbl}>Müşteri (boş = stok)</label><input value={customer} onChange={e => setCustomer(e.target.value)} className={inp} /></div>
        <div><label className={lbl}>Sipariş tarihi</label><DateInput value={orderDate} onChange={setOrderDate} className={inp} /></div>
      </div>
      <Step title={`Kalemler (${items.filter(i => !isBlank(i)).length})`} right={items.some(i => i.listPrice || i.price) ? <DiscAll onApply={v => setItems(l => l.map(i => withDisc(i, v, cur)))} /> : undefined}>
        <div className={`${card} overflow-hidden`}>
          <ItemTable rows={items} setItem={setItem} cur={cur} rates={rates} onRemove={i => setItems(l => l.filter(x => x.id !== i.id))}
            onAdd={() => setItems(l => [...l, newItem(o.supplierName)])} onFinish={() => noteRef.current?.focus()} />
        </div>
      </Step>
      <div className="grid sm:grid-cols-2 gap-3 items-end">
        <CostInputs costs={costs} onChange={setCosts} auto={auto} cur={cur} />
        <div><label className={lbl}>Not</label><input ref={noteRef} value={note} onChange={e => setNote(e.target.value)} className={inp} /></div>
      </div>
    </Shell>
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
  <div className="rounded-xl bg-[#F5F9FD] px-2.5 py-1.5"><div className="text-[11px] text-slate-500">{k}</div><div className="text-[13px] font-semibold text-slate-800 tabular-nums break-words leading-snug">{v}</div></div>
);

/* ---------- Tedarikçiler (Satın Alma için; Müşteriler gibi liste + kart) ---------- */

type SupRow = { key: string; card?: PoSupplier; name: string; open: number; total: number; done: number; onTime: number; last?: string };

export const PoSuppliersPanel: React.FC<{
  orders: PurchaseOrder[]; /** Siparişler indi mi */ ready?: boolean; canEdit: boolean; onOpenOrder: (id: string) => void; newRequest?: number;
  /** Verilirse sipariş, tedarikçi kartının üstünde açılır (kart kapanmaz) */
  quotes?: Quote[]; meId?: string; people?: PoPerson[]; canDelete?: boolean; onSaved?: (p: PurchaseOrder) => void; onOpenQuote?: (quoteId: string) => void;
}> = ({ orders, ready = true, canEdit, onOpenOrder, newRequest, quotes, meId, people: given, canDelete, onSaved, onOpenQuote }) => {
  const [orderId, setOrderId] = useState<string | null>(null);
  const inPlace = !!(quotes && meId && onSaved);
  const [fetchedPeople, setFetchedPeople] = useState<PoPerson[] | null>(null);
  const people = fetchedPeople && fetchedPeople.length > (given?.length || 0) ? fetchedPeople : given || [];
  useEffect(() => { if (orderId && people.length < 2) fetchPurchaseAssignees().then(setFetchedPeople, () => undefined); }, [orderId]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => new Map(people.map(p => [p.id, p.fullName])), [people]);
  const rates = useRates(quotes || []);
  const order = orderId ? orders.find(o => o.id === orderId) || null : null;
  const [cards, setCards, cardsFresh] = useKept<PoSupplier[]>('po-suppliers');
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q);
  const [more, setMore] = useState(80);
  useEffect(() => setMore(80), [dq]);
  const [edit, setEdit] = useState<{ row?: SupRow; s: PoSupplier } | null>(null);
  const wide = useWide('lg');
  // Liste sayfa açılınca bir kez (~1300 satır, bir kez)
  useEffect(() => { fetchPoSuppliers().then(setCards, e => setErr((e as Error)?.message || 'Yüklenemedi')); }, []);
  useEffect(() => { if (newRequest && canEdit) setEdit({ s: { id: '', name: '' } }); }, [newRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  // Kartlar + sipariş verilmiş ama kartı olmayan adlar; sipariş sayıları ve termine uyma
  const rows = useMemo(() => {
    const m = new Map<string, SupRow>();
    (cards || []).forEach(c => m.set(supplierKey(c.name), { key: supplierKey(c.name), card: c, name: c.name, open: 0, total: 0, done: 0, onTime: 0 }));
    orders.forEach(o => {
      if (o.status === 'iptal') return;
      const k = supplierKey(o.supplierName);
      const r = m.get(k) || { key: k, name: o.supplierName.trim(), open: 0, total: 0, done: 0, onTime: 0 };
      r.total++; if (isOpenPo(o)) r.open++;
      const d = deliveredLate(o);
      if (d != null) { r.done++; if (d >= 0) r.onTime++; }
      if (!r.last || o.orderDate > r.last) r.last = o.orderDate;
      m.set(k, r);
    });
    const f = foldTr(dq.trim());
    return [...m.values()]
      .filter(r => !f || foldTr(`${r.name} ${r.card?.contact || ''} ${r.card?.phone || ''}`).includes(f))
      .sort((a, b) => b.open - a.open || b.total - a.total || a.name.localeCompare(b.name, 'tr'));
  }, [cards, orders, dq]);

  const save = async (s: PoSupplier) => {
    const r = await savePoSupplier(s);
    setCards(l => [r, ...(l || []).filter(x => x.id !== r.id)].sort((a, b) => a.name.localeCompare(b.name, 'tr')));
    setEdit(null);
  };
  // Kartta düzenleme: kayıttan sonra kart açık kalır, yeni bilgiyle
  const saveKeep = async (s: PoSupplier) => {
    const r = await savePoSupplier(s);
    setCards(l => [r, ...(l || []).filter(x => x.id !== r.id)].sort((a, b) => a.name.localeCompare(b.name, 'tr')));
    setEdit(e => (e ? { ...e, s: r } : e));
  };
  // Kart açılınca tedarikçinin tüm siparişleri (yeni üstte; bellekten, ek sorgu yok)
  const rowOrders = useMemo(() => (edit?.row ? orders.filter(o => supplierKey(o.supplierName) === edit.row!.key).sort((a, b) => b.orderDate.localeCompare(a.orderDate)) : []), [edit?.row, orders]);

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-3xl border border-[#E8EEF5] p-2 sm:p-2.5 flex gap-2 items-center">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Tedarikçi, yetkili, telefon…"
            className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#E3E9F1] bg-[#FAFBFD] text-sm focus:outline-none focus:ring-2 focus:ring-sky-100 focus:border-sky-200" />
        </div>
        {canEdit && (
          <button type="button" onClick={() => setEdit({ s: { id: '', name: '' } })} className={`h-10 px-4 rounded-xl ${primary} text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap`}>
            <Plus className="w-5 h-5" /> Tedarikçi ekle
          </button>
        )}
      </div>
      {err && <div className="text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
      {(!cards || (!ready && !orders.length) || (!cardsFresh && !rows.length)) && !err ? <div className="text-sm text-slate-400 inline-flex items-center gap-2 px-2"><Loader2 className="w-4 h-4 animate-spin" /> Yükleniyor…</div>
        : rows.length === 0 && err ? null : rows.length === 0 ? <Empty icon={Factory} text={q ? 'Bu aramaya uyan tedarikçi yok.' : 'Henüz tedarikçi yok. "Tedarikçi ekle" ile ekleyin.'} />
        : (
          <div className={`${card} overflow-hidden`}>
            {wide ? (
              <table className="w-full text-left text-sm">
                <thead className={theadCls}>
                  <tr className="[&>th]:py-3 [&>th]:px-3 [&>th]:text-[12px] [&>th]:font-bold [&>th]:whitespace-nowrap">
                    <th className="pl-5">Tedarikçi</th>
                    <th className="text-center">Açık</th>
                    <th className="text-center">Toplam</th>
                    <th className="text-center">Termine uyma</th>
                    <th className="pr-5">Son sipariş</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2EAF3]">
                  {rows.slice(0, more).map(r => {
                    const rate = r.done >= 3 ? Math.round((r.onTime / r.done) * 100) : null;
                    return (
                      <tr key={r.key} onClick={() => setEdit({ row: r, s: r.card || { id: '', name: r.name } })} className={`cursor-pointer ${rowCls}`}>
                        <td className="py-2.5 px-3 pl-5"><div className="font-extrabold text-[#0B2343] min-w-[13rem] leading-snug break-words">{r.name}</div></td>
                        <td className="py-2.5 px-3 text-center tabular-nums">{r.open ? <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 font-bold">{r.open}</span> : <span className="text-[#5E7491]">-</span>}</td>
                        <td className="py-2.5 px-3 text-center tabular-nums font-semibold text-[#173F73]">{r.total || '-'}</td>
                        <td className="py-2.5 px-3 text-center text-[13px] whitespace-nowrap">{rate == null ? <span className="text-[#5E7491]">{r.done ? `${r.onTime}/${r.done} · az veri` : '-'}</span>
                          : <span className={`font-bold ${rate >= 80 ? 'text-emerald-600' : rate >= 50 ? 'text-amber-600' : 'text-rose-600'}`}>%{rate} <span className="font-normal text-[#5E7491]">({r.onTime}/{r.done})</span></span>}</td>
                        <td className="py-2.5 px-3 pr-5 text-[13px] text-[#5E7491] tabular-nums whitespace-nowrap">{r.last ? fmt(r.last) : '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <div className="divide-y divide-[#E2EAF3]">
                {rows.slice(0, more).map(r => (
                  <button key={r.key} type="button" onClick={() => setEdit({ row: r, s: r.card || { id: '', name: r.name } })}
                    className="w-full text-left px-4 py-3 hover:bg-[#F8FAFC] flex items-center gap-3">
                    <span className="flex-1 min-w-0">
                      <span className="block font-extrabold text-[#0B2343] break-words leading-snug">{r.name}</span>
                      {r.total > 0 && <span className="block text-[12px] text-[#5E7491]">{r.total} sipariş{r.last ? ` · son ${fmt(r.last)}` : ''}</span>}
                    </span>
                    {r.open > 0 && <span className="shrink-0 px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 text-[12px] font-bold">{r.open} açık</span>}
                  </button>
                ))}
              </div>
            )}
            {rows.length > more && (
              <button type="button" onClick={() => setMore(m => m + 100)} className="w-full py-3 text-sm font-semibold text-sky-700 hover:bg-[#F8FAFC]">
                Daha fazla göster ({rows.length - more} tedarikçi daha) · aramak daha hızlı
              </button>
            )}
          </div>
        )}

      {edit && (edit.row || edit.s.id
        ? <SupplierAccount key={edit.row?.key || edit.s.id} init={edit.s} canEdit={canEdit} orders={rowOrders} onOpenOrder={id => { if (inPlace) setOrderId(id); else { setEdit(null); onOpenOrder(id); } }} onSave={saveKeep} onClose={() => setEdit(null)} />
        : <SupplierEditor init={edit.s} canEdit={canEdit} orders={[]} onOpenOrder={() => undefined} onSave={save} onClose={() => setEdit(null)} />)}
      {/* Sipariş, kartın üstünde açılır; kapatınca kart yerinde kalır */}
      {order && inPlace && (
        <OrderDetail o={order} orders={orders} onOpenOrder={setOrderId} quotes={quotes!} people={people} names={names} meId={meId!} canEdit={canEdit} canDelete={!!canDelete}
          suppliers={cards || []} rates={rates}
          onSaved={onSaved!} onOpenQuote={onOpenQuote} onClose={() => setOrderId(null)} />
      )}
    </div>
  );
};

const SupplierEditor: React.FC<{ init: PoSupplier; canEdit: boolean; orders: PurchaseOrder[]; onOpenOrder: (id: string) => void; onSave: (s: PoSupplier) => Promise<void>; onClose: () => void }> = ({ init, canEdit, orders, onOpenOrder, onSave, onClose }) => {
  const [s, setS] = useState<PoSupplier>(init);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const ph = waPhone(s.phone);
  const f = (k: keyof PoSupplier, label: string, ph2: string, mode?: 'tel' | 'email') => (
    <div><label className={lbl}>{label}</label><input value={s[k] || ''} disabled={!canEdit} inputMode={mode} onChange={e => setS({ ...s, [k]: e.target.value })} placeholder={ph2} className={inp} /></div>
  );
  const submit = () => {
    if (!s.name.trim()) { setErr('Firma adını yazın.'); return; }
    setBusy(true); setErr('');
    onSave(s).catch(e => { setErr((e as Error)?.message?.includes('duplicate') ? 'Bu adla tedarikçi zaten var.' : (e as Error)?.message || 'Kaydedilemedi'); setBusy(false); });
  };
  return (
    <Shell title={init.id ? init.name : init.name || 'Yeni tedarikçi'} sub={init.id ? 'Tedarikçi kartı' : init.name ? 'Kartı yok; bilgileri girip kaydedin' : 'Satın Alma tedarikçisi'} onClose={onClose}
      footer={canEdit ? <div className="flex items-center gap-3">
        {err ? <div className="flex-1 text-xs text-rose-600 bg-rose-50 rounded-lg px-3 py-2">{err}</div> : <span className="flex-1" />}
        <button type="button" onClick={onClose} className={`h-11 px-5 rounded-xl ${ghost} text-sm font-semibold`}>Vazgeç</button>
        <button type="button" onClick={submit} disabled={busy} className={`h-11 px-6 rounded-xl ${primary} font-semibold inline-flex items-center gap-2 disabled:opacity-50`}>{busy && <Loader2 className="w-4 h-4 animate-spin" />}Kaydet</button>
      </div> : undefined}>
      <div className="grid sm:grid-cols-2 gap-3">
        {f('name', 'Firma adı', 'Ör. Baymak')}
        {f('contact', 'Yetkili', 'Ör. Ahmet Bey')}
        {f('phone', 'Telefon', '0532 …', 'tel')}
        {f('email', 'E-posta', 'ornek@firma.com', 'email')}
        {f('street', 'Cadde', '')}
        {f('lane', 'Sokak', '')}
        {f('district', 'İlçe', '')}
        {f('province', 'İl', '')}
        {f('postalCode', 'Posta kodu', '')}
        {f('taxOffice', 'Vergi dairesi', '')}
        {f('taxNo', 'Vergi no', '')}
      </div>
      <div><label className={lbl}>Not</label><input value={s.note || ''} disabled={!canEdit} onChange={e => setS({ ...s, note: e.target.value })} placeholder="Ör. ödeme vadesi, hangi ürünler" className={inp} /></div>
      {ph && (
        <div className="flex gap-2">
          <a href={`tel:+${ph}`} className={`h-10 px-4 rounded-xl ${ghost} text-sm font-semibold inline-flex items-center gap-1.5`}><Phone className="w-4 h-4 text-sky-600" /> Ara</a>
          <a href={`https://wa.me/${ph}`} target="_blank" rel="noreferrer" className={`h-10 px-4 rounded-xl ${ghost} text-sm font-semibold inline-flex items-center gap-1.5`}><MessageCircle className="w-4 h-4 text-emerald-600" /> WhatsApp</a>
        </div>
      )}
      {orders.length > 0 && (
        <div>
          <label className={lbl}>Son siparişler</label>
          <div className={`${card} overflow-hidden`}>
            {orders.map(o => (
              <button key={o.id} type="button" onClick={() => onOpenOrder(o.id)} className="w-full text-left px-3 py-2 border-b border-[#F1F4F8] last:border-0 flex items-center gap-2 hover:bg-[#F8FAFC]">
                <span className="text-[12.5px] text-slate-400 w-20 shrink-0">{fmt(o.orderDate)}</span>
                <span className="flex-1 min-w-0 break-words leading-snug text-[13px] text-slate-700">{o.customerName || 'Stok'} <span className="text-slate-400">· {o.items.length} kalem</span></span>
                <StageTag o={o} />
              </button>
            ))}
          </div>
        </div>
      )}
    </Shell>
  );
};

/* ---------- Tedarikçi kartı (Müşteri kartı gibi: özet, sekmeler, siparişler, malzemeler, müşteriler) ---------- */

const ACARD = 'bg-white rounded-3xl border border-white shadow-[0_14px_34px_-24px_rgba(15,60,120,0.55)]';
type SupTab = 'info' | 'orders' | 'items' | 'customers';
const moneyText = (t: Partial<Record<PoCurrency, number>>) => (Object.keys(t) as PoCurrency[]).filter(c => t[c]).map(c => `${trMoney(t[c]!)} ${CUR[c]}`).join(' + ');
const addTotals = (a: Partial<Record<PoCurrency, number>>, b: Partial<Record<PoCurrency, number>>) => {
  const r = { ...a };
  (Object.keys(b) as PoCurrency[]).forEach(c => { r[c] = (r[c] || 0) + (b[c] || 0); });
  return r;
};

const SupplierAccount: React.FC<{ init: PoSupplier; canEdit: boolean; orders: PurchaseOrder[]; onOpenOrder: (id: string) => void; onSave: (s: PoSupplier) => Promise<void>; onClose: () => void }> = ({ init, canEdit, orders, onOpenOrder, onSave, onClose }) => {
  const [tab, setTab] = useState<SupTab>('orders');
  const [edit, setEdit] = useState<PoSupplier | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(60);
  const s = init;
  const ph = waPhone(s.phone);
  const live = orders.filter(o => o.status !== 'iptal');
  const openN = live.filter(isOpenPo).length;
  const delivered = live.map(deliveredLate).filter((d): d is number => d != null);
  const onTime = delivered.filter(d => d >= 0).length;
  const total = live.reduce((t, o) => addTotals(t, costTotals(o)), {} as Partial<Record<PoCurrency, number>>);
  const last = live[0]?.orderDate;

  // Sipariş verilen malzemeler: her kalem, hangi müşteri için, ne zaman
  const f = foldTr(q.trim());
  const lines = useMemo(() => live.flatMap(o => o.items.map(i => ({ o, i }))), [orders]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownLines = lines.filter(({ o, i }) => !f || foldTr(`${i.name} ${i.code || ''} ${o.customerName || 'stok'}`).includes(f));
  // Siparişler sekmesinde durum süzgeci: Tümü / Açık / Tamamlanan / İptal
  const [ost, setOst] = useState<'all' | 'open' | 'done' | 'cancel'>('all');
  const ostOf = (o: PurchaseOrder) => (o.status === 'iptal' ? 'cancel' : isOpenPo(o) ? 'open' : 'done');
  const ostN = { all: orders.length, open: 0, done: 0, cancel: 0 };
  orders.forEach(o => { ostN[ostOf(o)]++; });
  const shownOrders = live.concat(orders.filter(o => o.status === 'iptal')).filter(o => ost === 'all' || ostOf(o) === ost).filter(o => !f || foldTr(`${o.customerName || 'stok'} ${o.items.map(i => `${i.name} ${i.code || ''}`).join(' ')}`).includes(f));
  // Kimin için: müşteri başına sipariş sayısı, kalem, son tarih
  const forWhom = useMemo(() => {
    const m = new Map<string, { name: string; n: number; items: number; last: string; total: Partial<Record<PoCurrency, number>> }>();
    live.forEach(o => {
      const name = o.customerName?.trim() || 'Stok için';
      const k = foldTr(name);
      const r = m.get(k) || { name, n: 0, items: 0, last: '', total: {} };
      r.n++; r.items += o.items.length; if (o.orderDate > r.last) r.last = o.orderDate; r.total = addTotals(r.total, costTotals(o));
      m.set(k, r);
    });
    return [...m.values()].sort((a, b) => b.n - a.n || b.last.localeCompare(a.last));
  }, [orders]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    if (!edit) return;
    if (!edit.name.trim()) { setErr('Firma adını yazın.'); return; }
    setBusy(true); setErr('');
    onSave(edit).then(() => setEdit(null), e => setErr((e as Error)?.message?.includes('duplicate') ? 'Bu adla tedarikçi zaten var.' : (e as Error)?.message || 'Kaydedilemedi')).finally(() => setBusy(false));
  };

  const tabBtn = (t: SupTab, label: string, n?: number) => (
    <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setLimit(60); }}
      className={`relative shrink-0 px-3 sm:px-4 pt-3 pb-2.5 text-[13px] sm:text-sm font-extrabold whitespace-nowrap ${tab === t ? 'text-brand-700' : 'text-slate-500 hover:text-slate-800'}`}>
      {label}{n != null && <span className="ml-1 tabular-nums font-bold opacity-80">({n})</span>}
      {tab === t && <span className="absolute left-2 right-2 -bottom-px h-[3px] rounded-full bg-brand-600" />}
    </button>
  );
  const stat = (Icon: React.ElementType, label: string, value: string, sub: string, ring: string, onClick?: () => void) => (
    <button type="button" onClick={onClick} className={`${ACARD} w-full h-full text-left flex items-center gap-3 p-3 min-w-0 ${onClick ? '' : 'cursor-default'}`}>
      <span className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${ring}`}><Icon className="w-5 h-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] sm:text-xs font-bold text-slate-500 truncate">{label}</span>
        <span className="block font-black tabular-nums text-base sm:text-lg text-slate-900 break-words leading-tight">{value}</span>
        <span className="block text-[11px] text-slate-500 truncate">{sub}</span>
      </span>
    </button>
  );
  const infoRow = (Icon: React.ElementType, label: string, value?: React.ReactNode) => (
    <div className="flex items-center gap-3 py-2.5 border-t border-slate-100 first:border-t-0">
      <Icon className="w-4 h-4 text-slate-500 shrink-0" />
      <span className="w-24 sm:w-32 shrink-0 text-[13px] text-slate-500">{label}</span>
      <span className="min-w-0 flex-1 text-[13px] sm:text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">{value || '—'}</span>
    </div>
  );
  const fld = (k: keyof PoSupplier, label: string, mode?: 'tel' | 'email') => edit && (
    <div><label className={lbl}>{label}</label><input value={(edit[k] as string) || ''} inputMode={mode} onChange={e => setEdit({ ...edit, [k]: e.target.value })} className={inp} /></div>
  );
  const search = (ph2: string) => (
    <div className="relative">
      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={ph2} className="w-full h-9 pl-9 pr-3 rounded-xl border border-[#E3E9F1] bg-[#FAFBFD] text-sm focus:outline-none focus:ring-2 focus:ring-sky-100" />
    </div>
  );
  const more = (n: number) => n > limit && <button type="button" onClick={() => setLimit(l => l + 100)} className="w-full py-2.5 text-xs font-semibold text-sky-700">Daha fazla göster ({n - limit})</button>;
  const addr = addressLine(s), tax = taxLine(s);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-stretch sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-[#F1F6FC] w-full sm:max-w-5xl sm:rounded-3xl shadow-2xl h-full sm:h-auto sm:max-h-[94vh] flex flex-col overflow-hidden">
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-br from-[#0b2a4c] to-[#15457a] text-white pt-safe-4">
          <div className="flex items-start sm:items-center gap-3">
            <span className="w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0"><Factory className="w-6 h-6 sm:w-7 sm:h-7 text-sky-100" /></span>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] text-sky-200/80 font-bold uppercase tracking-wide">Tedarikçi kartı</div>
              <h3 className="font-black text-lg sm:text-2xl tracking-tight leading-tight break-words">{s.name}</h3>
              <p className="text-xs sm:text-sm text-sky-200/90 break-words">{[s.contact, s.phone, s.province].filter(Boolean).join(' · ') || 'İletişim bilgisi yok'}</p>
            </div>
            {ph && <a href={`tel:+${ph}`} aria-label="Ara" className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 shrink-0"><Phone className="w-4 h-4" /></a>}
            {ph && <a href={`https://wa.me/${ph}`} target="_blank" rel="noreferrer" aria-label="WhatsApp" className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 shrink-0"><MessageCircle className="w-4 h-4" /></a>}
            <button type="button" onClick={onClose} aria-label="Kapat" className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 shrink-0"><X className="w-5 h-5" /></button>
          </div>
        </div>

        <div className="p-3 sm:p-5 space-y-3 sm:space-y-4 overflow-y-auto flex-1">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
            {stat(Truck, 'Toplam sipariş', String(live.length), `${openN} açık`, 'bg-sky-50 text-sky-700', () => setTab('orders'))}
            {stat(PackageCheck, 'Malzeme kalemi', String(lines.length), `${forWhom.length} müşteri/iş için`, 'bg-emerald-50 text-emerald-600', () => setTab('items'))}
            {stat(AlarmClock, 'Termine uyma', delivered.length >= 3 ? `%${Math.round((onTime / delivered.length) * 100)}` : delivered.length ? `${onTime}/${delivered.length}` : '—', delivered.length >= 3 ? `${onTime}/${delivered.length} zamanında` : 'az veri', 'bg-amber-50 text-amber-600')}
            {stat(CheckCircle2, 'Alış toplamı', moneyText(total) || '—', last ? `son sipariş ${fmt(last)}` : 'sipariş yok', 'bg-indigo-50 text-indigo-600')}
          </div>

          <section className={`${ACARD} overflow-hidden`}>
            <div className="flex px-2 sm:px-3 border-b border-slate-200 overflow-x-auto no-scrollbar">
              {tabBtn('orders', 'Siparişler', orders.length)}
              {tabBtn('items', 'Malzemeler', lines.length)}
              {tabBtn('customers', 'Kimin için', forWhom.length)}
              {tabBtn('info', 'Genel bilgiler')}
            </div>
            <div className="p-3 sm:p-4 space-y-3 min-w-0">
              {tab === 'orders' && (orders.length === 0 ? <p className="text-sm text-slate-500 py-4 text-center">Bu tedarikçiye sipariş verilmedi.</p> : <>
                {search('Müşteri, ürün, kod…')}
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                  {([['all', 'Tümü'], ['open', 'Açık'], ['done', 'Tamamlanan'], ['cancel', 'İptal']] as const).filter(([k]) => k !== 'cancel' || ostN.cancel > 0).map(([k, l]) => (
                    <button key={k} type="button" onClick={() => { setOst(k); setLimit(60); }} aria-pressed={ost === k}
                      className={`shrink-0 h-8 px-3 rounded-full border text-[12.5px] font-semibold whitespace-nowrap ${ost === k ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-slate-200 text-slate-600'}`}>
                      {l} <span className="opacity-70 tabular-nums">{ostN[k]}</span>
                    </button>
                  ))}
                </div>
                {shownOrders.length === 0 && <p className="text-sm text-slate-500 py-3 text-center">Bu süzgece uyan sipariş yok.</p>}
                <div className="rounded-2xl border border-[#E2EAF3] divide-y divide-[#EEF3F9] overflow-hidden">
                  {shownOrders.slice(0, limit).map(o => {
                    const t = moneyText(costTotals(o));
                    return (
                      <button key={o.id} type="button" onClick={() => onOpenOrder(o.id)} className="w-full text-left px-3 py-2.5 flex items-start gap-3 hover:bg-[#F8FAFC]">
                        <span className="hidden sm:block text-[12px] text-slate-500 w-[72px] shrink-0 tabular-nums pt-0.5">{fmt(o.orderDate)}</span>
                        <span className="flex-1 min-w-0">
                          <span className="block font-semibold text-slate-800 break-words leading-snug">{o.customerName || 'Stok için'}</span>
                          <span className="block text-[12px] text-slate-500 break-words leading-snug">{o.items.map(i => `${i.name} × ${i.qty}`).join(', ') || 'Kalem yok'}</span>
                          <span className="block text-[11.5px] text-slate-400"><span className="sm:hidden">Sipariş {fmt(o.orderDate)} · </span>Termin {fmt(o.dueDate)}{o.deliveredAt ? ` · geldi ${fmt(o.deliveredAt)}` : ''}</span>
                        </span>
                        <span className="shrink-0 text-right space-y-1">
                          <StageTag o={o} />
                          {t && <span className="block text-[12px] font-semibold text-slate-700 tabular-nums">{t}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {more(shownOrders.length)}
              </>)}

              {tab === 'items' && (lines.length === 0 ? <p className="text-sm text-slate-500 py-4 text-center">Sipariş verilen malzeme yok.</p> : <>
                {search('Ürün, kod, müşteri…')}
                <div className="rounded-2xl border border-[#E2EAF3] overflow-hidden">
                  <div className="hidden sm:grid grid-cols-[1fr_minmax(0,0.8fr)_90px_80px] gap-3 px-3 py-2 bg-[#F8FAFC] text-[11px] font-semibold text-slate-600">
                    <span>Malzeme</span><span>Kimin için</span><span className="text-right">Adet</span><span className="text-right">Tarih</span>
                  </div>
                  {shownLines.slice(0, limit).map(({ o, i }) => (
                    <button key={`${o.id}-${i.id}`} type="button" onClick={() => onOpenOrder(o.id)} className="w-full text-left grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_minmax(0,0.8fr)_90px_80px] gap-x-3 px-3 py-2 border-t border-[#F1F4F8] first:border-t-0 hover:bg-[#F8FAFC] items-center">
                      <span className="min-w-0 text-[13px] text-slate-800 break-words leading-snug">{i.name}{i.code ? <span className="block text-[11px] font-semibold text-slate-500">{i.code}</span> : null}
                        <span className="sm:hidden block text-[12px] text-slate-500">→ {o.customerName || 'Stok için'} · {fmt(o.orderDate)}</span></span>
                      <span className="hidden sm:block min-w-0 text-[12.5px] text-slate-600 break-words leading-snug">{o.customerName || 'Stok için'}</span>
                      <span className="text-right text-[13px] tabular-nums whitespace-nowrap">{i.qty} {i.unit}{i.price ? <span className="block text-[11px] text-slate-500">{trMoney(i.price)} {CUR[o.currency]}</span> : null}</span>
                      <span className="hidden sm:block text-right text-[12px] text-slate-500 tabular-nums">{fmt(o.orderDate)}</span>
                    </button>
                  ))}
                </div>
                {more(shownLines.length)}
              </>)}

              {tab === 'customers' && (forWhom.length === 0 ? <p className="text-sm text-slate-500 py-4 text-center">Sipariş yok.</p> : (
                <div className="rounded-2xl border border-[#E2EAF3] divide-y divide-[#EEF3F9] overflow-hidden">
                  {forWhom.map(r => (
                    <button key={r.name} type="button" onClick={() => { setQ(r.name === 'Stok için' ? 'stok' : r.name); setTab('orders'); }} className="w-full text-left px-3 py-2.5 flex items-center gap-3 hover:bg-[#F8FAFC]">
                      <span className="flex-1 min-w-0">
                        <span className="block font-semibold text-slate-800 break-words leading-snug">{r.name}</span>
                        <span className="block text-[12px] text-slate-500">{r.n} sipariş · {r.items} kalem · son {fmt(r.last)}</span>
                      </span>
                      {moneyText(r.total) && <span className="shrink-0 text-[12.5px] font-semibold text-slate-700 tabular-nums">{moneyText(r.total)}</span>}
                    </button>
                  ))}
                </div>
              ))}

              {tab === 'info' && (edit ? (
                <div className="space-y-3">
                  <div className="grid sm:grid-cols-2 gap-3">
                    {fld('name', 'Firma adı')}{fld('contact', 'Yetkili')}{fld('phone', 'Telefon', 'tel')}{fld('email', 'E-posta', 'email')}
                    {fld('street', 'Cadde')}{fld('lane', 'Sokak')}{fld('district', 'İlçe')}{fld('province', 'İl')}
                    {fld('postalCode', 'Posta kodu')}{fld('taxOffice', 'Vergi dairesi')}{fld('taxNo', 'Vergi no')}
                  </div>
                  {fld('note', 'Not')}
                  {err && <div className="text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
                  <div className="flex gap-2">
                    <button type="button" onClick={() => { setEdit(null); setErr(''); }} className={`flex-1 h-10 rounded-xl ${ghost} text-sm font-semibold`}>Vazgeç</button>
                    <button type="button" onClick={save} disabled={busy} className={`flex-1 h-10 rounded-xl ${primary} text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50`}>{busy && <Loader2 className="w-4 h-4 animate-spin" />}Kaydet</button>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="font-black text-slate-900 flex-1">Tedarikçi bilgileri</span>
                    {canEdit && <button type="button" onClick={() => setEdit({ ...s })} aria-label="Düzenle" className="w-8 h-8 rounded-lg bg-brand-50 text-brand-700 flex items-center justify-center hover:bg-brand-100"><Pencil className="w-4 h-4" /></button>}
                  </div>
                  {infoRow(Factory, 'Firma adı', s.name)}
                  {infoRow(MessageCircle, 'Yetkili', s.contact)}
                  {infoRow(Phone, 'Telefon', s.phone && <a href={`tel:+${ph}`} className="text-brand-700 hover:underline">{s.phone}</a>)}
                  {infoRow(MessageCircle, 'E-posta', s.email && <a href={`mailto:${s.email}`} className="text-brand-700 hover:underline break-all">{s.email}</a>)}
                  {addr && infoRow(Warehouse, 'Adres', addr)}
                  {tax && infoRow(Paperclip, 'Vergi', tax)}
                  {s.mikroCode && infoRow(Paperclip, 'Mikro kodu', s.mikroCode)}
                  {infoRow(Pencil, 'Not', s.note)}
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

/** Bildirimden açılan sipariş: bulunulan sayfanın (bildirim kutusunun) üstünde geniş pencerede; kapatınca altta kalan yerinde durur */
export const PurchaseOverlay: React.FC<{
  o: PurchaseOrder; orders: PurchaseOrder[]; quotes: Quote[]; meId: string; people: PoPerson[]; canEdit: boolean; canDelete: boolean;
  onSaved: (o: PurchaseOrder) => void; onOpenQuote?: (id: string) => void; onClose: () => void;
}> = ({ o, orders, quotes, meId, people: given, canEdit, canDelete, onSaved, onOpenQuote, onClose }) => {
  const [fetched, setFetched] = useState<PoPerson[] | null>(null);
  const people = fetched && fetched.length > given.length ? fetched : given;
  useEffect(() => { if (people.length < 2) fetchPurchaseAssignees().then(setFetched, () => undefined); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => new Map(people.map(p => [p.id, p.fullName])), [people]);
  const [keptSuppliers, setSuppliers] = useKept<PoSupplier[]>('po-suppliers');
  const suppliers = keptSuppliers || NO_SUPPLIERS;
  useEffect(() => { fetchPoSuppliers().then(setSuppliers, () => undefined); }, []);
  const rates = useRates(quotes);
  // "Bu teklifin diğer siparişleri"ne dokununca aynı pencerede o siparişe geçer
  const [id, setId] = useState(o.id);
  const cur = id === o.id ? o : orders.find(x => x.id === id) || o;
  return (
    <OrderDetail wide o={cur} orders={orders} onOpenOrder={setId} quotes={quotes} people={people} names={names} meId={meId} canEdit={canEdit} canDelete={canDelete}
      suppliers={suppliers} rates={rates}
      onSaved={onSaved} onOpenQuote={onOpenQuote} onClose={onClose} />
  );
};
