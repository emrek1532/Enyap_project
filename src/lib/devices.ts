import { supabase } from './supabase';

/** Cihaz onayı: her tarayıcının rastgele anahtarı yalnız bu cihazda durur (sunucuda özeti). */
const KEY = 'enyap-device-key';
const statusKey = (uid: string) => `enyap-device-status-${uid}`;

export type DeviceStatus = 'approved' | 'pending' | 'blocked' | 'none';

export interface UserDevice {
  id: string;
  userId: string;
  label: string | null;
  userAgent: string | null;
  ip: string | null;
  status: 'approved' | 'pending' | 'blocked';
  createdAt: string;
  lastSeen: string;
  decidedAt: string | null;
  /** Girişte yazılan ad soyad */
  loginName: string | null;
}

function deviceKey(): string {
  let k = '';
  try { k = localStorage.getItem(KEY) || ''; } catch { /* yok */ }
  if (k.length < 20) {
    const b = new Uint8Array(24); crypto.getRandomValues(b);
    k = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem(KEY, k); } catch { /* yer yok */ }
  }
  return k;
}

/** Tarayıcı bilgisinden okunur ad: "iPhone · Safari", "Windows · Chrome" */
export function deviceLabel(ua: string): string {
  const os = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android telefon' : 'Android tablet')
    : /Windows/.test(ua) ? 'Windows'
    : /Macintosh/.test(ua) ? (navigatorTouch() ? 'iPad' : 'Mac')
    : /CrOS/.test(ua) ? 'Chromebook'
    : /Linux/.test(ua) ? 'Linux' : 'Cihaz';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /(CriOS|Chrome)\//.test(ua) ? 'Chrome'
    : /(FxiOS|Firefox)\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
}
const navigatorTouch = () => typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 1;

/** Cihazı kaydeder/oturumu bağlar. Ağ yoksa son bilinen durum (yalnız ekran; veri sunucuda yine kilitli). */
export async function registerDevice(uid: string): Promise<DeviceStatus> {
  const ua = navigator.userAgent;
  const { data, error } = await supabase.rpc('register_device', { p_key: deviceKey(), p_label: deviceLabel(ua), p_ua: ua });
  if (error) {
    try { return (localStorage.getItem(statusKey(uid)) as DeviceStatus) || 'pending'; } catch { return 'pending'; }
  }
  const s = (data as DeviceStatus) || 'none';
  try { localStorage.setItem(statusKey(uid), s); } catch { /* yer yok */ }
  return s;
}

const fromRow = (r: any): UserDevice => ({
  id: r.id, userId: r.user_id, label: r.label, userAgent: r.user_agent, ip: r.ip, status: r.status,
  createdAt: r.created_at, lastSeen: r.last_seen, decidedAt: r.decided_at, loginName: r.login_name ?? null,
});

/** Yönetim → Cihazlar (sayfa açılınca tek sorgu) */
export async function fetchDevices(): Promise<UserDevice[]> {
  const { data, error } = await supabase.from('user_devices').select('*').is('removed_at', null).order('last_seen', { ascending: false }).limit(300);
  if (error) throw error;
  return (data || []).map(fromRow);
}

/** Onayla / onayı kaldır (pending) / engelle / sil (removed: listeden çıkar, cihaz yeniden onay ister) */
export async function setDeviceStatus(id: string, status: UserDevice['status'] | 'removed'): Promise<void> {
  const { error } = await supabase.rpc('set_device_status', { p_id: id, p_status: status, p_label: null });
  if (error) throw error;
}

/** Yalnız cihaz adını değiştir */
export async function renameDevice(id: string, label: string): Promise<void> {
  const { error } = await supabase.rpc('set_device_status', { p_id: id, p_status: null, p_label: label });
  if (error) throw error;
}

/** Onay bekleyen cihaz sayısı (Yönetim açılınca; yalnız sayı) */
export async function countPendingDevices(): Promise<number> {
  const { count } = await supabase.from('user_devices').select('id', { count: 'exact', head: true }).eq('status', 'pending').is('removed_at', null);
  return count || 0;
}

/** Girişten hemen önce: bu cihazın anahtarı ve yazılan ad ile giriş denemesi (sunucu kancası token verirken bakar) */
export async function loginGate(email: string, name: string): Promise<void> {
  const ua = navigator.userAgent;
  const { error } = await supabase.rpc('login_request', { p_email: email, p_key: deviceKey(), p_label: deviceLabel(ua), p_ua: ua, p_name: name });
  // Sunucu güncellenmemişse eski uç
  if (error) await supabase.rpc('login_gate', { p_email: email, p_key: deviceKey(), p_label: deviceLabel(ua), p_ua: ua });
}

/** Ad soyad karşılaştırma (büyük/küçük harf, boşluk, Türkçe harf farkı yok sayılır) */
export function sameName(a: string | null | undefined, b: string | null | undefined): boolean {
  const n = (x: string) => x.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/\s+/g, ' ').trim();
  return !!a && !!b && n(a) === n(b);
}
