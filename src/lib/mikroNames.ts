import { QuoteItem } from '../types';

const plain = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Mikro'da adı çift boşlukla kayıtlı malzemeler: v1.63.25'ten önce yüklenen tekliflerde boşluk tekti (kalemde `printName` yok) */
const WRITTEN = new Map([
  '1/2"  SİYAH DOĞALGAZ TEST MANŞONU TRAKYA DÖKÜM ( 100 )',
  // 65338
  '1/2" PN-25 YENİ TİP  END.TİP KÜR VANA KONSAN 3310(K.AD 100)',
  '1"   PN-25 YENİ TİP  END.TİP KÜR VANA KONSAN 3330(K.AD 40)',
  '2"   PN-25 YENİ TİP  END.TİP KÜR VANA KONSAN 3360(K.AD 10)',
  'Q 65  FAF DİSKO ÇEKVALF SFERO 2371',
  'Q 80  FAF DİSKO ÇEKVALF SFERO 2371',
  'Q100  FAF DİSKO ÇEKVALF SFERO 2371',
  'Q 125  FAF DİSKO ÇEKVALF SFERO 2371',
  'Q 200  FAF DİSKO ÇEKVALF SFERO 2371',
  '5 LT      HAVA TÜPÜ',
].map(n => [plain(n), n]));

/** Resmi teklifte yazılacak ad: Mikro'daki boşluklarıyla (ad sonradan değiştirildiyse yeni ad) */
export function printName(it: QuoteItem): string {
  const name = plain(it.productName);
  const written = it.printName && plain(it.printName) === name ? it.printName.trim() : WRITTEN.get(name) || it.productName;
  return (written + (it.notes ? ` ${it.notes}` : '')).replace(/[\r\n\t]+/g, ' ').trim();
}

/** İskonto sütunları: "55" ve "7,00" (iskonto sonradan değiştirildiyse tek iskonto) */
export function printDiscs(it: QuoteItem): [number, number] {
  const [a, b] = it.printDisc || [0, 0];
  const both = 100 * (1 - (1 - a / 100) * (1 - b / 100));
  return it.printDisc && Math.abs(both - it.discount) < 0.01 ? [a, b] : [it.discount || 0, 0];
}

const key = (items: QuoteItem[]) => JSON.stringify(items.map(it =>
  Object.entries(it).filter(([k, v]) => k !== 'id' && k !== 'printName' && k !== 'printDisc' && v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))));

/** Var olan teklif aynı PDF'ten yeniden yüklendiyse (tek fark `printName`/`printDisc`) eski kalemler kalır: yazılış farkı revize sayılmasın */
export const keepItems = (prev: QuoteItem[] | undefined, next: QuoteItem[]) => (prev?.length && key(prev) === key(next) ? prev : next);
