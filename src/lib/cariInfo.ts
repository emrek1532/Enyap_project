/**
 * Mikro "cari bilgiler" listesi (Excel): adres (cadde, sokak, posta kodu, ilçe, il), telefon, vergi dairesi ve no.
 * Müşteriler Mikro cari koduyla, tedarikçiler (Satıcı) adıyla eşleşir. Yalnız bu alanlar yazılır; yeni cari açılmaz.
 */
import { Customer } from '../types';
import { readXlsxRows } from './xlsxRead';
import { foldName } from './customerInsights';

export interface CariInfo { street?: string; lane?: string; postalCode?: string; district?: string; province?: string; taxOffice?: string; taxNo?: string }
/** code: Mikro cari kodu (KODU) · muhCode: muhasebe kodu (MUH.KODU, ör. 320.01.0897; tedarikçilerde kayıtlı olan) */
export interface CariInfoRow extends CariInfo { code: string; muhCode?: string; title: string; supplier: boolean; phone?: string }

export const CARI_FIELDS: (keyof CariInfo)[] = ['street', 'lane', 'postalCode', 'district', 'province', 'taxOffice', 'taxNo'];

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

/** Tam numara mı (alan kodu + 7 hane) */
const fullPhone = (p: string) => p.replace(/\D/g, '').length === 11;

/** Başlıkta cadde/vergi sütunları varsa cari bilgi dosyasıdır (bakiye listesi değil) */
export function readCariInfoXlsx(buf: ArrayBuffer): CariInfoRow[] | null {
  const rows = readXlsxRows(buf).map(r => r.map(c => (c == null ? '' : String(c).trim())));
  const head = rows.findIndex(r => r.some(c => /^cadde$/i.test(c)) && r.some(c => /^vd\.?\s*(no|adı|adi)$/i.test(c)));
  if (head < 0) return null;
  const h = rows[head].map(c => foldName(c).replace(/\s+/g, ' '));
  const col = (re: RegExp) => h.findIndex(c => re.test(c));
  const ix = {
    code: col(/^kodu$/), muh: col(/^muh/), title: col(/^unvani/), street: col(/^cadde/), lane: col(/^sokak/), pk: col(/^p\.? ?kodu|posta/),
    district: col(/^ilce/), province: col(/^il$/), phone: col(/^tel/), phones: h.map((c, i) => (/tel|cep|gsm/.test(c) && !/fax|faks/.test(c) ? i : -1)).filter(i => i >= 0), vd: col(/^vd\.? ?adi|vergi dairesi/), vdno: col(/^vd\.? ?no|vergi no/), kind: col(/baglanti/),
  };
  const g = (r: string[], i: number) => (i >= 0 ? (r[i] || '').replace(/\s+/g, ' ').trim() : '') || undefined;
  // Telefon: ilk telefon sütunu; tam numara yoksa diğer telefon sütunları (Tel 2, Cep, GSM); hiçbiri tam değilse alan kodu
  const pickPhone = (r: string[]) => {
    const list = [ix.phone, ...ix.phones.filter(i => i !== ix.phone)].filter(i => i >= 0).map(i => mikroPhone(g(r, i) || '')).filter(Boolean);
    return list.find(fullPhone) || list[0] || undefined;
  };
  return rows.slice(head + 1).map(r => ({
    code: g(r, ix.code) || '', muhCode: g(r, ix.muh), title: g(r, ix.title) || '', supplier: /satıcı|satici/i.test(g(r, ix.kind) || ''),
    street: g(r, ix.street), lane: g(r, ix.lane), postalCode: g(r, ix.pk), district: g(r, ix.district), province: g(r, ix.province),
    phone: pickPhone(r), taxOffice: g(r, ix.vd), taxNo: g(r, ix.vdno),
  })).filter(r => r.code && r.title);
}

/** Tedarikçi adı karşılaştırma anahtarı: Türkçe harf ve noktalama önemsiz */
export const nameKey = (s: string) => foldName(s).replace(/[^a-z0-9]/g, '');

/** Satırdaki dolu alanları kayda yazar; değişmediyse null */
export function mergeInfo<T extends CariInfo & { phone?: string }>(cur: T, r: CariInfoRow): T | null {
  const next: T = { ...cur };
  let changed = false;
  for (const k of CARI_FIELDS) { const v = r[k]; if (v && v !== cur[k]) { (next as any)[k] = v; changed = true; } }
  // Telefon yalnız boşsa (ya da yalnız alan kodu varsa) doldurulur; elle girilen tam numara korunur
  const curDigits = (cur.phone || '').replace(/\D/g, '').length;
  if (r.phone && r.phone !== cur.phone && (curDigits === 0 || (curDigits < 7 && fullPhone(r.phone)))) { next.phone = r.phone; changed = true; }
  return changed ? next : null;
}

/** Müşteri eşleştirme: Mikro cari kodu, yoksa Mikro ünvanı / ad birebir */
export function matchCariCustomers(rows: CariInfoRow[], customers: Customer[]) {
  const byCode = new Map(rows.map(r => [r.code.replace(/\*$/, ''), r]));
  const byName = new Map(rows.map(r => [nameKey(r.title), r]));
  const out: { customer: Customer; row: CariInfoRow }[] = [];
  for (const c of customers) {
    const r = (c.mikroCode && byCode.get(c.mikroCode.replace(/\*$/, ''))) || byName.get(nameKey(c.mikroTitle || '')) || byName.get(nameKey(c.name));
    if (r) out.push({ customer: c, row: r });
  }
  return out;
}

export const addressLine = (x: CariInfo) =>
  [x.street, x.lane, [x.postalCode, x.district].filter(Boolean).join(' '), x.province].filter(Boolean).join(', ');
export const taxLine = (x: CariInfo) => [x.taxOffice, x.taxNo].filter(Boolean).join(' · ');
