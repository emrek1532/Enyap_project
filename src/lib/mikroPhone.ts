/** Mikro telefonu "90(274)223 23 40" → "0274 223 23 40"; boş "()" → ''; yalnız alan kodu "90(248)" → "0248" */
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
  if (d.length === 10) d = '0' + d;
  return d.length === 11 ? `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7, 9)} ${d.slice(9)}` : d;
}
