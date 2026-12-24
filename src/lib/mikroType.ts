/**
 * Mikro harfleri yazı tipinin ölçüsünden çok az farklı aralıkla dizer (binde, artı = daha dar; orijinal PDF'ten ölçüldü).
 * Bu yüzden aynı satır bizde 0,1-0,8 mm uzun/kısa çıkıyor, ünvan bir harf erken kesiliyordu. ␣ = boşluk
 */
const NARROW: Record<string, Map<string, number>> = Object.fromEntries(Object.entries({
  normal: "␣-7 \"-6 ,-9 .-10 /-13 03 16 25 35 45 53 66 76 84 94 :-7 A-2 B-1 C6 D2 E-3 F-1 G-1 I-1 K-4 L2 M8 O2 P-1 Q-1 R2 S-6 T-3 U7 V-1 W-37 Y-5 Z-4 c-10 f-13 y10 Ö5 Ğ-1 İ-5 Ş-2",
  bold: "␣-5 ,-9 .-6 05 15 24 33 44 56 62 76 83 93 A49 D4 E-3 F-3 G2 I-13 K5 L-4 M-14 N5 O2 P-5 R2 S-6 T13 U3 V-1 Y10 Z-1 a4 d-1 e5 h-10 i-6 k4 l-1 m-6 n-1 o-4 p-1 s3 t9 u-1 v6 Ö-1 Ü2 ü-10 Ğ-1 İ-4 ı-1 Ş-3",
  bolditalic: "␣-1 .-7 F-6 M13 N6 S-1 T-1 a4 e6 i-1 k3 m-11 n-10 o-1 r4 s6 y3 ü-1 İ7 ı-1",
}).map(([style, list]) => [style, new Map(list.split(' ').map(p => [p[0] === '␣' ? ' ' : p[0], Number(p.slice(1))] as const))]));

/** Yazının Mikro'daki genişliğine gelmesi için harf arası düzeltme (mm) */
export function spacing(s: string, style: string, pt: number): number {
  const t = NARROW[style];
  const chars = [...s];
  if (chars.length < 2 || pt !== 8.04) return 0; // başlık (9,96) zaten tutuyor
  const sum = chars.slice(0, -1).reduce((a, ch) => a + (t.get(ch) || 0), 0);
  return -(sum / 1000) * pt * (25.4 / 72) / (chars.length - 1);
}
