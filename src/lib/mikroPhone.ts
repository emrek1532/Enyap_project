/** Alan kodu ve Mikro'da yazıldığı gibi numara: "90(272)5129806" → ["272", "5129806"], "0388 233 24 58" → ["388", "233 24 58"] */
export function splitWritten(v: string): [string, string] | null {
  const raw = (v || '').trim();
  if (/[^\d\s()+-]/.test(raw)) return null;
  const n = raw.replace(/\D/g, '').length;
  const lead = n === 12 && /^\+?90/.test(raw) ? 2 : n === 11 && /^\D*0/.test(raw) ? 1 : n === 10 ? 0 : -1;
  if (lead < 0) return null;
  let seen = 0, i = 0, area = '';
  for (; seen < lead + 3; i++) if (/\d/.test(raw[i])) { if (seen >= lead) area += raw[i]; seen++; }
  return [area, raw.slice(i).replace(/^[\s()-]+/, '')];
}

/** Aynı numaranın yalnız yazılışı mı farklı ("0272 512 98 06" ile "0272 5129806") */
export const sameNumber = (a?: string, b?: string) => { const d = (x?: string) => (x || '').replace(/\D/g, ''); return d(a).length === 11 && d(a) === d(b); };

/** Mikro telefonu "90(274)223 23 40" → "0274 223 23 40"; boş "()" → ''; yalnız alan kodu "90(248)" → "0248".
 *  Numaranın boşlukları Mikro'daki gibi kalır ("90(272)5129806" → "0272 5129806"): resmi teklifte öyle basılır */
export function mikroPhone(v: string): string {
  const raw = (v || '').trim();
  // "90(248)" gibi numarası boş, yalnız alan kodu olan kayıt: alan kodu korunur
  const pm = raw.match(/^\+?(?:90)?\s*\(\s*0?(\d{3})\s*\)\D*$/); // "90(274)." de olur
  if (pm) return '0' + pm[1];
  let d = raw.replace(/\D/g, '');
  // Cep numarası alan kodunun yanına yazılmış: "90(246)5453058480" → "0545 305 84 80"
  const mob = raw.match(/\(\s*0?\d{3}\s*\)\s*0?(5\d{9})\D*$/);
  if (mob) d = mob[1];
  if (d.startsWith('90') && d.length >= 12) d = d.slice(2);
  if (/^0?\d{3}$/.test(d) && !/^0?0/.test(d)) return d.length === 3 ? '0' + d : d; // yalnız alan kodu
  if (d.length < 7) return '';
  if (d.length > 10 && !d.startsWith('0')) d = d.slice(0, 10); // dahili no eklenmiş: ilk 10 hane
  if (d.length > 11 && d.startsWith('0')) d = d.slice(0, 11); // iki numara yan yana: ilki
  const w = mob ? null : splitWritten(raw);
  if (w && /^\D*(?:90)?\D*0?\d{3}[)\s]/.test(raw)) return `0${w[0]} ${w[1]}`; // alan kodu ayrı yazılmış
  if (d.length === 10) d = '0' + d;
  return d.length === 11 ? `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7, 9)} ${d.slice(9)}` : d;
}
