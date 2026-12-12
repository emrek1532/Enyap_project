/**
 * Kestirme anahtarları: iPhone/iPad "Enyap'a Gönder" kestirmesi teklif PDF'ini bu kişiye özel anahtarla
 * /api/inbox/quote-pdf adresine gönderir. Anahtar yalnız oluşturulurken bir kez görünür (veritabanında özeti durur).
 */
import { supabase } from './supabase';

export interface UploadToken {
  id: string;
  label: string;
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
  useCount: number;
  revokedAt: string | null;
}

type Row = Record<string, any>;
const must = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data; };

/** Kişinin kendi anahtarları (pencere açılınca bir kez) */
export async function fetchUploadTokens(userId: string): Promise<UploadToken[]> {
  const data = must(await supabase.from('upload_tokens')
    .select('id, label, hint, created_at, last_used_at, use_count, revoked_at')
    .eq('user_id', userId).order('created_at', { ascending: false }).limit(20));
  return ((data || []) as Row[]).map(r => ({
    id: r.id, label: r.label, hint: r.hint, createdAt: r.created_at, lastUsedAt: r.last_used_at, useCount: r.use_count ?? 0, revokedAt: r.revoked_at,
  }));
}

/** Yeni anahtar: düz hâli yalnız bu cevapta gelir */
export async function createUploadToken(label: string): Promise<string> {
  const data = must(await supabase.rpc('create_upload_token', { p_label: label })) as Row[] | Row;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.token) throw new Error('Anahtar oluşturulamadı.');
  return row.token as string;
}

export async function revokeUploadToken(id: string): Promise<void> {
  must(await supabase.rpc('revoke_upload_token', { p_id: id }));
}

/** Kestirmenin PDF'i göndereceği adres */
export const inboxUrl = () => `${window.location.origin}/api/inbox/quote-pdf`;
