/**
 * Ürün fotoğrafları (Malzemeler, firma fiyat listeleri).
 * Fotoğraf malzemeye değil modele bağlıdır: "FAF3550" fotoğrafı DN40'tan DN300'e bütün ölçülerde görünür.
 * Bizim malzeme fotoğrafa bağlı olduğu firma kalemi üzerinden ulaşır. Fotoğraf yoksa kutu simgesi gösterilir;
 * tahmini (başka ürünün) fotoğrafı asla gösterilmez.
 * Kaynak: katalog fotoğrafları uygulamayla gelir (`/products/katalog.json`, cihazda önbellekte);
 * elle eklenenler `product_photos` tablosunda (oturumda bir kez, yalnız anahtar + adres).
 */
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { Material, foldTr } from './materials';
import { SupplierItem } from './suppliers';
import { Currency } from './money';

export interface PhotoInfo { url: string | null; source?: string; specs?: string[] }
type SupRef = Pick<SupplierItem, 'listName' | 'code' | 'name'>;
export interface PhotoRef { own?: string; sup?: SupRef }

const norm = (s: string) => foldTr(s || '').replace(/\s+/g, ' ').trim();
const SIZES = [/\bdn\s?\d+(\s?[-/x]\s?\d+)*\b/g, /ø\s?\d+/g, /\b\d+(\s+\d+\/\d+|\/\d+)?\s?("|''|”|″|inc\b)/g, /\b\d+([.,]\d+)?\s?mm\b/g];
/** Ürünün ölçüsüz adı: "Glob Vana - PN16 DN100" → "glob vana - pn16" */
export const nameFamily = (name: string) => SIZES.reduce((s, r) => s.replace(r, ' '), norm(name)).replace(/\s+/g, ' ').trim();
/** Addaki ölçü: DN100, 1 1/2", Ø110, 20 mm (yoksa boş) */
export const sizeOf = (name: string) =>
  (/\bDN\s?\d+(\s?[-/x]\s?\d+)*\b/i.exec(name) || /\d+(\s+\d+\/\d+|\/\d+)?\s?("|''|”|″)/.exec(name) || /Ø\s?\d+/.exec(name) || /\b\d+([.,]\d+)?\s?mm\b/i.exec(name))?.[0].replace(/^dn\s?/i, 'DN') || '';

const codeKey = (s: SupRef) => `${norm(s.listName)}|c:${norm(s.code)}`;
// Yedek parçada ad aynı, kod farklı olabiliyor ("Conta" / "Kapak"): koddaki harfler de anahtara girer
const famKey = (s: SupRef) => `${norm(s.listName)}|n:${nameFamily(s.name)}~${norm(s.code).replace(/[^a-z]/g, '')}`.slice(0, 300);
const ownKey = (code: string) => `own|${code.trim().toUpperCase()}`;

const catalog = new Map<string, PhotoInfo>();
const manual = new Map<string, string | null>();
let loading: Promise<void> | null = null;
let version = 0;
const subs = new Set<() => void>();
const bump = () => { version++; subs.forEach(f => f()); };

async function loadCatalog() {
  // Sürüm adreste: güncellemeden sonraki ilk açılışta service worker eski sürümün listesini veriyordu
  const r = await fetch(`/products/katalog.json?v=${__APP_VERSION__}`);
  if (!r.ok) throw new Error('katalog');
  const j = await r.json() as { specs: Record<string, string[]>; lists: Record<string, { img: string; src: string; spec: number | null; codes: string[]; fams?: string[] }[]> };
  for (const [list, models] of Object.entries(j.lists)) {
    for (const m of models) {
      const info = { url: `/products/${m.img}`, source: m.src, specs: m.spec ? j.specs[m.spec] : undefined };
      for (const c of m.codes) catalog.set(`${list}|c:${c}`, info);
      // Kodsuz listeler (Sardogan, ERG, Nesil…): ürünün ölçüsüz adıyla (famKey ile aynı kural)
      for (const f of m.fams || []) catalog.set(`${list}|n:${f}`.slice(0, 300), info);
    }
  }
}
async function loadManual() {
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('product_photos').select('key,url').order('key').range(from, from + 999);
    if (error) throw error;
    for (const r of data || []) manual.set(r.key, r.url);
    if (!data || data.length < 1000) return;
  }
}
function load() {
  loading ||= Promise.allSettled([loadCatalog(), loadManual()]).then(rs => {
    if (rs.some(r => r.status === 'rejected')) loading = null; // sonraki açılışta yeniden denenir
    bump();
  });
}

export function photoOf({ own, sup }: PhotoRef): PhotoInfo {
  const cat = sup ? (sup.code && catalog.get(codeKey(sup))) || catalog.get(famKey(sup)) : undefined;
  for (const k of [own && ownKey(own), sup && sup.code && codeKey(sup), sup && famKey(sup)]) {
    if (k && manual.has(k)) return { url: manual.get(k)!, source: manual.get(k) ? 'elle eklendi' : undefined, specs: cat?.specs };
  }
  return cat || { url: null };
}

/** Fotoğraflar yüklenince / değişince ekranı yeniler */
export function useProductPhotos() {
  const [, set] = useState(version);
  useEffect(() => {
    const f = () => set(version);
    subs.add(f); f(); load();
    return () => { subs.delete(f); };
  }, []);
  return photoOf;
}

async function shrink(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error('Resim okunamadı')); i.src = url; });
    const k = Math.min(1, 800 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const to = (t: string) => new Promise<Blob | null>(ok => c.toBlob(ok, t, 0.85));
    const w = await to('image/webp');
    const b = w?.type === 'image/webp' ? w : await to('image/jpeg'); // iPhone webp yazamıyor
    if (!b) throw new Error('Resim hazırlanamadı');
    return b;
  } finally { URL.revokeObjectURL(url); }
}

