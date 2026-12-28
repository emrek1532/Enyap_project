/**
 * Hafta sonu tatili: cumartesi 14:00 → pazartesi 08:30 (Türkiye saati, UTC+3; yaz saati yok).
 * Hazırlama süreleri bu aralık çıkarılarak hesaplanır; hafta içi geceler sayılır.
 */
const H = 3600000;
const WEEK = 168 * H;
/** Bir cumartesi 14:00 (3 Ocak 2026, 11:00 UTC) */
const START = Date.UTC(2026, 0, 3, 11);
const LEN = 42.5 * H;

/** İki an arasındaki süre (ms), hafta sonu tatili düşülmüş */
export const workMs = (from: number, to: number): number => {
  if (!(to > from)) return 0;
  let off = 0;
  for (let s = START + Math.floor((from - START) / WEEK) * WEEK; s < to; s += WEEK) off += Math.max(0, Math.min(to, s + LEN) - Math.max(from, s));
  return to - from - off;
};
