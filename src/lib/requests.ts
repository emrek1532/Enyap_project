/**
 * Müşteri talepleri (Talepler): sahadan girilen talep (fotoğraf / Excel / WhatsApp yazısı) bir kişiye atanır,
 * bir kez okunup satırları saklanır, teklife dönüştürülür. Dosyalar Storage 'requests' kovasında.
 * Veri kullanımı: liste uygulama açılışında tek sorguyla (son 60 gün + açıklar, en fazla 200), sonra canlı güncelleme.
 */
import { supabase } from './supabase';
import { onRejoin } from './wake';
import type { Material } from './materials';
import { Match, ReqLine, imageToDataUrl } from './requestRead';

export type RequestStatus = 'yeni' | 'hazirlaniyor' | 'yuklendi' | 'iptal';
export const REQUEST_STATUS: Record<RequestStatus, { label: string; cls: string }> = {
  yeni: { label: 'Yeni', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  hazirlaniyor: { label: 'Hazırlanıyor', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  yuklendi: { label: 'Teklif yüklendi', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  iptal: { label: 'İptal', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

export interface ReqFile { path: string; name: string; type: string; size: number }
/** Okunan satır: talepteki yazı + katalog adayları + seçim (saklanır; ikinci kez okunmaz) */
export type ReqRow = ReqLine & { m: Match; pick: string | null; skip: boolean };

export interface QuoteRequest {
  id: string;
  customerName: string;
  note?: string;
  rawText?: string;
  files: ReqFile[];
  lines?: ReqRow[] | null;
  status: RequestStatus;
  assignedTo?: string | null;
  createdBy?: string | null;
  quoteId?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Silinme zamanı (yumuşak silme; listelerde görünmez) */
  deletedAt?: string | null;
  /** Teklif onayı: yönetici olmayan kişinin hazırladığı teklif onay bekler (bekliyor), revize istenir ya da onaylanır */
  checkState?: CheckState | null;
  checkNote?: string | null;
  checkedBy?: string | null;
  checkedAt?: string | null;
  /** İptal nedeni ("neden · not"; iptal ederken zorunlu), iptal eden ve zamanı */
  cancelReason?: string | null;
  cancelledBy?: string | null;
  cancelledAt?: string | null;
  /** Teklifin yüklendiği an: talep ilk kez "yuklendi" olunca sunucu yazar (eski kayıtlarda boş olabilir) */
  loadedAt?: string | null;
}


export type CheckState = 'bekliyor' | 'revize' | 'onaylandi';
/** Teklifi onay bekleyen ya da revize istenen talep (teklif Teklifler'de görünmez) */
export const isHeld = (r: Pick<QuoteRequest, 'checkState' | 'status'>) => (r.checkState === 'bekliyor' || r.checkState === 'revize') && r.status !== 'yuklendi' && r.status !== 'iptal';

type Row = Record<string, any>;
export const fromRow = (r: Row): QuoteRequest => ({
  id: r.id, customerName: r.customer_name, note: r.note ?? undefined, rawText: r.raw_text ?? undefined,
  files: r.files || [], lines: r.lines ?? null, status: r.status, assignedTo: r.assigned_to, createdBy: r.created_by,
  quoteId: r.quote_id, createdAt: r.created_at, updatedAt: r.updated_at, deletedAt: r.deleted_at ?? null,
  checkState: r.check_state ?? null, checkNote: r.check_note ?? null, checkedBy: r.checked_by ?? null, checkedAt: r.checked_at ?? null,
  cancelReason: r.cancel_reason ?? null, cancelledBy: r.cancelled_by ?? null, cancelledAt: r.cancelled_at ?? null, loadedAt: r.loaded_at ?? null,
});

const must = <T,>(res: { data: T; error: any }): T => { if (res.error) throw res.error; return res.data; };

/** Açık talepler + son 60 günde girilen ya da teklifi yüklenenler */
export async function fetchRequests(): Promise<QuoteRequest[]> {
  const since = new Date(Date.now() - 60 * 86400000).toISOString();
  const data = must(await supabase.from('quote_requests').select('*').is('deleted_at', null)
    .or(`status.in.(yeni,hazirlaniyor),created_at.gte.${since},loaded_at.gte.${since}`)
    .order('created_at', { ascending: false }).limit(200));
  return (data || []).map(fromRow);
}

/** Verilen andan beri değişen talepler (silinenler dahil; `lib/liveList.ts`) */
export async function fetchRequestsSince(iso: string): Promise<QuoteRequest[]> {
  const data = must(await supabase.from('quote_requests').select('*').gte('updated_at', iso).order('updated_at').limit(200));
  return (data || []).map(fromRow);
}

/** Talebe bağlı tekliflerin kimlikleri (Teklifler'de "Talepten / Direkt" ayrımı için).
 *  Bellekteki talepler son 60 günle sınırlı; eski teklifler için oturumda bir kez, yalnız quote_id çekilir. */
let reqQuoteIds: Promise<Set<string>> | null = null;
export function fetchRequestQuoteIds(): Promise<Set<string>> {
  if (!reqQuoteIds) {
    reqQuoteIds = (async () => {
      const ids = new Set<string>();
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from('quote_requests').select('quote_id')
          .not('quote_id', 'is', null).is('deleted_at', null).range(from, from + 999);
        if (error) throw error;
        (data || []).forEach(r => r.quote_id && ids.add(r.quote_id));
        if (!data || data.length < 1000) break;
      }
      return ids;
    })().catch(e => { reqQuoteIds = null; throw e; });
  }
  return reqQuoteIds;
}

/** Teklife bağlı talep (bellekte yoksa; Teklifler'de "Talep" rozetine dokununca) */
export async function fetchRequestByQuote(quoteId: string): Promise<QuoteRequest | null> {
  const data = must(await supabase.from('quote_requests').select('*').eq('quote_id', quoteId).is('deleted_at', null)
    .order('created_at', { ascending: false }).limit(1));
  return data?.[0] ? fromRow(data[0]) : null;
}

export async function fetchRequest(id: string): Promise<QuoteRequest | null> {
  const data = must(await supabase.from('quote_requests').select('*').eq('id', id).maybeSingle());
  return data ? fromRow(data) : null;
}

export interface Assignee { id: string; fullName: string }
export async function fetchAssignees(): Promise<Assignee[]> {
  const data = must(await supabase.rpc('request_assignees'));
  return ((data || []) as Row[]).map(r => ({ id: r.id, fullName: r.full_name }));
}

/** Not/görev verilebilecek kişiler (aktif, notları düzenleyebilen) */
export async function fetchNoteAssignees(): Promise<Assignee[]> {
  const data = must(await supabase.rpc('note_assignees'));
  return ((data || []) as Row[]).map(r => ({ id: r.id, fullName: r.full_name }));
}

/** Dosyayı yükler: fotoğraf küçültülür (JPEG), Excel/PDF olduğu gibi */
export async function uploadFile(reqId: string, f: File): Promise<ReqFile> {
  let body: Blob = f, type = f.type || 'application/octet-stream', name = f.name || 'dosya';
  if (type.startsWith('image/')) {
    const url = await imageToDataUrl(f, 1600);
    body = await (await fetch(url)).blob();
    type = 'image/jpeg';
    name = name.replace(/\.[^.]+$/, '') + '.jpg';
  }
  const safe = name.normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(-60);
  const path = `${reqId}/${Date.now()}-${safe}`;
  must(await supabase.storage.from('requests').upload(path, body, { contentType: type, upsert: false }));
  return { path, name, type, size: body.size };
}

/** Dosyayı görmek için geçici bağlantı (1 saat) */
export async function fileUrl(path: string): Promise<string> {
  const data = must(await supabase.storage.from('requests').createSignedUrl(path, 3600));
  return data.signedUrl;
}

/** Yeni talep: önce dosyalar yüklenir, sonra kayıt açılır (atanan kişiye bildirim veritabanından gider) */
export async function createRequest(input: { customerName: string; note?: string; rawText?: string; files: File[]; assignedTo?: string | null; status?: RequestStatus }): Promise<QuoteRequest> {
  const id = crypto.randomUUID();
  const files: ReqFile[] = [];
  for (const f of input.files) files.push(await uploadFile(id, f));
  const data = must(await supabase.from('quote_requests').insert({
    id, customer_name: input.customerName.trim(), note: input.note?.trim() || null, raw_text: input.rawText?.trim() || null,
    files, assigned_to: input.assignedTo || null, status: input.status || 'yeni',
  }).select('*').single());
  return fromRow(data);
}

/** Talebi düzenler (müşteri, yazı, not, atanan, dosya ekle/çıkar). Dosya listesi değişiyorsa güncel hali okunur
 *  (o sırada başkasının eklediği dosya kaybolmasın); çıkarılan dosya yalnız listeden kalkar, kovada durur. */
export async function editRequest(req: QuoteRequest, input: { customerName: string; note: string; rawText: string; assignedTo: string | null; addFiles: File[]; removePaths: string[] }): Promise<QuoteRequest> {
  const row: Row = {};
  if (input.customerName.trim() !== req.customerName) row.customer_name = input.customerName.trim();
  if (input.note.trim() !== (req.note || '')) row.note = input.note.trim() || null;
  if (input.rawText.trim() !== (req.rawText || '')) row.raw_text = input.rawText.trim() || null;
  if (input.assignedTo !== (req.assignedTo || null)) row.assigned_to = input.assignedTo;
  if (input.addFiles.length || input.removePaths.length) {
    const added: ReqFile[] = [];
    for (const f of input.addFiles) added.push(await uploadFile(req.id, f));
    const now = (await fetchRequest(req.id))?.files || req.files;
    row.files = [...now.filter(f => !input.removePaths.includes(f.path)), ...added];
  }
  if (!Object.keys(row).length) return req;
  const data = must(await supabase.from('quote_requests').update(row).eq('id', req.id).select('*').single());
  return fromRow(data);
}

/** Talebe dosya ekler (ör. müşteriye gönderilen Excel teklif); mevcut dosyalar korunur */
export async function addRequestFile(req: QuoteRequest, f: File): Promise<QuoteRequest> {
  const file = await uploadFile(req.id, f);
  const data = must(await supabase.from('quote_requests').update({ files: [...req.files, file] }).eq('id', req.id).select('*').single());
  return fromRow(data);
}

/** Teklife bağlı talebin dosyaları (ör. Excel teklif); teklif penceresi açılınca bir kez sorulur */
export async function fetchQuoteFiles(quoteId: string): Promise<ReqFile[]> {
  const data = must(await supabase.from('quote_requests').select('files').eq('quote_id', quoteId).is('deleted_at', null).limit(3));
  return ((data || []) as Row[]).flatMap(r => (r.files || []) as ReqFile[]);
}

/** Talebi siler (yumuşak): tarih yazılır ve iptal edilir; kayıt ve dosyalar veritabanında kalır */
export async function removeRequest(id: string): Promise<QuoteRequest> {
  const data = must(await supabase.from('quote_requests').update({ deleted_at: new Date().toISOString(), status: 'iptal' }).eq('id', id).select('*').single());
  return fromRow(data);
}

export async function patchRequest(id: string, patch: Partial<Pick<QuoteRequest, 'status' | 'assignedTo' | 'quoteId' | 'lines' | 'note' | 'checkState' | 'checkNote' | 'cancelReason'>>): Promise<QuoteRequest> {
  const row: Row = {};
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.assignedTo !== undefined) row.assigned_to = patch.assignedTo;
  if (patch.quoteId !== undefined) row.quote_id = patch.quoteId;
  if (patch.lines !== undefined) row.lines = patch.lines ? slimRows(patch.lines) : null;
  if (patch.note !== undefined) row.note = patch.note;
  if (patch.checkState !== undefined) row.check_state = patch.checkState;
  if (patch.checkNote !== undefined) row.check_note = patch.checkNote;
  if (patch.cancelReason !== undefined) row.cancel_reason = patch.cancelReason;
  const data = must(await supabase.from('quote_requests').update(row).eq('id', id).select('*').single());
  return fromRow(data);
}

/** Saklanan adaylar küçültülür (satır başına en fazla 8 aday, gereken alanlar) */
const slimRows = (rows: ReqRow[]): ReqRow[] => rows.map(r => ({
  ...r, m: { ...r.m, cands: r.m.cands.slice(0, 8).map(c => ({ code: c.code, name: c.name, price: c.price, currency: c.currency, unit: c.unit, vatRate: c.vatRate }) as Material) },
}));

/** Canlı: başka cihazda talep açılınca / değişince */
export function subscribeRequests(onChange: (id: string) => void, rejoined?: () => void): () => void {
  const ch = supabase.channel('enyap-requests')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'quote_requests' }, (p: any) => onChange(p.new?.id || p.old?.id))
    .subscribe(onRejoin(rejoined));
  return () => { supabase.removeChannel(ch); };
}
