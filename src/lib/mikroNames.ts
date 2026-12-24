import { QuoteItem } from '../types';

const plain = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Mikro'da adı çift boşlukla kayıtlı malzemeler: v1.63.25'ten önce yüklenen tekliflerde boşluk tekti (kalemde `printName` yok) */
const WRITTEN = new Map([
  '1/2"  SİYAH DOĞALGAZ TEST MANŞONU TRAKYA DÖKÜM ( 100 )',
].map(n => [plain(n), n]));

/** Resmi teklifte yazılacak ad: Mikro'daki boşluklarıyla (ad sonradan değiştirildiyse yeni ad) */
export function printName(it: QuoteItem): string {
  const name = plain(it.productName);
  const written = it.printName && plain(it.printName) === name ? it.printName.trim() : WRITTEN.get(name) || it.productName;
  return (written + (it.notes ? ` ${it.notes}` : '')).replace(/[\r\n\t]+/g, ' ').trim();
}

const key = (items: QuoteItem[]) => JSON.stringify(items.map(it =>
  Object.entries(it).filter(([k, v]) => k !== 'id' && k !== 'printName' && v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))));

/** Var olan teklif aynı PDF'ten yeniden yüklendiyse (tek fark `printName`) eski kalemler kalır: boşluk farkı revize sayılmasın */
export const keepItems = (prev: QuoteItem[] | undefined, next: QuoteItem[]) => (prev?.length && key(prev) === key(next) ? prev : next);
