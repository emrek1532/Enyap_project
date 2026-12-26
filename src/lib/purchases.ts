/**
 * Satın Alma takibi: müşteri işi için tedarikçiye verilen siparişler, terminler, teslim alma.
 * Veri kullanımı: açılışta tek sorgu (açıklar + son 90 günün kapananları, en fazla 300), sonra canlı güncelleme
 * (değişen tek kayıt getirilir). Günlük eşitlemeye (db.ts) girmez.
 */
import { supabase } from './supabase';
import { onRejoin } from './wake';
import { foldTr } from './materials';
import type { Quote } from '../types';
import { CariInfo, CariInfoRow, mergeInfo, nameKey } from './cariInfo';

export type PoStatus = 'acik' | 'kismi' | 'geldi' | 'iptal';
export type PoCurrency = 'TRY' | 'USD' | 'EUR';

/** price: alış birim fiyatı (KDV hariç, siparişin para biriminde; isteğe bağlı) */
export interface PoItem {
  id: string; name: string; code?: string; qty: number; unit: string; received: number; price?: number;
  /** Malzemeler'deki liste fiyatı (kendi para biriminde) ve alış iskontosu (%); alış = liste × (1 − iskonto), sipariş para birimine çevrilir */
  listPrice?: number; listCur?: PoCurrency; disc?: number;
}
/** Maliyet kalemi (ürün bedeli, nakliye, gümrük …); her kalemin kendi para birimi */
export interface PoCost { id: string; label: string; amount: number; currency: PoCurrency }
/** Takip notu: "Aradım, cuma çıkacak dedi" */
export interface FollowNote { at: string; by?: string; text: string }
/** Teslim alma bilgisi */
export type ReceiptIssue = 'yok' | 'eksik' | 'hasarli';
export interface Receipt { by?: string | null; at: string; waybillNo?: string; issue?: ReceiptIssue; issueNote?: string }
/** Belge: sipariş formu, proforma, irsaliye, fatura, diğer */
export type PoFileKind = 'siparis' | 'proforma' | 'irsaliye' | 'fatura' | 'diger';
export const FILE_KINDS: [PoFileKind, string][] = [['siparis', 'Sipariş formu'], ['proforma', 'Proforma'], ['irsaliye', 'İrsaliye'], ['fatura', 'Fatura'], ['diger', 'Diğer']];
export interface PoFile { path: string; name: string; type: string; size: number; kind: PoFileKind; at?: string }
/** Silme isteği (yönetici olmayan): yönetici onaylarsa silinir */
export interface RemoveRequest { by: string; byName?: string; at: string; reason: string }
export interface DueChange { from: string | null; to: string | null; reason?: string; at: string; by?: string }

/** Gecikme sebebi: yalnız `due` şimdiki termine eşitse geçerli (termin değişip yine gecikirse yeniden sorulur) */
export interface LateReason { due: string; text: string; at: string; by?: string }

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
  /** Tedarikçi siparişi ve termini teyit etti */
  confirmedAt?: string | null;
  /** Tedarikçi sevk etti (yolda) */
  shippedAt?: string | null;
  receipt?: Receipt | null;
  invoiceNo?: string;
  invoiceDate?: string | null;
  mikroDone: boolean;
  followLog: FollowNote[];
  files: PoFile[];
  deletedAt?: string | null;
  removeRequest?: RemoveRequest | null;
  lateReason?: LateReason | null;
  createdAt: string;
  updatedAt: string;
}

type Row = Record<string, any>;
export const fromRow = (r: Row): PurchaseOrder => ({
  id: r.id, supplierName: r.supplier_name, customerName: r.customer_name ?? undefined, quoteId: r.quote_id,
  orderNo: r.order_no ?? undefined, items: r.items || [], amount: r.amount == null ? null : Number(r.amount),
  currency: r.currency || 'TRY', shipDirect: !!r.ship_direct, costs: r.costs || [], orderDate: r.order_date, dueDate: r.due_date, dueHistory: r.due_history || [],
  status: r.status, note: r.note ?? undefined, assignedTo: r.assigned_to, orderedBy: r.ordered_by, createdBy: r.created_by,
  deliveredAt: r.delivered_at, confirmedAt: r.confirmed_at ?? null, shippedAt: r.shipped_at ?? null, receipt: r.receipt ?? null,
  invoiceNo: r.invoice_no ?? undefined, invoiceDate: r.invoice_date ?? null, mikroDone: !!r.mikro_done, followLog: r.follow_log || [], files: r.files || [],
  deletedAt: r.deleted_at ?? null, removeRequest: r.remove_request ?? null, lateReason: r.late_reason ?? null, createdAt: r.created_at, updatedAt: r.updated_at,
});