/** Fotoğrafı ekler/değiştirir (null: kaldırır). Firma kalemine bağlıysa ürünün bütün ölçülerine geçer. */
export async function saveProductPhoto(ref: PhotoRef, file: File | null) {
  let url: string | null = null;
  if (file) {
    const blob = await shrink(file);
    const path = `${crypto.randomUUID()}.${blob.type === 'image/webp' ? 'webp' : 'jpg'}`;
    const { error } = await supabase.storage.from('products').upload(path, blob, { contentType: blob.type, cacheControl: '31536000' });
    if (error) throw error;
    url = supabase.storage.from('products').getPublicUrl(path).data.publicUrl;
  }
  const { own, sup } = ref;
  const keys: string[] = [];
  if (sup) keys.push(sup.code && (catalog.has(codeKey(sup)) || nameFamily(sup.name) === norm(sup.name)) ? codeKey(sup) : famKey(sup));
  if (own && (!sup || manual.has(ownKey(own)))) keys.push(ownKey(own));
  if (!keys.length) return;
  const { error } = await supabase.from('product_photos').upsert(keys.map(key => ({ key, url })));
  if (error) throw error;
  keys.forEach(k => manual.set(k, url));
  bump();
}

/* ---- bizim malzeme ↔ firma kalemi ---- */
export interface SupLink extends SupplierItem { listDate?: string }
const SEL = 'id,list_id,code,name,price,currency,unit,our_code,grp,supplier_lists(name,discount,list_date)';
const toLink = (r: any): SupLink => ({
  id: Number(r.id), listId: r.list_id, listName: r.supplier_lists?.name || '', discount: Number(r.supplier_lists?.discount || 0), listDate: r.supplier_lists?.list_date || '',
  code: r.code || '', name: r.name || '', price: Number(r.price || 0), currency: (r.currency || 'TRY') as Currency, unit: r.unit || 'Adet', ourCode: r.our_code, grp: r.grp || undefined,
});

/** Sayfadaki malzemelerin bağlı olduğu firma kalemleri (sayfa başına tek sorgu) */
export async function fetchLinks(codes: string[]): Promise<Record<string, SupLink[]>> {
  if (!codes.length) return {};
  const { data, error } = await supabase.from('supplier_items').select(SEL).in('our_code', codes).limit(400);
  if (error) throw error;
  const out: Record<string, SupLink[]> = {};
  for (const r of data || []) { const l = toLink(r); if (l.ourCode) (out[l.ourCode] ||= []).push(l); }
  return out;
}

const near = (m: Pick<Material, 'price' | 'currency'>, l: SupLink) => (m.price > 0 && l.price > 0 && m.currency === l.currency ? Math.abs(l.price / m.price - 1) : 9);
/** Birden çok listeye bağlıysa: fiyatı en yakın olan */
export const bestLink = (m: Pick<Material, 'price' | 'currency'>, links?: SupLink[]): SupLink | undefined =>
  links?.length ? [...links].sort((a, b) => near(m, a) - near(m, b) || b.id - a.id)[0] : undefined;
/** Firma iskontosu bizim fiyata ancak fiyatlar aynı listeyse (en çok %25 fark) uygulanır; yoksa 0 */
export const discountFor = (m: Pick<Material, 'price' | 'currency'>, l?: SupLink) => (l && near(m, l) <= 0.25 ? l.discount : 0);

/** Aynı ürünün diğer ölçüleri (aynı listede aynı ölçüsüz ad ve kod ailesi) */
export async function fetchSizes(s: SupplierItem): Promise<SupLink[]> {
  const size = sizeOf(s.name);
  if (!size) return [];
  const at = s.name.search(/\bDN\s?\d|\d+(\s+\d+\/\d+|\/\d+)?\s?("|''|”|″)|Ø\s?\d|\b\d+([.,]\d+)?\s?mm\b/i);
  const head = s.name.slice(0, Math.max(0, at)).trim().replace(/[%_\\]/g, '\\$&');
  if (head.length < 4) return [];
  const { data, error } = await supabase.from('supplier_items').select(SEL).eq('list_id', s.listId).ilike('name', `${head}%`).order('id').limit(120);
  if (error) throw error;
  const k = famKey(s);
  const rows = (data || []).map(toLink).filter(x => famKey(x) === k && sizeOf(x.name) && x.price > 0);
  // Ad aynı ama model ayrı olabilir (FAF5111 / FAF5112): kodlar ölçüye göre değişmiyorsa yalnız aynı kod
  const same = rows.filter(x => x.code === s.code);
  return (same.length > 1 ? same : rows).slice(0, 40);
}

export async function fetchMaterial(code: string): Promise<Material | null> {
  const { data, error } = await supabase.from('materials').select('code,name,price,currency,unit,vat_rate,stock,updated_at').eq('code', code).maybeSingle();
  if (error) throw error;
  return data && { code: data.code, name: data.name ?? '', price: Number(data.price ?? 0), currency: (data.currency || 'TRY') as Currency, unit: data.unit || 'Adet', vatRate: Number(data.vat_rate ?? 20), stock: data.stock == null ? null : Number(data.stock), updatedAt: data.updated_at ?? undefined };
}
