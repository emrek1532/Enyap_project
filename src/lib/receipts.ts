// Dijital tahsilat makbuzu: sıralı no (B.000001 …) ve tahsil edenin imzası.
// Makbuz bilgisi yalnız makbuz açılınca çekilir; imza gizli 'receipts' kovasında durur.
import { supabase } from './supabase';

export interface ReceiptMeta {
  no: string;
  issuedBy?: string;
  issuedAt: string;
  signedBy?: string;
  signedAt?: string;
  signaturePath?: string;
}

/** Parçalara makbuz no verir; birinde zaten varsa o döner (numara atlamaz, çift vermez) */
export async function issueReceipt(ids: string[]): Promise<string> {
  const { data, error } = await supabase.rpc('issue_collection_receipt', { p_ids: ids });
  if (error) throw error;
  return data as string;
}

export async function fetchReceipt(no: string): Promise<ReceiptMeta | null> {
  const { data, error } = await supabase.from('collection_receipts')
    .select('no, issued_by, issued_at, signed_by, signed_at, signature_path').eq('no', no).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    no: data.no, issuedBy: data.issued_by ?? undefined, issuedAt: data.issued_at,
    signedBy: data.signed_by ?? undefined, signedAt: data.signed_at ?? undefined, signaturePath: data.signature_path ?? undefined,
  };
}

/** İmza resmini yükler ve makbuza yazar; yeni imza ayrı dosya olur (eskisinin üstüne yazılmaz) */
export async function saveSignature(no: string, png: Blob): Promise<string> {
  const path = `${no}/${Date.now()}.png`;
  const up = await supabase.storage.from('receipts').upload(path, png, { contentType: 'image/png', upsert: false });
  if (up.error) throw up.error;
  const { error } = await supabase.rpc('sign_collection_receipt', { p_no: no, p_path: path });
  if (error) throw error;
  return path;
}

/** İmzayı data URL olarak getirir (PDF'e çizilirken CORS sorunu olmasın) */
export async function signatureDataUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from('receipts').download(path);
  if (error) throw error;
  return await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = rej;
    r.readAsDataURL(data);
  });
}

/* ---- Tutarı yazıyla (Yalnız …) ---- */
const ONES = ['', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
const TENS = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan'];
const SCALES = ['', 'bin', 'milyon', 'milyar', 'trilyon'];

function threeDigits(n: number): string {
  const h = Math.floor(n / 100), t = Math.floor((n % 100) / 10), o = n % 10;
  return `${h ? (h === 1 ? '' : ONES[h]) + 'yüz' : ''}${TENS[t]}${ONES[o]}`;
}

/** 12450 → "onikibindörtyüzelli" (makbuz geleneği: bitişik) */
export function intToWords(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return 'sıfır';
  const parts: string[] = [];
  let i = 0;
  while (n > 0) {
    const chunk = n % 1000;
    if (chunk) parts.unshift(i === 1 && chunk === 1 ? 'bin' : threeDigits(chunk) + SCALES[i]);
    n = Math.floor(n / 1000);
    i++;
  }
  return parts.join('');
}

const UNIT: Record<string, [string, string]> = { TRY: ['TL', 'Kr'], USD: ['USD', 'Cent'], EUR: ['EUR', 'Cent'] };

/** 1250.5 → "BinikiyüzelliTL ElliKr" */
export function amountInWords(v: number, currency = 'TRY'): string {
  const cents = Math.round(Math.abs(v) * 100);
  const whole = Math.floor(cents / 100), frac = cents % 100;
  const [u, s] = UNIT[currency] || UNIT.TRY;
  const cap = (x: string) => x.charAt(0).toLocaleUpperCase('tr') + x.slice(1);
  return `${cap(intToWords(whole))}${u}${frac ? ` ${cap(intToWords(frac))}${s}` : ''}`;
}

/* ---- Makbuzlar sayfası (Finans → Makbuzlar): sayfa açılınca tek sorgu ---- */
export interface ReceiptRow extends ReceiptMeta { seq: number; collectionIds: string[]; customerName: string; cancelledAt?: string; cancelledBy?: string }

export async function fetchReceipts(): Promise<ReceiptRow[]> {
  const out: ReceiptRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('collection_receipts')
      .select('no, seq, collection_ids, customer_name, issued_by, issued_at, signed_by, signed_at, signature_path, cancelled_at, cancelled_by')
      .order('seq', { ascending: false }).range(from, from + 999);
    if (error) throw error;
    for (const r of data || []) out.push({
      no: r.no, seq: r.seq, collectionIds: r.collection_ids || [], customerName: r.customer_name,
      issuedBy: r.issued_by ?? undefined, issuedAt: r.issued_at,
      signedBy: r.signed_by ?? undefined, signedAt: r.signed_at ?? undefined, signaturePath: r.signature_path ?? undefined,
      cancelledAt: r.cancelled_at ?? undefined, cancelledBy: r.cancelled_by ?? undefined,
    });
    if (!data || data.length < 1000) return out;
  }
}

/** Makbuzu siler (iptal işaretler; numara boşa düşer, tahsilatlar makbuzsuz kalır) */
export async function cancelReceipt(no: string): Promise<void> {
  const { error } = await supabase.rpc('cancel_collection_receipt', { p_no: no });
  if (error) throw error;
}
