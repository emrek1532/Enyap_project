import { supabase } from './supabase';

/** Yönetim: sunucudaki hareket kaydı (audit_log), bildirim kaydı (notification_log) ve girişler. Yalnız yönetici okur; sayfa/sekme açılınca çekilir. */
export type AuditRow = {
  id: number; at: string; actor: string | null; actorName: string | null;
  entity: string; recordId: string | null; op: 'ekle' | 'degistir' | 'sil'; title: string | null;
  changes: Record<string, [unknown, unknown]> | null;
};
export type NotifRow = { id: number; at: string; userId: string | null; title: string; body: string; url: string | null; tag: string | null; devices: number };

const PAGE = 80;

export async function fetchAudit(o: { actor?: string; entity?: string; record?: string; before?: number; limit?: number } = {}): Promise<AuditRow[]> {
  let q = supabase.from('audit_log').select('*').order('id', { ascending: false }).limit(o.limit || PAGE);
  if (o.actor) q = q.eq('actor', o.actor);
  if (o.entity) q = q.eq('entity', o.entity);
  if (o.record) q = q.eq('record_id', o.record);
  if (o.before) q = q.lt('id', o.before);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).map((r: any) => ({
    id: r.id, at: r.at, actor: r.actor, actorName: r.actor_name, entity: r.entity, recordId: r.record_id,
    op: r.op, title: r.title, changes: r.changes,
  }));
}

export async function fetchNotifications(o: { user?: string; before?: number; limit?: number } = {}): Promise<NotifRow[]> {
  let q = supabase.from('notification_log').select('*').order('id', { ascending: false }).limit(o.limit || PAGE);
  if (o.user) q = q.eq('user_id', o.user);
  if (o.before) q = q.lt('id', o.before);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).map((r: any) => ({ id: r.id, at: r.at, userId: r.user_id, title: r.title || '', body: r.body || '', url: r.url, tag: r.tag, devices: r.devices || 0 }));
}

export async function fetchVisits(userId: string, days = 30): Promise<string[]> {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const { data, error } = await supabase.from('profile_visits').select('at').eq('user_id', userId).gte('at', since).order('at', { ascending: false }).limit(200);
  if (error) throw error;
  return (data || []).map((r: any) => r.at);
}

/** Bugünün sayıları (yalnız sayı, kayıt çekilmez) */
export async function fetchTodayCounts(): Promise<{ visits: number; audit: number; notifs: number }> {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const since = d.toISOString();
  const c = (t: string) => supabase.from(t).select('id', { count: 'exact', head: true }).gte('at', since).then(r => { if (r.error) throw r.error; return r.count || 0; });
  const [visits, audit, notifs] = await Promise.all([c('profile_visits'), c('audit_log'), c('notification_log')]);
  return { visits, audit, notifs };
}

export const ENTITY: Record<string, string> = {
  quotes: 'Teklif', customers: 'Müşteri', collections: 'Tahsilat', expenses: 'Harcama', notes: 'Not / görev',
  quote_requests: 'Talep', purchase_orders: 'Sipariş', po_suppliers: 'Tedarikçi', return_forms: 'İade formu', collection_receipts: 'Makbuz',
};
export const OP: Record<AuditRow['op'], string> = { ekle: 'ekledi', degistir: 'değiştirdi', sil: 'sildi' };

