/**
 * Bildirimin simgesi: başlığın başındaki işaret (🔎, ✏️ …) yazıdan çıkarılır, yerine satır başında üç boyutlu resim konur
 * (Microsoft Fluent Emoji 3D, MIT; `src/assets/notif`). İşaretsiz başlıklarda işaret yazıdan, o da yoksa bildirimin türünden seçilir.
 */
// Ayrı dosya kalırlar (koda gömülmez): ana dosya büyümez, bir kez iner, sonraki sürümlerde önbellekten gelir
const FILES = import.meta.glob<string>('../assets/notif/*.webp', { eager: true, query: '?no-inline', import: 'default' });
const ICONS: Record<string, string> = {
  '🔎': 'buyutec', '✏': 'kalem', '✅': 'onay', '📥': 'gelen', '📨': 'talep', '🛠': 'alet', '🚫': 'iptal', '⚠': 'uyari', '🗑': 'cop',
  '📦': 'koli', '🛒': 'sepet', '🚚': 'kamyon', '📝': 'not', '📌': 'igne', '⏰': 'alarm', '⏳': 'kumsaati', '📞': 'telefon', '💬': 'mesaj',
  '❓': 'soru', '📊': 'grafik', '📋': 'pano', '👀': 'goz', '🔐': 'kilit', '💰': 'para', '📄': 'belge', '🔔': 'zil',
};
const BY_TEXT: [RegExp, string][] = [
  [/^Kontrol bekleyen/i, '🔎'],
  [/^Teklif hatırlatma/i, '📞'],
  [/^(Yeni müşteri talebi|Yeni talep)|talep atadı/i, '📨'],
  [/^Bekleyen talep|talep teklif bekliyor|^Talep bekliyor/i, '⏳'],
  [/^Görev tamamlandı|onaylandı/i, '✅'],
  [/^Yeni görev/i, '📌'],
  [/^Satın alma/i, '🛒'],
  [/^Malzeme geldi|^Siparişe alındı/i, '📦'],
  [/özet/i, '📊'],
];
const BY_KIND: Record<string, string> = { quote: '📄', request: '📨', task: '📌', po: '🛒', money: '💰', other: '🔔' };
const LEAD = /^(\p{Extended_Pictographic}[\uFE0F\u200D\p{Extended_Pictographic}]*)\s*/u;

export function notifLook(title: string, kind: string): { img: string; text: string } {
  const lead = title.match(LEAD);
  const mark = (lead?.[1] || BY_TEXT.find(([re]) => re.test(title))?.[1] || BY_KIND[kind] || '🔔').replace(/\uFE0F/g, '');
  return { img: FILES[`../assets/notif/${ICONS[mark] || 'zil'}.webp`], text: (lead && title.slice(lead[0].length)) || title };
}
