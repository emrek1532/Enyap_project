/**
 * Mikro "cari bilgiler" listesi (Excel): adres (cadde, sokak, posta kodu, ilçe, il), telefon, vergi dairesi ve no.
 * Müşteriler Mikro cari koduyla, tedarikçiler (Satıcı) adıyla eşleşir. Yalnız bu alanlar yazılır; yeni cari açılmaz.
 */
import { Customer } from '../types';
import { readXlsxRows } from './xlsxRead';
import { foldName } from './customerInsights';
import { mikroPhone, sameNumber } from './mikroPhone';

export interface CariInfo { street?: string; lane?: string; postalCode?: string; district?: string; province?: string; taxOffice?: string; taxNo?: string }
/** code: Mikro cari kodu (KODU) · muhCode: muhasebe kodu (MUH.KODU, ör. 320.01.0897; tedarikçilerde kayıtlı olan) */
export interface CariInfoRow extends CariInfo { code: string; muhCode?: string; title: string; supplier: boolean; phone?: string; fax?: string }

export const CARI_FIELDS: (keyof CariInfo)[] = ['street', 'lane', 'postalCode', 'district', 'province', 'taxOffice', 'taxNo'];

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
    district: col(/^ilce/), province: col(/^il$/), phone: col(/^tel/), phones: h.map((c, i) => (/tel|cep|gsm/.test(c) && !/fax|faks/.test(c) ? i : -1)).filter(i => i >= 0), fax: col(/fax|faks/), vd: col(/^vd\.? ?adi|vergi dairesi/), vdno: col(/^vd\.? ?no|vergi no/), kind: col(/baglanti/),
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
    phone: pickPhone(r), fax: mikroPhone(g(r, ix.fax) || '') || undefined, taxOffice: g(r, ix.vd), taxNo: g(r, ix.vdno),
  })).filter(r => r.code && r.title);
}

/** Tedarikçi adı karşılaştırma anahtarı: Türkçe harf ve noktalama önemsiz */
export const nameKey = (s: string) => foldName(s).replace(/[^a-z0-9]/g, '');

/** Satırdaki dolu alanları kayda yazar; değişmediyse null. Faks yalnız müşteride tutulur (`withFax`) */
export function mergeInfo<T extends CariInfo & { phone?: string; fax?: string }>(cur: T, r: CariInfoRow, withFax = false): T | null {
  const next: T = { ...cur };
  let changed = false;
  for (const k of CARI_FIELDS) { const v = r[k]; if (v && v !== cur[k]) { (next as any)[k] = v; changed = true; } }
  // Telefon yalnız boşsa (ya da yalnız alan kodu varsa) doldurulur; elle girilen tam numara korunur
  const curDigits = (cur.phone || '').replace(/\D/g, '').length;
  if (r.phone && r.phone !== cur.phone && (curDigits === 0 || (curDigits < 7 && fullPhone(r.phone)))) { next.phone = r.phone; changed = true; }
  // Aynı numara Mikro'da farklı boşlukla yazılmışsa Mikro'daki yazılış alınır (resmi teklif birebir çıksın)
  if (withFax && r.phone && r.phone !== next.phone && sameNumber(r.phone, next.phone)) { next.phone = r.phone; changed = true; }
  if (withFax && r.fax && r.fax !== cur.fax && sameNumber(r.fax, cur.fax)) { next.fax = r.fax; changed = true; }
  if (withFax && r.fax && fullPhone(r.fax) && (cur.fax || '').replace(/\D/g, '').length < 7) { next.fax = r.fax; changed = true; }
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