/** Alan adlarının Türkçesi (bilinmeyen alan olduğu gibi gösterilir) */
export const FIELD: Record<string, string> = {
  quote_number: 'Teklif no', customer_name: 'Firma', customer_contact: 'Yetkili', customer_phone: 'Telefon', city: 'Şehir',
  status: 'Durum', items: 'Kalemler', total_amount: 'Tutar', currency: 'Para birimi', valid_until: 'Geçerlilik', notes: 'Not',
  prepared_by: 'Hazırlayan', amount_usd: 'USD tutar', amount_eur: 'EUR tutar', amount_try: 'TL tutar', payment_term: 'Ödeme',
  lost_reason: 'Neden (bekleme / iptal)', owner_id: 'Sahibi', shared_with: 'Paylaşılan', follow_up_at: 'Arama günü', review_pending: 'Kontrol bekliyor',
  review_by: 'Kontrole gönderen', revise_note: 'İstenen düzeltme', revise_by: 'Revize isteyen', revise_at: 'Revize isteme zamanı',
  approved_at: 'Onay zamanı', approved_by: 'Onaylayan', processed_at: 'Siparişe alınma', processed_by: 'Siparişe alan',
  discount_note: 'Fazla iskonto sebebi', discount_note_by: 'Fazla iskontoyu kaydeden', discount_note_at: 'Fazla iskonto zamanı',
  created_by: 'Ekleyen', assigned_to: 'Atanan', project_location: 'Proje yeri', request_channel: 'Kanal', tags: 'Etiket',
  name: 'Ad', contact_person: 'Yetkili', phone: 'Telefon', fax: 'Faks', email: 'E-posta', status_note: 'Durum notu', mikro_code: 'Mikro kodu',
  mikro_title: 'Mikro ünvanı', street: 'Cadde', lane: 'Sokak', postal_code: 'Posta kodu', district: 'İlçe', province: 'İl',
  tax_office: 'Vergi dairesi', tax_no: 'Vergi no', date: 'Tarih', amount: 'Tutar', method: 'Ödeme şekli', description: 'Açıklama',
  bank_name: 'Banka', bank_branch: 'Şube', check_no: 'Çek no', due_date: 'Vade / termin', receipt_no: 'Makbuz no', category: 'Kategori',
  region: 'Bölge', content: 'Not', author: 'Yazan', color: 'Renk', pinned: 'Sabit', remind_at: 'Hatırlatma', done: 'Tamamlandı',
  done_at: 'Bitiş', done_by: 'Bitiren', note: 'Not', files: 'Dosyalar', lines: 'Satırlar', quote_id: 'Bağlı teklif', deleted_at: 'Silinme',
  supplier_name: 'Tedarikçi', order_no: 'Sipariş no', order_date: 'Sipariş tarihi', due_history: 'Termin geçmişi', delivered_at: 'Teslim',
  ship_direct: 'Fabrikadan direkt', costs: 'Masraflar', ordered_by: 'Siparişi veren', confirmed_at: 'Onaylandı', shipped_at: 'Yola çıktı',
  receipt: 'Teslim alma', invoice_no: 'Fatura no', invoice_date: 'Fatura tarihi', mikro_done: "Mikro'ya işlendi", follow_log: 'Takip notları', late_reason: 'Gecikme sebebi',
  contact: 'Yetkili', no: 'No', delivered_by: 'Teslim eden', reason: 'Neden', vat_rate: 'KDV', total: 'Toplam', sale_invoice_no: 'Satış faturası',
  return_invoice_no: 'İade faturası', invoice_path: 'Fatura dosyası', invoice_name: 'Fatura adı', collection_id: 'Tahsilat',
  signed_by: 'İmzalayan', signed_at: 'İmza zamanı', collection_ids: 'Tahsilatlar', issued_by: 'Veren', issued_at: 'Veriliş',
  cancelled_at: 'İptal', cancelled_by: 'İptal eden', raw_text: 'Talep metni', urgency: 'Aciliyet', is_encrypted: 'Şifreli',
};

/** Anlamı kalmamış eski alanlar (Isparta/İstanbul ekip damgası, kaldırılan aciliyet/şifreli): Hareketler'de gösterilmez */
const TEAM = new Set(['isparta', 'istanbul', 'all']);
export const isLegacyField = (k: string, o: unknown, n: unknown) =>
  k === 'fx_usd' || k === 'fx_eur' || k === 'revised_at' || k === 'revised_by' || k === 'urgency' || k === 'is_encrypted' ||
  (['created_by', 'assigned_to', 'author', 'assigned_user'].includes(k) && [o, n].every(v => v == null || v === '' || TEAM.has(String(v))));

const STATUS: Record<string, string> = {
  gonderildi: 'Beklemede', onaylandi: 'Onaylandı', iptal: 'İptal', hazirlaniyor: 'Hazırlanıyor', yeni_talep: 'Yeni talep', revizyon: 'Revizyon',
  yeni: 'Yeni', yuklendi: 'Teklif yüklendi', acik: 'Açık', kismi: 'Kısmen geldi', geldi: 'Teslim alındı',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?/;

/** Kayıttaki değeri okunur yaz: Evet/Hayır, durum adları, tarih, kişi adı */
export function showVal(field: string, v: unknown, names: Map<string, string>): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Evet' : 'Hayır';
  if (typeof v === 'number') return v.toLocaleString('tr-TR', { maximumFractionDigits: 2 });
  if (Array.isArray(v)) return v.map(x => showVal(field, x, names)).join(', ');
  const s = String(v);
  if (UUID.test(s)) return names.get(s) || 'bir kişi';
  if (field === 'status' && STATUS[s]) return STATUS[s];
  if (ISO.test(s)) {
    const d = new Date(s);
    if (!isNaN(+d)) return s.length <= 10 ? d.toLocaleDateString('tr-TR') : d.toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  return s;
}
