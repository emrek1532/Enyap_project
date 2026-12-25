import { createClient, type Session } from '@supabase/supabase-js';

// Publishable (anon) anahtar istemci tarafında kullanılmak üzere tasarlanmıştır;
// veri güvenliği veritabanındaki RLS politikaları ile sağlanır.
const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://aaduhhdwemnyqhnttcat.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_r-RVHM4n_fEKQ5pX-L_kvQ_Cg2CDu5r';

/** Okuma istekleri 30 sn'de kesilir: arka planda donup hiç cevap almayan istek eşitlemeyi kilitlemesin */
const fetchWithLimit: typeof fetch = (input, init) => {
  const get = !init?.method || init.method === 'GET';
  if (!get || init?.signal || !String(input).includes('/rest/v1/')) return fetch(input, init);
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 30_000);
  return fetch(input, { ...init, signal: ctl.signal });
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
  global: { fetch: fetchWithLimit },
});

/** Cihazda kayıtlı oturum (süresi dolmuş olabilir; ağ beklenmeden okunur) */
export function storedSession(): Session | null {
  try {
    const raw = localStorage.getItem(`sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`);
    const s = raw ? JSON.parse(raw) : null;
    return s?.user?.id && s.refresh_token ? s : null;
  } catch { return null; }
}
