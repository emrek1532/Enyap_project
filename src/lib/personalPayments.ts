/**
 * Şahsi harcama borcuna yapılan ödemeler (kısmi ödeme). Harcamalar sayfası açılınca bir kez çekilir; eşitlemeye girmez.
 * Kalan borç = şahsi harcamalar − ("Ödendi" işaretli kayıtlar + bu ödemeler). Silinmez, iptal işaretlenir.
 */
import { supabase } from './supabase';

export interface PersonalPayment {
  id: string;
  date: string;
  amount: number;
  note?: string;
  by?: string;
  createdAt: string;
  cancelledAt?: string;
}

type Row = Record<string, any>;
const toPayment = (r: Row): PersonalPayment => ({
  id: r.id, date: r.date, amount: Number(r.amount) || 0, note: r.note || undefined,
  by: r.created_by_name || undefined, createdAt: r.created_at, cancelledAt: r.cancelled_at || undefined,
});

export async function fetchPersonalPayments(): Promise<PersonalPayment[]> {
  const { data, error } = await supabase.from('personal_payments')
    .select('id, date, amount, note, created_by_name, created_at, cancelled_at')
    .order('date', { ascending: false }).order('created_at', { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return ((data || []) as Row[]).map(toPayment);
}

export async function addPersonalPayment(p: { date: string; amount: number; note?: string }): Promise<PersonalPayment> {
  const { data, error } = await supabase.from('personal_payments')
    .insert({ date: p.date, amount: p.amount, note: p.note?.trim() || null })
    .select('id, date, amount, note, created_by_name, created_at, cancelled_at').single();
  if (error) throw new Error(error.message);
  return toPayment(data as Row);
}

export async function cancelPersonalPayment(id: string): Promise<void> {
  const { error } = await supabase.from('personal_payments').update({ cancelled_at: new Date().toISOString() }).eq('id', id);
  if (error) throw new Error(error.message);
}
