/**
 * Mesai saatleri (Türkiye saati, UTC+3; yaz saati yok): hafta içi 08:30-18:00, cumartesi 08:30-14:00, pazar kapalı.
 * Talep hazırlama süreleri yalnız bu saatler sayılarak hesaplanır (gece ve hafta sonu tatili girmez).
 */
const H = 3600000;
const DAY = 24 * H;
const OPEN = 8.5 * H;
/** Kapanış saati, haftanın gününe göre (0 = pazar) */
const CLOSE = [0, 18, 18, 18, 18, 18, 14].map(h => h * H);

/** İki an arasındaki mesai süresi (ms) */
export const workMs = (from: number, to: number): number => {
  if (!(to > from)) return 0;
  // Türkiye saatine kaydırılır; böylece UTC gün sınırı = yerel gece yarısı
  const a = from + 3 * H, b = to + 3 * H;
  let sum = 0;
  for (let d = Math.floor(a / DAY) * DAY; d < b; d += DAY) sum += Math.max(0, Math.min(b, d + CLOSE[new Date(d).getUTCDay()]) - Math.max(a, d + OPEN));
  return sum;
};

/** Mesai süresi yazısı: hep saat ve dakika (24 mesai saati "1 gün" demek değildir) */
export const workDur = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60000)), h = Math.floor(m / 60);
  return !h ? `${m} dk` : m % 60 ? `${h} sa ${m % 60} dk` : `${h} sa`;
};