const must = <T,>(res: { data: T; error: any }): T => { if (res.error) throw res.error; return res.data; };

export async function fetchPurchases(): Promise<PurchaseOrder[]> {
  const since = new Date(Date.now() - 90 * 86400000).toISOString();
  const data = must(await supabase.from('purchase_orders').select('*').is('deleted_at', null)
    .or(`status.in.(acik,kismi),created_at.gte.${since}`)
    .order('created_at', { ascending: false }).limit(300));
  return (data || []).map(fromRow);
}

/** Verilen andan beri değişen siparişler (silinenler dahil; `lib/liveList.ts`) */
export async function fetchPurchasesSince(iso: string): Promise<PurchaseOrder[]> {
  const data = must(await supabase.from('purchase_orders').select('*').gte('updated_at', iso).order('updated_at').limit(300));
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

type PoPatch = Partial<PoInput & Pick<PurchaseOrder, 'status' | 'dueHistory' | 'confirmedAt' | 'shippedAt' | 'receipt' | 'invoiceNo' | 'invoiceDate' | 'mikroDone' | 'followLog' | 'files' | 'removeRequest' | 'lateReason'>>;
const toRow = (p: PoPatch): Row => {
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
  if (p.confirmedAt !== undefined) r.confirmed_at = p.confirmedAt;
  if (p.shippedAt !== undefined) r.shipped_at = p.shippedAt;
  if (p.receipt !== undefined) r.receipt = p.receipt;
  if (p.invoiceNo !== undefined) r.invoice_no = p.invoiceNo?.trim() || null;
  if (p.invoiceDate !== undefined) r.invoice_date = p.invoiceDate || null;
  if (p.mikroDone !== undefined) r.mikro_done = p.mikroDone;
  if (p.followLog !== undefined) r.follow_log = p.followLog;
  if (p.files !== undefined) r.files = p.files;
  if (p.removeRequest !== undefined) r.remove_request = p.removeRequest;
  if (p.lateReason !== undefined) r.late_reason = p.lateReason;
  return r;
};

export async function createPurchase(p: PoInput & Pick<PoPatch, 'confirmedAt'>): Promise<PurchaseOrder> {
  return fromRow(must(await supabase.from('purchase_orders').insert(toRow(p)).select('*').single()));
}

export async function patchPurchase(id: string, p: PoPatch): Promise<PurchaseOrder> {
  return fromRow(must(await supabase.from('purchase_orders').update(toRow(p)).eq('id', id).select('*').single()));
}

/** Silme yumuşak: tarih yazılır, kayıt veritabanında kalır */
export async function removePurchase(id: string): Promise<PurchaseOrder> {
  return fromRow(must(await supabase.from('purchase_orders').update({ deleted_at: new Date().toISOString() }).eq('id', id).select('*').single()));
}

export function subscribePurchases(onChange: (id: string) => void, rejoined?: () => void): () => void {
  const ch = supabase.channel('enyap-purchases')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_orders' }, (p: any) => onChange(p.new?.id || p.old?.id))
    .subscribe(onRejoin(rejoined));
  return () => { supabase.removeChannel(ch); };
}

/* ---- Termin hesapları (ekran ve rozet aynı kuralı kullanır) ---- */

const pad = (n: number) => String(n).padStart(2, '0');
export const todayIso = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Termine kalan gün (negatif = gecikti); termin yoksa null */
export const daysLeft = (due?: string | null, today = todayIso()): number | null =>
  due ? Math.round((Date.parse(due) - Date.parse(today)) / 86400000) : null;

export const isOpenPo = (p: Pick<PurchaseOrder, 'status'>) => p.status === 'acik' || p.status === 'kismi';

/** Liste grupları: gecikti/bugün termine göre; tedarikçi teyit etmediyse "Onay bekliyor"; sonra bu hafta / sonra */
export type Lane = 'late' | 'today' | 'confirm' | 'week' | 'later';
export const LANES: { key: Lane; label: string; hint: string }[] = [
  { key: 'late', label: 'Gecikti', hint: 'Termini geçti, gelmedi' },
  { key: 'today', label: 'Bugün', hint: 'Termini bugün' },
  { key: 'confirm', label: 'Onay bekliyor', hint: 'Tedarikçi siparişi/termini teyit etmedi' },
  { key: 'week', label: 'Bu hafta', hint: '7 gün içinde' },
  { key: 'later', label: 'Sonra', hint: '7 günden sonra' },
];
export const laneOf = (p: Pick<PurchaseOrder, 'dueDate' | 'confirmedAt'>, today = todayIso()): Lane => {
  const d = daysLeft(p.dueDate, today);
  if (d != null && d < 0) return 'late';
  if (d === 0) return 'today';
  if (d == null || !p.confirmedAt) return 'confirm';
  if (d <= 7) return 'week';
  return 'later';
};

/** Aşama: Onay bekliyor → Onaylandı → Yolda → Teslim alındı (fatura adımı kaldırıldı) */
export type Stage = 'onay' | 'onaylandi' | 'yolda' | 'tamam' | 'iptal';
export const STAGES: { key: Exclude<Stage, 'iptal'>; label: string }[] = [
  { key: 'onay', label: 'Onay bekliyor' }, { key: 'onaylandi', label: 'Onaylandı' }, { key: 'yolda', label: 'Yolda' },
  { key: 'tamam', label: 'Teslim alındı' },
];
export const stageOf = (p: Pick<PurchaseOrder, 'status' | 'confirmedAt' | 'shippedAt' | 'invoiceNo'>): Stage => {
  if (p.status === 'iptal') return 'iptal';
  if (p.status === 'geldi') return 'tamam';
  if (p.shippedAt) return 'yolda';
  if (p.confirmedAt) return 'onaylandi';
  return 'onay';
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

/** Termini geçmiş, neden geciktiği yazılmamış açık sipariş (sunucudaki `send_purchase_late_reason_reminders` ile aynı kural) */
export const needsLateReason = (p: PurchaseOrder, today = todayIso()) =>
  isOpenPo(p) && !!p.dueDate && p.dueDate < today && p.lateReason?.due !== p.dueDate;

/** Sebep kaydı. Geçmişte bir kez görünsün: yeni termin varsa termin değişikliğinde, yoksa takip notunda */
export const lateReasonPatch = (o: PurchaseOrder, text: string, due: string, by?: string): PoPatch => {
  const at = new Date().toISOString();
  return {
    lateReason: { due: o.dueDate!, text, at, by },
    ...(due ? { dueDate: due, dueHistory: [...o.dueHistory, { from: o.dueDate || null, to: due, reason: text, at, by }] }
      : { followLog: [...o.followLog, { at, by, text: `Gecikme sebebi: ${text}` }] }),
  };
};
/** Sebebini bu kişinin yazması gereken geciken siparişler, en eskisi önce */
export const lateReasonsOf = (list: PurchaseOrder[], meId: string) => {
  const today = todayIso();
  return list.filter(p => !p.deletedAt && (p.assignedTo || p.createdBy) === meId && needsLateReason(p, today))
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
};

/** Maliyet toplamı para birimine göre (eski kayıtta yalnız "amount" varsa o) */
export const costTotals = (p: Pick<PurchaseOrder, 'costs' | 'amount' | 'currency'>): Partial<Record<PoCurrency, number>> => {
  const t: Partial<Record<PoCurrency, number>> = {};
  if (p.costs.length) p.costs.forEach(c => { t[c.currency] = (t[c.currency] || 0) + (c.amount || 0); });
  else if (p.amount) t[p.currency] = p.amount;
  return t;
};

/* ---- Tedarikçi kartları ---- */

export interface PoSupplier extends CariInfo { id: string; name: string; phone?: string; contact?: string; email?: string; note?: string; mikroCode?: string }
/** Tedarikçi adı eşleştirme: büyük/küçük harf, Türkçe harf, şirket ekleri (A.Ş., Ltd. Şti., San. Tic.) önemsiz */
export const supplierKey = (s: string) => foldTr(s).replace(/[.,]/g, ' ')
  .replace(/\b(a ?s|ltd|sti|san|tic|ve|limited|sirketi|anonim|insaat|muh|paz|dis)\b/g, ' ').replace(/\s+/g, ' ').trim();

const SUP_COLS = 'id,name,phone,contact,email,note,mikro_code,street,lane,postal_code,district,province,tax_office,tax_no';
const rowToSup = (r: Row): PoSupplier => ({
  id: r.id, name: r.name, phone: r.phone ?? undefined, contact: r.contact ?? undefined, email: r.email ?? undefined, note: r.note ?? undefined,
  mikroCode: r.mikro_code ?? undefined, street: r.street ?? undefined, lane: r.lane ?? undefined, postalCode: r.postal_code ?? undefined,
  district: r.district ?? undefined, province: r.province ?? undefined, taxOffice: r.tax_office ?? undefined, taxNo: r.tax_no ?? undefined,
});
const t = (v?: string) => v?.trim() || null;
const supToRow = (s: PoSupplier) => ({
  name: s.name.trim(), phone: t(s.phone), contact: t(s.contact), email: t(s.email), note: t(s.note), mikro_code: t(s.mikroCode),
  street: t(s.street), lane: t(s.lane), postal_code: t(s.postalCode), district: t(s.district), province: t(s.province), tax_office: t(s.taxOffice), tax_no: t(s.taxNo),
});

export async function fetchPoSuppliers(): Promise<PoSupplier[]> {
  // Supabase tek sorguda en fazla 1000 satır verir: sayfa sayfa çekilir (1285+ tedarikçi)
  const all: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const data = (must(await supabase.from('po_suppliers').select(SUP_COLS).order('name').order('id').range(from, from + 999)) || []) as Row[];
    all.push(...data);
    if (data.length < 1000) break;
  }
  return all.map(rowToSup);
}
/** Yeni tedarikçiyi listeye ekler (varsa dokunmaz) */
export async function ensurePoSupplier(name: string): Promise<void> {
  const n = name.trim();
  if (!n) return;
  // Aynı ad (büyük/küçük harf farkıyla) varsa benzersizlik kuralı reddeder; hata önemsiz
  await supabase.from('po_suppliers').insert({ name: n }).then(() => undefined, () => undefined);
}
/** Tek tedarikçinin telefonu (bütün listeyi indirmeden) */
export async function fetchSupplierPhone(name: string): Promise<string | undefined> {
  const { data } = await supabase.from('po_suppliers').select('phone').eq('name', name).limit(1);
  return data?.[0]?.phone || undefined;
}
export async function savePoSupplier(s: PoSupplier): Promise<PoSupplier> {
  const row = { ...supToRow(s), updated_at: new Date().toISOString() };
  const r = must(await (s.id ? supabase.from('po_suppliers').update(row).eq('id', s.id) : supabase.from('po_suppliers').insert(row)).select(SUP_COLS).single()) as Row;
  return rowToSup(r);
}

/** Mikro cari bilgi listesini tedarikçi kartlarına yazar: önce muhasebe kodu (kartta kayıtlı 320.01…), sonra Satıcı satırında ad.
 *  Yeni tedarikçi açmaz; kayıtlı Mikro (muhasebe) kodu değiştirilmez, boşsa yazılır. */
export async function applyCariInfoToSuppliers(rows: CariInfoRow[]): Promise<{ matched: number; updated: number }> {
  const list = await fetchPoSuppliers();
  const byCode = new Map(list.filter(s => s.mikroCode).map(s => [s.mikroCode!, s]));
  const byName = new Map(list.map(s => [nameKey(s.name), s]));
  const now = new Date().toISOString();
  const ups: Row[] = [];
  const seen = new Set<string>();
  let matched = 0;
  for (const r of rows) {
    const s = (r.muhCode && byCode.get(r.muhCode)) || (r.supplier ? byName.get(nameKey(r.title)) : undefined);
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id); matched++;
    const next = mergeInfo({ ...s }, r);
    const code = s.mikroCode || r.muhCode;
    if (next || code !== s.mikroCode) ups.push({ id: s.id, ...supToRow({ ...(next || s), mikroCode: code }), updated_at: now });
  }
  for (let i = 0; i < ups.length; i += 300) must(await supabase.from('po_suppliers').upsert(ups.slice(i, i + 300), { onConflict: 'id' }));
  return { matched, updated: ups.length };
}

