/** Talep dosyaları: fotoğraf küçültme ve eski kayıtlarda saklı "okunan satır" türleri (talep okuma v1.63.1'de kaldırıldı). */
import type { Material } from './materials';

export interface ReqLine { text: string; item: string; qty: number; unit: string; unsure: boolean }
export interface Match { cands: Material[]; pick: string | null; via: 'pref' | 'unique' | 'choose' | 'none' }

/** Fotoğrafı küçültüp (uzun kenar 1600 px) JPEG data URL'e çevirir: hem hızlı gider hem kotayı az harcar */
export async function imageToDataUrl(file: File, max = 1600): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}
