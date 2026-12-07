/**
 * Satın Alma takibi: müşteri işi için tedarikçiye verilen siparişler, terminler, teslim alma.
 * Veri kullanımı: açılışta tek sorgu (açıklar + son 90 günün kapananları, en fazla 300), sonra canlı güncelleme
 * (değişen tek kayıt getirilir). Günlük eşitlemeye (db.ts) girmez.
 */
import { supabase } from './supabase';

export type PoStatus = 'acik' | 'kismi' | 'geldi' | 'iptal';
export type PoCurrency = 'TRY' | 'USD' | 'EUR';

export interface PoItem { id: string; name: string; code?: string; qty: number; unit: string; received: number }
/** Maliyet kalemi (ürün bedeli, nakliye, gümrük …); her kalemin kendi para birimi */
export interface PoCost { id: string; label: string; amount: number; currency: PoCurrency }
export const COST_LABELS = ['Ürün bedeli', 'Nakliye', 'Gümrük', 'Montaj', 'Diğer'];
export interface DueChange { from: string | null; to: string | null; reason?: string; at: string; by?: string }

export interface PurchaseOrder {
  id: string;
  supplierName: string;
  customerName?: string;
  quoteId?: string | null;
  orderNo?: string;
  items: PoItem[];
  amount?: number | null;
  currency: PoCurrency;
  /** Fabrikadan müşteriye direkt sevk (depoya gelmez) */
  shipDirect: boolean;
  costs: PoCost[];
  orderDate: string;
  dueDate?: string | null;
  dueHistory: DueChange[];
  status: PoStatus;
  note?: string;
  assignedTo?: string | null;
  /** Siparişi tedarikçiye veren kişi */
  orderedBy?: string | null;
  createdBy?: string | null;
  deliveredAt?: string | null;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

type Row = Record<string, any>;
const fromRow = (r: Row): PurchaseOrder => ({
  id: r.id, supplierName: r.supplier_name, customerName: r.customer_name ?? undefined, quoteId: r.quote_id,
  orderNo: r.order_no ?? undefined, items: r.items || [], amount: r.amount == null ? null : Number(r.amount),
  currency: r.currency || 'TRY', shipDirect: !!r.ship_direct, costs: r.costs || [], orderDate: r.order_date, dueDate: r.due_date, dueHistory: r.due_history || [],
  status: r.status, note: r.note ?? undefined, assignedTo: r.assigned_to, orderedBy: r.ordered_by, createdBy: r.created_by,
  deliveredAt: r.delivered_at, deletedAt: r.deleted_at ?? null, createdAt: r.created_at, updatedAt: r.updated_at,
});

const must = <T,>(res: { data: T; error: any }): T => { if (res.error) throw res.error; return res.data; };

export async function fetchPurchases(): Promise<PurchaseOrder[]> {
  const since = new Date(Date.now() - 90 * 86400000).toISOString();
  const data = must(await supabase.from('purchase_orders').select('*').is('deleted_at', null)
    .or(`status.in.(acik,kismi),created_at.gte.${since}`)
    .order('created_at', { ascending: false }).limit(300));
  return (data || []).map(fromRow);
}

export async function fetchPurchase(id: string): Promise<PurchaseOrder | null> {
  const data = must(await supabase.from('purchase_orders').select('*').eq('id', id).maybeSingle());
  return data ? fromRow(data) : null;
}

export interface PoPerson { id: string; fullName: string }
export async function fetchPurchaseAssignees(): Promise<PoPerson[]> {
  const data = must(await supabase.rpc('purchase_assignees'));
  return ((data || []) as Row[]).map(r => ({ id: r.id, fullName: r.full_name }));
}

export type PoInput = Pick<PurchaseOrder, 'supplierName' | 'customerName' | 'quoteId' | 'orderNo' | 'items' | 'amount' | 'currency' | 'shipDirect' | 'costs' | 'orderDate' | 'dueDate' | 'note' | 'assignedTo' | 'orderedBy'>;

const toRow = (p: Partial<PoInput & Pick<PurchaseOrder, 'status' | 'dueHistory'>>): Row => {
  const r: Row = {};
  if (p.supplierName !== undefined) r.supplier_name = p.supplierName.trim();
  if (p.customerName !== undefined) r.customer_name = p.customerName?.trim() || null;
  if (p.quoteId !== undefined) r.quote_id = p.quoteId || null;
  if (p.orderNo !== undefined) r.order_no = p.orderNo?.trim() || null;
  if (p.items !== undefined) r.items = p.items;
  if (p.amount !== undefined) r.amount = p.amount || null;
  if (p.currency !== undefined) r.currency = p.currency;
  if (p.shipDirect !== undefined) r.ship_direct = p.shipDirect;
  if (p.costs !== undefined) r.costs = p.costs.filter(c => c.amount > 0);
  if (p.orderDate !== undefined) r.order_date = p.orderDate;
  if (p.dueDate !== undefined) r.due_date = p.dueDate || null;
  if (p.note !== undefined) r.note = p.note?.trim() || null;
  if (p.assignedTo !== undefined) r.assigned_to = p.assignedTo || null;
  if (p.orderedBy !== undefined) r.ordered_by = p.orderedBy || null;
  if (p.status !== undefined) r.status = p.status;
  if (p.dueHistory !== undefined) r.due_history = p.dueHistory;
  return r;
};

export async function createPurchase(p: PoInput): Promise<PurchaseOrder> {
  return fromRow(must(await supabase.from('purchase_orders').insert(toRow(p)).select('*').single()));
}

export async function patchPurchase(id: string, p: Partial<PoInput & Pick<PurchaseOrder, 'status' | 'dueHistory'>>): Promise<PurchaseOrder> {
  return fromRow(must(await supabase.from('purchase_orders').update(toRow(p)).eq('id', id).select('*').single()));
}

/** Silme yumuşak: tarih yazılır, kayıt veritabanında kalır */
export async function removePurchase(id: string): Promise<PurchaseOrder> {
  return fromRow(must(await supabase.from('purchase_orders').update({ deleted_at: new Date().toISOString() }).eq('id', id).select('*').single()));
}

export function subscribePurchases(onChange: (id: string) => void): () => void {
  const ch = supabase.channel('enyap-purchases')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_orders' }, (p: any) => onChange(p.new?.id || p.old?.id))
    .subscribe();
  return () => { supabase.removeChannel(ch); };
}

/* ---- Termin hesapları (ekran ve rozet aynı kuralı kullanır) ---- */

const pad = (n: number) => String(n).padStart(2, '0');
export const todayIso = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Termine kalan gün (negatif = gecikti); termin yoksa null */
export const daysLeft = (due?: string | null, today = todayIso()): number | null =>
  due ? Math.round((Date.parse(due) - Date.parse(today)) / 86400000) : null;

export const isOpenPo = (p: Pick<PurchaseOrder, 'status'>) => p.status === 'acik' || p.status === 'kismi';

export type Lane = 'late' | 'today' | 'week' | 'later' | 'nodue';
export const LANES: { key: Lane; label: string; hint: string }[] = [
  { key: 'late', label: 'Gecikti', hint: 'Termini geçti, gelmedi' },
  { key: 'today', label: 'Bugün', hint: 'Termini bugün' },
  { key: 'week', label: 'Bu hafta', hint: '7 gün içinde' },
  { key: 'later', label: 'Sonra', hint: '7 günden sonra' },
  { key: 'nodue', label: 'Termin yok', hint: 'Tedarikçiden termin alın' },
];
export const laneOf = (p: Pick<PurchaseOrder, 'dueDate'>, today = todayIso()): Lane => {
  const d = daysLeft(p.dueDate, today);
  if (d == null) return 'nodue';
  if (d < 0) return 'late';
  if (d === 0) return 'today';
  if (d <= 7) return 'week';
  return 'later';
};

/** Teslim oranı (kalem adetlerinden; kalem yoksa durumdan) */
export const progressOf = (p: Pick<PurchaseOrder, 'items' | 'status'>): number => {
  if (p.status === 'geldi') return 1;
  const total = p.items.reduce((s, i) => s + (i.qty || 0), 0);
  if (!total) return 0;
  return Math.min(1, p.items.reduce((s, i) => s + Math.min(i.received || 0, i.qty || 0), 0) / total);
};

/** Bana düşen acil iş (menü rozeti): takibi bende (yoksa ben girdim) olan, gecikmiş ya da bugün termini olan açık sipariş */
export const isUrgentFor = (p: PurchaseOrder, meId: string, today = todayIso()) => {
  if (!isOpenPo(p) || (p.assignedTo || p.createdBy) !== meId) return false;
  const d = daysLeft(p.dueDate, today);
  return d != null && d <= 0;
};

/** Maliyet toplamı para birimine göre (eski kayıtta yalnız "amount" varsa o) */
export const costTotals = (p: Pick<PurchaseOrder, 'costs' | 'amount' | 'currency'>): Partial<Record<PoCurrency, number>> => {
  const t: Partial<Record<PoCurrency, number>> = {};
  if (p.costs.length) p.costs.forEach(c => { t[c.currency] = (t[c.currency] || 0) + (c.amount || 0); });
  else if (p.amount) t[p.currency] = p.amount;
  return t;
};
