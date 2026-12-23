/**
 * Bildirimin simgesi ve rengi: başlığın başındaki işaret (🔎, ✏️ …) kutucuğa alınır, yazıdan çıkarılır.
 * İşaretsiz gönderilen başlıklarda işaret yazıdan, o da yoksa bildirimin türünden seçilir.
 */
const TONE = {
  blue: 'bg-sky-100 ring-sky-300/70',
  indigo: 'bg-indigo-100 ring-indigo-300/70',
  green: 'bg-emerald-100 ring-emerald-300/70',
  amber: 'bg-amber-100 ring-amber-300/70',
  orange: 'bg-orange-100 ring-orange-300/70',
  red: 'bg-rose-100 ring-rose-300/70',
  purple: 'bg-violet-100 ring-violet-300/70',
  pink: 'bg-fuchsia-100 ring-fuchsia-300/70',
  teal: 'bg-teal-100 ring-teal-300/70',
  gray: 'bg-slate-100 ring-slate-300/70',
};
const BY_ICON: Record<string, keyof typeof TONE> = {
  '🔎': 'purple', '✏': 'orange', '✅': 'green', '📥': 'blue', '📨': 'blue', '🛠': 'amber', '🚫': 'red', '⚠': 'red',
  '📦': 'teal', '🛒': 'pink', '🚚': 'indigo', '📝': 'amber', '📌': 'amber', '⏰': 'red', '⏳': 'orange', '📞': 'green',
  '💬': 'green', '❓': 'pink', '📊': 'indigo', '📋': 'orange', '👀': 'purple', '🔐': 'gray', '💰': 'green', '📄': 'blue', '🔔': 'amber',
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

export function notifLook(title: string, kind: string): { icon: string; tone: string; text: string } {
  const lead = title.match(LEAD);
  const icon = lead?.[1] || BY_TEXT.find(([re]) => re.test(title))?.[1] || BY_KIND[kind] || '🔔';
  // \uFE0F: 🛠 gibi işaretler bazı cihazlarda siyah-beyaz çizilmesin
  return { icon: /\uFE0F/.test(icon) ? icon : `${icon}\uFE0F`, tone: TONE[BY_ICON[icon.replace(/\uFE0F/g, '')] || 'blue'], text: (lead && title.slice(lead[0].length)) || title };
}
