/**
 * Bildirimin simgesi: başlığın başındaki işaret (🔎, ✏️ …) kutucuğa alınır, yazıdan çıkarılır.
 * İşaretsiz gönderilen başlıklarda işaret yazıdan, o da yoksa bildirimin türünden seçilir.
 */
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

export function notifLook(title: string, kind: string): { icon: string; text: string } {
  const lead = title.match(LEAD);
  const icon = lead?.[1] || BY_TEXT.find(([re]) => re.test(title))?.[1] || BY_KIND[kind] || '🔔';
  // \uFE0F: 🛠 gibi işaretler bazı cihazlarda siyah-beyaz çizilmesin
  return { icon: /\uFE0F/.test(icon) ? icon : `${icon}\uFE0F`, text: (lead && title.slice(lead[0].length)) || title };
}