/* ---- Belgeler (gizli 'purchases' kovası; yalnız sipariş açılınca) ---- */

export async function uploadPoFile(orderId: string, f: File, kind: PoFileKind): Promise<PoFile> {
  let body: Blob = f, type = f.type || 'application/octet-stream', name = f.name || 'belge';
  if (type.startsWith('image/')) {
    const { imageToDataUrl } = await import('./requestRead');
    body = await (await fetch(await imageToDataUrl(f, 1600))).blob();
    type = 'image/jpeg';
    name = name.replace(/\.[^.]+$/, '') + '.jpg';
  }
  const safe = name.normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(-60);
  const path = `${orderId}/${Date.now()}-${safe}`;
  must(await supabase.storage.from('purchases').upload(path, body, { contentType: type, upsert: false }));
  return { path, name, type, size: body.size, kind, at: new Date().toISOString() };
}
export async function poFileUrl(path: string): Promise<string> {
  return must(await supabase.storage.from('purchases').createSignedUrl(path, 3600)).signedUrl;
}

/* ---- Satış karşılığı (bağlı teklifin kalem fiyatlarından, KDV hariç) ---- */

type RatesLike = { USD: number; EUR: number };
/** Siparişteki kalemlerin teklifteki satış tutarı (TL). Eşleşmeyen kalem sayılmaz; hiç eşleşme yoksa null */
export function saleOf(p: Pick<PurchaseOrder, 'items'>, quote: Quote | undefined, r: RatesLike): { tl: number; matched: number; byCur: Partial<Record<PoCurrency, number>> } | null {
  if (!quote) return null;
  let tl = 0, matched = 0;
  const byCur: Partial<Record<PoCurrency, number>> = {};
  for (const it of p.items) {
    const qi = quote.items.find(x => (it.code && x.code && foldTr(x.code) === foldTr(it.code)) || foldTr(x.productName || '') === foldTr(it.name));
    if (!qi) continue;
    const unit = (qi.unitPrice || 0) * (1 - (qi.discount || 0) / 100);
    const cur = (qi.currency || quote.currency || 'TRY') as PoCurrency;
    tl += unit * (it.qty || 0) * (cur === 'USD' ? r.USD : cur === 'EUR' ? r.EUR : 1);
    byCur[cur] = (byCur[cur] || 0) + unit * (it.qty || 0);
    matched++;
  }
  return matched ? { tl, matched, byCur } : null;
}
/** Maliyet toplamı TL */
export const costTl = (p: Pick<PurchaseOrder, 'costs' | 'amount' | 'currency'>, r: RatesLike) => {
  const t = costTotals(p);
  return (t.TRY || 0) + (t.USD || 0) * r.USD + (t.EUR || 0) * r.EUR;
};

/** Kodlara göre Malzemeler'deki liste fiyatı (tek sorgu; fiyatı olmayan gelmez) */
export async function fetchMaterialPrices(codes: string[]): Promise<Map<string, { price: number; currency: PoCurrency }>> {
  const m = new Map<string, { price: number; currency: PoCurrency }>();
  const list = [...new Set(codes.map(c => c.trim()).filter(Boolean))].slice(0, 200);
  if (!list.length) return m;
  const data = must(await supabase.from('materials').select('code,price,currency').in('code', list)) as Row[];
  (data || []).forEach(x => { if (Number(x.price) > 0) m.set(x.code, { price: Number(x.price), currency: (x.currency || 'TRY') as PoCurrency }); });
  return m;
}
/** Kur çevirisi (TL üzerinden) */
export const convertCur = (v: number, from: PoCurrency, to: PoCurrency, r: RatesLike) => {
  if (from === to) return v;
  const tl = v * (from === 'USD' ? r.USD : from === 'EUR' ? r.EUR : 1);
  return to === 'USD' ? tl / (r.USD || 1) : to === 'EUR' ? tl / (r.EUR || 1) : tl;
};
