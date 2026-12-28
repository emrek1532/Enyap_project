/** Türkçe harfleri ve özel işaretleri düz karşılığına çevirir: "Bağcı – 1.pdf" → "Bagci - 1.pdf" */
export const plainName = (name: string) => name
  .replace(/ı/g, 'i').replace(/[‐-―−]/g, '-').replace(/…/g, '...').replace(/[‘’]/g, "'")
  .normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim();

/** Paylaşılacak dosya. Windows'un paylaşma penceresi adı yanlış kodlamayla okuyor ("–" WhatsApp'ta "â▯▯" görünüyordu),
 *  bu yüzden yalnız Windows'ta ad düz harflerle gider; telefon, tablet ve indirilen dosyada ad aynen kalır. */
export const forShare = (file: File): File => {
  const name = plainName(file.name);
  return /Windows/i.test(navigator.userAgent) && name !== file.name ? new File([file], name, { type: file.type }) : file;
};

/** Dosya adında tarih aralığı: "22.12.2026 - 28.12.2026"; tek ucu boşsa "… ve sonrası" / "… ve öncesi" */
export const rangeName = (from: string, to: string) =>
  from && to ? `${from} - ${to}` : from ? `${from} ve sonrası` : `${to} ve öncesi`;
