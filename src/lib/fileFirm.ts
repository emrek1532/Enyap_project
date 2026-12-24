import { foldName } from './customerInsights';

/** Kısaltmaların açık yazılışı (PDF dosya adında firmanın ikinci kelimesi için) */
const FULL: Record<string, string> = {
  muh: 'Mühendislik', ins: 'İnşaat', mak: 'Makina', malz: 'Malzemeleri', tes: 'Tesisat', taah: 'Taahhüt',
  end: 'Endüstri', ikl: 'İklimlendirme', yap: 'Yapı', em: 'Emlak', sist: 'Sistemleri', nak: 'Nakliyat',
  tar: 'Tarım', tur: 'Turizm', turz: 'Turizm', oto: 'Oto', paz: 'Pazarlama', san: 'Sanayi', tic: 'Ticaret',
};
/** Firmayı anlatmayan ekler: buraya gelince durulur */
const STOP = new Set(['ve', 'ltd', 'limited', 'sti', 'sirketi', 'as', 'anonim']);

/** PDF dosya adında firmanın ilk iki kelimesi; kısaltma açık yazılır:
 *  "Esen Yapı Malz.…" → "Esen Yapı", "Bağcı Ticaret Mehmet Bağcı" → "Bağcı Ticaret", "Umut32 Müh.D.Gaz …" → "Umut32 Mühendislik".
 *  Tireden sonraki kişi adı atılır; tek kelimeye bitişik tire adın parçasıdır ("Bek-Sa", "Sarı-Tez"). */
export const fileFirm = (name: string) => {
  const main = name.trim()
    .split(/\s+-/)[0]
    .replace(/(\s\S+?)-\s*\p{Lu}.*$/u, '$1')
    .replace(/(^|[\s.])D\.\s?Gaz(?!\p{L})/gu, '$1Doğalgaz')
    .replace(/Doğal Gaz(?!\p{L})/gu, 'Doğalgaz');
  const [first, ...rest] = main.split(/\s+/);
  const head = /\..*\.$/.test(first) ? first : first.replace(/[.,]+$/, ''); // "M.Ç." baş harfleri olduğu gibi
  const second = rest.join(' ').replace(/^A\.\s?Ş.*$/, '').split(/[\s.,]+/).filter(Boolean)[0];
  if (!second || STOP.has(foldName(second))) return head || name;
  if (second.length === 1 && rest[1]) return `${head} ${second} ${rest[1]}`; // "Davraz A Life"
  return `${head} ${FULL[foldName(second)] || second}`;
};
