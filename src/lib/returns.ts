// İade malzeme formu: sıralı no (İ.000001 …). Form bilgisi yalnız form açılınca çekilir;
// imza ve iade faturası gizli 'receipts' kovasında returns/ altında durur.
import { supabase } from './supabase';

export const RETURN_REASONS = ['Fazla sipariş', 'Yanlış ürün', 'Hasarlı / arızalı', 'Proje iptal', 'Diğer'];
export const RETURN_CONDITIONS = ['Sağlam', 'Kutusu açık', 'Hasarlı'];

export interface ReturnItem {
  name: string;
  code?: string;
  qty: number;
  unit?: string;
  price: number;
  condition: string;
}

export interface ReturnForm {
  no?: string;
  date: string;
  customerName: string;
  deliveredBy?: string;
  reason?: string;
  note?: string;
  items: ReturnItem[];
  vatRate: number;
  total: number;
  currency: 'TRY' | 'USD' | 'EUR';
  saleInvoiceNo?: string;
  returnInvoiceNo?: string;
  invoicePath?: string;
  invoiceName?: string;
  collectionId?: string;
  createdBy?: string;
  signedBy?: string;
  signedAt?: string;
  signaturePath?: string;
}

export const itemsNet = (items: ReturnItem[]) => items.reduce((t, i) => t + (i.qty || 0) * (i.price || 0), 0);

/** Dosyayı kovaya yükler; yolu döner */
export async function uploadReturnFile(kind: 'sig' | 'inv', blob: Blob, name: string): Promise<string> {
  const ext = (name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'bin';
  const path = `returns/${kind}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const up = await supabase.storage.from('receipts').upload(path, blob, { contentType: blob.type || undefined, upsert: false });
  if (up.error) throw up.error;
  return path;
}

/**
 * Formu kaydeder, no verir. collection: cari bakiyeden düşmek için yeni "İade" tahsilat satırı;
 * linkId: var olan İade satırına bağlamak için.
 */
export async function issueReturnForm(f: ReturnForm, collection?: Record<string, unknown> | null, linkId?: string): Promise<string> {
  const p_form = {
    date: f.date, customer_name: f.customerName, delivered_by: f.deliveredBy || '', reason: f.reason || '', note: f.note || '',
    items: f.items, vat_rate: f.vatRate, total: f.total, currency: f.currency,
    sale_invoice_no: f.saleInvoiceNo || '', return_invoice_no: f.returnInvoiceNo || '',
    invoice_path: f.invoicePath || '', invoice_name: f.invoiceName || '', signature_path: f.signaturePath ?? null,
  };
  const { data, error } = await supabase.rpc('issue_return_form', { p_form, p_collection: collection ?? null, p_link_id: linkId ?? null });
  if (error) throw error;
  return data as string;
}

export async function fetchReturnForm(no: string): Promise<ReturnForm | null> {
  const { data: r, error } = await supabase.from('return_forms').select('*').eq('no', no).maybeSingle();
  if (error) throw error;
  if (!r) return null;
  return {
    no: r.no, date: r.date, customerName: r.customer_name, deliveredBy: r.delivered_by ?? undefined,
    reason: r.reason ?? undefined, note: r.note ?? undefined, items: (r.items || []) as ReturnItem[],
    vatRate: Number(r.vat_rate ?? 20), total: Number(r.total ?? 0), currency: r.currency,
    saleInvoiceNo: r.sale_invoice_no ?? undefined, returnInvoiceNo: r.return_invoice_no ?? undefined,
    invoicePath: r.invoice_path ?? undefined, invoiceName: r.invoice_name ?? undefined,
    collectionId: r.collection_id ?? undefined, createdBy: r.created_by ?? undefined,
    signedBy: r.signed_by ?? undefined, signedAt: r.signed_at ?? undefined, signaturePath: r.signature_path ?? undefined,
  };
}

/** Kovadaki dosyayı kısa süreli bağlantıyla açar */
export async function openReturnFile(path: string) {
  const { data, error } = await supabase.storage.from('receipts').createSignedUrl(path, 300);
  if (error) throw error;
  window.open(data.signedUrl, '_blank', 'noopener');
}

export interface ReturnRow {
  no: string; date: string; customerName: string; reason?: string; itemCount: number; total: number; currency: string;
  saleInvoiceNo?: string; returnInvoiceNo?: string; hasInvoice: boolean; collectionId?: string; signedBy?: string;
}

/** İade Formları sayfası: sayfa açılınca bir kez, son 500 form (özet sütunlar) */
export async function fetchReturnForms(): Promise<ReturnRow[]> {
  const { data, error } = await supabase.from('return_forms')
    .select('no, date, customer_name, reason, items, total, currency, sale_invoice_no, return_invoice_no, invoice_path, collection_id, signed_by')
    .order('seq', { ascending: false }).limit(500);
  if (error) throw error;
  return (data || []).map(r => ({
    no: r.no, date: r.date, customerName: r.customer_name, reason: r.reason ?? undefined,
    itemCount: Array.isArray(r.items) ? r.items.length : 0, total: Number(r.total ?? 0), currency: r.currency,
    saleInvoiceNo: r.sale_invoice_no ?? undefined, returnInvoiceNo: r.return_invoice_no ?? undefined,
    hasInvoice: !!r.invoice_path, collectionId: r.collection_id ?? undefined, signedBy: r.signed_by ?? undefined,
  }));
}
