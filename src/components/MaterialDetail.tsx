import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ImageOff, ImagePlus, Loader2, Package, Pencil, Trash2, X } from 'lucide-react';
import { Quote } from '../types';
import { Material } from '../lib/materials';
import { PhotoRef, SupLink, bestLink, discountFor, fetchLinks, fetchMaterial, fetchSizes, saveProductPhoto, sizeOf, useProductPhotos } from '../lib/productPhotos';
import { saleRows } from '../lib/materialSales';
import { PurchaseOrder, STAGES, stageOf } from '../lib/purchases';
import { CURRENCY_LABEL, Currency } from '../lib/money';
import { trMoney, trNum } from '../lib/num';
import { dayOf } from '../lib/dates';
import { viewStatus } from '../lib/quoteRules';
import { STATUS_LABEL } from '../lib/constants';
import { allowed, can, useAccess } from '../lib/access';

const cur = (c: string) => CURRENCY_LABEL[c as Currency] || c;
const dmy = (s?: string | null) => (s ? dayOf(s).split('-').reverse().join('.') : '-');
const low = (u?: string) => (u || 'adet').toLocaleLowerCase('tr');

/** Ürün küçük resmi; fotoğraf yoksa kutu simgesi */
export const ProductThumb: React.FC<{ url: string | null; className?: string; big?: boolean }> = ({ url, className = 'h-12 w-12', big }) => {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [url]);
  return (
    <span className={`${className} shrink-0 flex items-center justify-center overflow-hidden border border-[#E2EAF3] ${big ? 'rounded-2xl p-3' : 'rounded-xl p-1'} ${url && !bad ? 'bg-white' : 'bg-[#F6FAFE]'}`}>
      {url && !bad
        ? <img src={url} alt="" loading="lazy" decoding="async" onError={() => setBad(true)} className="h-full w-full object-contain" />
        : <Package className={`${big ? 'h-14 w-14' : 'h-5 w-5'} text-[#A9BDD3]`} strokeWidth={1.5} />}
    </span>
  );
};

export const CodeChip: React.FC<{ code: string }> = ({ code }) => (
  <span className="inline-block max-w-full whitespace-nowrap rounded-lg max-sm:whitespace-normal max-sm:break-all bg-[#EAF5FC] px-2 py-1 text-xs font-extrabold text-[#173F73]">{code}</span>
);

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-start justify-between gap-3 border-b border-[#EDF2F8] py-2.5 text-sm">
    <span className="shrink-0 text-[#5E7491]">{label}</span>
    <span className="min-w-0 break-words text-right font-bold text-[#17365D]">{children}</span>
  </div>
);
const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="py-10 text-center text-sm text-[#5E7491]">{children}</p>;
const Title: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="mb-1 text-sm font-extrabold text-[#0B2343]">{children}</div>;

export interface DetailTarget { own?: Material; sup?: SupLink }
type Tab = 'info' | 'sales' | 'lists' | 'po';

/** Malzemeye / firma kalemine dokununca: bilgiler, kime satıldığı, firma fiyat listeleri, satın alma */
export const MaterialDetail: React.FC<{
  target: DetailTarget;
  quotes: Quote[];
  /** Bellekteki satın alma siparişleri (yetki yoksa verilmez, sekme görünmez) */
  purchases?: PurchaseOrder[];
  onOpenQuote?: (q: Quote) => void;
  onOpenPurchase?: (id: string) => void;
  onClose: () => void;
  onEdit?: (m: Material) => void;
  onDelete?: (code: string) => Promise<void>;
}> = ({ target, quotes, purchases, onOpenQuote, onOpenPurchase, onClose, onEdit, onDelete }) => {
  const me = useAccess();
  const photo = useProductPhotos();
  // seed: açılan kayıt (diğer ölçüye dokununca değişir); t: bağlı bilgileriyle tamamlanmış hâli
  const [seed, setSeed] = useState<DetailTarget>(target);
  const [t, setT] = useState<DetailTarget>(target);
  const [tab, setTab] = useState<Tab>('info');
  const [links, setLinks] = useState<SupLink[] | null>(null);
  const [sizes, setSizes] = useState<SupLink[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const [allOffers, setAllOffers] = useState(false);
  const [more, setMore] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const canSup = can(me, 'suppliers'), canOwn = can(me, 'materials');

  // Açılınca: bağlı firma kalemleri, bizim malzeme kartı ve diğer ölçüler (yalnız bu malzeme için)
  const code = t.own?.code || t.sup?.ourCode || null;
  const openSize = (s: SupLink) => { setSeed({ sup: s }); setT({ sup: s }); };
  useEffect(() => {
    let on = true;
    const c = seed.own?.code || seed.sup?.ourCode || null;
    setLinks(null); setAllOffers(false); setMore(false); setError(''); setAsking(false);
    (async () => {
      const [own, byCode] = await Promise.all([
        seed.own || (c && canOwn ? fetchMaterial(c).catch(() => null) : null),
        c && canSup ? fetchLinks([c]).catch(() => ({} as Record<string, SupLink[]>)) : ({} as Record<string, SupLink[]>),
      ]);
      if (!on) return;
      const ls = (c && byCode[c]) || [];
      const sup = seed.sup || (own ? bestLink(own, ls) : undefined);
      setLinks(ls.length ? ls : sup ? [sup] : []);
      setT({ own: own || undefined, sup });
      const sz = sup && canSup ? await fetchSizes(sup).catch(() => []) : [];
      if (on) setSizes(sz);
    })();
    return () => { on = false; };
  }, [seed]); // eslint-disable-line react-hooks/exhaustive-deps

  const { own, sup } = t;
  const name = own?.name || sup?.name || '';
  const fromList = !!target.sup; // firma listesinden açıldıysa fiyat firma listesinin fiyatıdır
  const base = fromList && sup ? sup : own && (own.price > 0 || !sup) ? own : (sup || own)!;
  const disc = base === sup ? sup!.discount : own ? discountFor(own, sup) : 0;
  const net = base.price * (1 - disc / 100);
  const ref: PhotoRef = { own: own?.code || code || undefined, sup };
  const ph = photo(ref);
  const canPhoto = !!me && (me.isAdmin || (sup ? can(me, 'suppliers', 'edit') || can(me, 'materials', 'edit') : can(me, 'materials', 'edit')));

  const rows = useMemo(() => saleRows(quotes, { code, names: [own?.name, code ? undefined : sup?.name] }), [quotes, code, own?.name, sup?.name]);
  const sold = useMemo(() => rows.filter(r => r.q.status === 'onaylandi'), [rows]);
  const qty = sold.reduce((a, r) => a + (r.it.quantity || 0), 0);
  const firms = useMemo(() => {
    const m = new Map<string, { name: string; qty: number; last: string; offers: Set<string>; ok: Set<string> }>();
    for (const r of rows) {
      const k = r.q.customerName.trim().toLocaleLowerCase('tr');
      const f = m.get(k) || { name: r.q.customerName, qty: 0, last: '', offers: new Set<string>(), ok: new Set<string>() };
      f.offers.add(r.q.id);
      if (r.q.status === 'onaylandi') { f.ok.add(r.q.id); f.qty += r.it.quantity || 0; const d = dayOf(r.q.createdAt); if (d > f.last) f.last = d; }
      m.set(k, f);
    }
    return [...m.values()].filter(f => f.ok.size).sort((a, b) => b.qty - a.qty);
  }, [rows]);
  const offers = new Set(rows.map(r => r.q.id)).size, okOffers = new Set(sold.map(r => r.q.id)).size;
  const unit = low(own?.unit || sup?.unit);

  const bought = useMemo(() => {
    const c = (code || '').trim().toUpperCase(), n = name.trim().toLocaleLowerCase('tr');
    return (purchases || []).filter(p => !p.deletedAt).flatMap(p => p.items
      .filter(i => (c && (i.code || '').trim().toUpperCase() === c) || ((!i.code || !c) && i.name.trim().toLocaleLowerCase('tr') === n))
      .map(i => ({ p, i }))).sort((a, b) => b.p.orderDate.localeCompare(a.p.orderDate));
  }, [purchases, code, name]);

  const setPhoto = async (f: File | null) => {
    setBusy(true); setError('');
    try { await saveProductPhoto(ref, f); } catch (e) { setError((e as { message?: string })?.message || 'Fotoğraf kaydedilemedi.'); } finally { setBusy(false); }
  };

  const tabs: [Tab, string, number | null][] = [
    ['info', 'Bilgiler', null], ['sales', 'Kime satıldı', firms.length],
    ...(canSup ? [['lists', 'Fiyat listeleri', links?.length ?? null] as [Tab, string, number | null]] : []),
    ...(purchases ? [['po', 'Satın alma', bought.length] as [Tab, string, number | null]] : []),
  ];
  const btn = 'inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[#C9DDF1] bg-white px-3 text-sm font-bold text-[#173F73] hover:bg-[#F1F6FC] disabled:opacity-60';
  const shown = allOffers ? rows : sold;
  const maxQty = Math.max(1, ...firms.map(f => f.qty));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#0B2343]/50 sm:items-center sm:p-6" onClick={onClose}>
      <div className="flex h-[94vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:h-auto sm:max-h-[92vh] sm:max-w-4xl sm:rounded-3xl" onClick={e => e.stopPropagation()}>
        <div className="flex shrink-0 items-center gap-3 px-4 pb-3 pt-4 sm:gap-4 sm:px-6">
          <ProductThumb url={ph.url} className="h-14 w-14 sm:h-16 sm:w-16" />
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-base font-black leading-snug text-[#0B2343] sm:text-xl">{name}</h3>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
              {code ? <CodeChip code={code} /> : <span className="font-semibold text-[#5E7491]">Bizim koda bağlı değil</span>}
              {base.price > 0 && <span className="text-sm font-black tabular-nums text-[#17365D]">{trMoney(net)} {cur(base.currency)} <span className="text-xs font-semibold text-[#5E7491]">{disc > 0 ? 'net' : 'liste'}</span></span>}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Kapat" className="flex h-9 w-9 shrink-0 items-center justify-center self-start rounded-xl border border-[#E2EAF3] text-[#204D84] hover:bg-[#F1F6FC]"><X className="h-5 w-5" /></button>
        </div>
        <div role="tablist" className="flex shrink-0 gap-4 overflow-x-auto border-b border-[#E2EAF3] px-4 text-[13px] font-bold [scrollbar-width:none] sm:gap-6 sm:px-6 sm:text-sm">
          {tabs.map(([k, l, n]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`whitespace-nowrap border-b-[3px] pb-2.5 ${tab === k ? 'border-[#006DBB] text-[#006DBB]' : 'border-transparent text-[#5E7491] hover:text-[#17365D]'}`}>
              {l}{n != null && <span className="ml-1 text-xs font-semibold opacity-70">{n}</span>}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:min-h-[420px] sm:p-6">
          {error && <div className="mb-3 rounded-lg border border-[#C7DFF5] bg-[#E6F1FB] px-3 py-2 text-xs text-[#173F73]">{error}</div>}
          {tab === 'info' && (
            <div className="grid gap-5 sm:grid-cols-[210px_1fr] sm:gap-7">
              <div>
                <ProductThumb big url={ph.url} className="h-44 w-full sm:h-52" />
                {canPhoto && <>
                  <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className={`${btn} mt-2 w-full`}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}{ph.url ? 'Fotoğrafı değiştir' : 'Fotoğraf ekle'}
                  </button>
                  <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setPhoto(f); }} />
                </>}
                <p className="mt-2 text-xs leading-relaxed text-[#5E7491]">
                  {ph.url ? <>Kaynak: {ph.source || '-'}.{sup && ' Aynı ürünün bütün ölçülerinde görünür.'}</>
                    : canPhoto ? (sup ? 'Eklenen fotoğraf aynı ürünün bütün ölçülerinde görünür.' : 'Bu malzeme bir firma kalemine bağlı değil; fotoğraf yalnız bu kodda görünür.') : 'Fotoğraf yok.'}
                </p>
                {canPhoto && ph.url && <button type="button" disabled={busy} onClick={() => setPhoto(null)} className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-[#5E7491] hover:text-[#173F73]"><ImageOff className="h-3.5 w-3.5" />Yanlış fotoğraf, kaldır</button>}
              </div>
              <div className="min-w-0">
                <div className="sm:grid sm:grid-cols-2 sm:gap-x-8">
                  <Field label="Liste fiyatı">{base.price > 0 ? `${trMoney(base.price)} ${cur(base.currency)}` : 'fiyat yok'}</Field>
                  <Field label="İskonto">{disc > 0 ? `%${trNum(disc)}` : '—'}</Field>
                  <Field label="Net fiyat">{base.price > 0 && disc > 0 ? `${trMoney(net)} ${cur(base.currency)}` : '—'}</Field>
                  {own && <Field label="Stok">{own.stock == null ? '-' : `${trNum(own.stock)} ${low(own.unit)}`}</Field>}
                  <Field label="Bizim kod">{code || 'bağlı değil'}</Field>
                  {sup && <Field label="Firma kodu">{sup.code || 'kodsuz'}</Field>}
                  {sup && <Field label="Firma">{sup.listName}</Field>}
                  {sup?.grp && <Field label="Grup">{sup.grp}</Field>}
                  {sizeOf(sup?.name || name) && <Field label="Ölçü">{sizeOf(sup?.name || name)}</Field>}
                  <Field label={own ? 'Birim / KDV' : 'Birim'}>{own ? `${own.unit} · %${own.vatRate}` : sup?.unit}</Field>
                </div>
                {own && sup && <Field label={fromList ? 'Bizdeki adı' : 'Firma listesindeki adı'}>{fromList ? own.name : sup.name}</Field>}
                {fromList && sup && own && <Field label="Firma listesindeki adı">{sup.name}</Field>}
                {fromList && own && own.price > 0 && <Field label="Bizim malzemedeki fiyatı">{trMoney(own.price)} {cur(own.currency)}</Field>}
                {sup && <Field label="Fiyat listesi">{sup.listName}{sup.listDate ? `, ${sup.listDate}` : ''}</Field>}
                {own?.updatedAt && <Field label="Son güncelleme">{dmy(own.updatedAt)}</Field>}
                {ph.specs && ph.specs.length > 0 && (
                  <div className="mt-4 rounded-2xl border border-[#E2EAF3] bg-[#F6FAFE] px-4 py-3">
                    <div className="mb-1.5 text-xs font-bold text-[#17365D]">Ürün özellikleri</div>
                    <ul className="list-disc space-y-1 pl-4 text-[13px] text-[#17365D] marker:text-[#7DB6E3]">{ph.specs.map(s => <li key={s}>{s}</li>)}</ul>
                  </div>
                )}
                {sizes.length > 1 && <>
                  <div className="mb-2 mt-4 text-xs font-bold text-[#17365D]">Diğer ölçüler <span className="font-semibold text-[#5E7491]">({sup!.discount > 0 ? 'net' : 'liste'} {cur(sup!.currency)})</span></div>
                  <div className="flex flex-wrap gap-2">
                    {sizes.map(s => (
                      <button key={s.id} type="button" onClick={() => s.id !== sup!.id && openSize(s)} title={s.name}
                        className={`rounded-xl border px-3 py-1.5 text-xs ${s.id === sup!.id ? 'border-[#006DBB] bg-[#EAF5FC]' : 'border-[#E2EAF3] hover:border-[#7DB6E3]'}`}>
                        <b className="text-[#173F73]">{sizeOf(s.name)}</b> <span className="tabular-nums text-[#5E7491]">{trMoney(s.price * (1 - s.discount / 100))}</span>
                      </button>
                    ))}
                  </div>
                </>}
              </div>
            </div>
          )}

          {tab === 'sales' && (rows.length === 0 ? <Empty>Bu malzeme henüz hiçbir teklifte yok.</Empty> : (
            <div className="space-y-5">
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                {[['Satılan', `${trNum(qty)} ${unit}`], ['Alan firma', trNum(firms.length)], ['Onaylı teklif', `${okOffers} / ${offers}`]].map(([a, b]) => (
                  <div key={a} className="rounded-2xl bg-[#F1F6FC] px-3 py-3 sm:px-4"><div className="text-xs text-[#5E7491]">{a}</div><div className="text-base font-black tabular-nums text-[#0B2343] sm:text-xl">{b}</div></div>
                ))}
              </div>
              {firms.length > 0 && <div>
                <Title>Alan firmalar</Title>
                <div className="divide-y divide-[#EDF2F8]">
                  {firms.slice(0, more ? undefined : 8).map(f => (
                    <div key={f.name} className="flex items-center gap-4 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="break-words font-bold leading-snug text-[#17365D]">{f.name}</div>
                        <div className="text-xs text-[#5E7491]">Son satış {dmy(f.last)} · {f.offers.size} teklifin {f.ok.size} onaylı</div>
                      </div>
                      <div className="hidden h-2 w-40 rounded-full bg-[#EDF2F8] sm:block"><div className="h-2 rounded-full bg-[#00B49A]" style={{ width: `${Math.max(2, (f.qty / maxQty) * 100)}%` }} /></div>
                      <div className="shrink-0 whitespace-nowrap text-right font-black tabular-nums text-[#17365D] sm:w-20">{trNum(f.qty)} <span className="text-[11px] font-semibold text-[#5E7491]">{unit}</span></div>
                    </div>
                  ))}
                </div>
                {firms.length > 8 && !more && <button type="button" onClick={() => setMore(true)} className="py-1 text-xs font-bold text-[#006DBB]">Diğer {firms.length - 8} firmayı göster</button>}
              </div>}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <Title>{allOffers ? 'Tüm teklifler' : 'Satışlar'}</Title>
                  {rows.length > sold.length && <button type="button" onClick={() => setAllOffers(v => !v)} className="text-xs font-bold text-[#006DBB]">{allOffers ? 'Yalnız satışlar' : `Onaylanmayanları da göster (${rows.length - sold.length})`}</button>}
                </div>
                <div className="divide-y divide-[#EDF2F8]">
                  {shown.length === 0 && <p className="py-4 text-sm text-[#5E7491]">Henüz satılmamış.</p>}
                  {shown.map(({ q, it, cur: c, net: n }, i) => {
                    const st = STATUS_LABEL[viewStatus(q)];
                    return (
                      <button key={`${q.id}-${i}`} type="button" disabled={!onOpenQuote} onClick={() => onOpenQuote?.(q)} className="flex w-full items-center gap-3 py-2.5 text-left text-sm hover:bg-[#F7FAFD] disabled:hover:bg-transparent">
                        <div className="min-w-0 flex-1">
                          <div className="break-words leading-snug"><b className="text-[#006DBB]">{q.quoteNumber}</b> <span className="text-[#17365D]">{q.customerName}</span></div>
                          <div className="text-xs text-[#5E7491]">{dmy(q.createdAt)}{allOffers && <span className={`ml-1.5 rounded px-1.5 py-0.5 text-[11px] font-bold ${st?.cls || ''}`}>{st?.label || q.status}</span>}</div>
                        </div>
                        <div className="shrink-0 whitespace-nowrap text-right tabular-nums">
                          <b className="text-[#17365D]">{trNum(it.quantity || 0)} × {trMoney(n)} {cur(c)}</b>
                          <div className="text-xs text-[#5E7491]">{it.discount ? `iskonto %${trNum(it.discount)}` : 'iskontosuz'}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ))}

          {tab === 'lists' && (links === null ? <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-[#5E7491]" /></div>
            : !links.length ? <Empty>Bu malzeme hiçbir firma fiyat listesindeki kaleme bağlı değil. Fiyat Listeleri sekmesinde ürünü bulup "Kod bağla" ile bağlayabilirsiniz.</Empty> : (
              <div className="divide-y divide-[#EDF2F8]">
                {links.map(l => (
                  <div key={l.id} className="flex items-center gap-3 py-3 text-sm">
                    <ProductThumb url={photo({ sup: l }).url} />
                    <div className="min-w-0 flex-1">
                      <div className="font-extrabold text-[#0B2343]">{l.listName} <span className="text-xs font-semibold text-[#5E7491]">{l.listDate}</span></div>
                      <div className="break-words text-[13px] leading-snug text-[#17365D]">{l.name}</div>
                      <div className="break-words text-xs text-[#5E7491]">Firma kodu: {l.code || 'kodsuz'}</div>
                    </div>
                    <div className="shrink-0 whitespace-nowrap text-right tabular-nums">
                      {l.price > 0 ? <><b className="text-[#17365D]">{trMoney(l.price * (1 - l.discount / 100))} {cur(l.currency)}</b>
                        <div className="text-xs text-[#5E7491]">{l.discount > 0 ? `liste ${trMoney(l.price)} · %${trNum(l.discount)}` : 'liste fiyatı'}</div></> : <span className="text-xs text-[#5E7491]">fiyat yok</span>}
                    </div>
                  </div>
                ))}
              </div>
            ))}

          {tab === 'po' && (!bought.length ? <Empty>Bu malzeme için Satın Alma'da sipariş yok.</Empty> : (
            <div className="divide-y divide-[#EDF2F8]">
              {bought.map(({ p, i }) => {
                const st = stageOf(p);
                return (
                  <button key={`${p.id}-${i.id}`} type="button" disabled={!onOpenPurchase} onClick={() => onOpenPurchase?.(p.id)} className="flex w-full items-center gap-3 py-3 text-left text-sm hover:bg-[#F7FAFD] disabled:hover:bg-transparent">
                    <div className="min-w-0 flex-1">
                      <div className="break-words font-bold leading-snug text-[#17365D]">{p.supplierName}</div>
                      <div className="break-words text-xs text-[#5E7491]">{dmy(p.orderDate)} · {p.customerName || 'Stok için'} · {st === 'iptal' ? 'İptal' : STAGES.find(s => s.key === st)?.label}</div>
                    </div>
                    <div className="shrink-0 whitespace-nowrap text-right tabular-nums">
                      <b className="text-[#17365D]">{trNum(i.qty)} {low(i.unit)}</b>
                      <div className="text-xs text-[#5E7491]">{i.price ? `alış ${trMoney(i.price)} ${cur(p.currency)}` : 'alış fiyatı girilmemiş'}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {own && !fromList && (onEdit || onDelete) && can(me, 'materials', 'edit') && (
          <div className="flex shrink-0 items-center gap-2 border-t border-[#E2EAF3] px-4 py-3 sm:px-6">
            {onEdit && <button type="button" onClick={() => onEdit(own)} className={btn}><Pencil className="h-4 w-4" />Düzenle</button>}
            {onDelete && allowed(me, 'remove') && (asking
              ? <span className="ml-auto inline-flex items-center gap-2 text-sm"><span className="text-[#5E7491]">Silinsin mi?</span>
                <button type="button" onClick={() => onDelete(own.code).catch(() => { setAsking(false); setError('Silinemedi. İnternet bağlantısını kontrol edin.'); })} className="rounded-lg bg-[#173F73] px-3 py-1.5 font-bold text-white">Sil</button>
                <button type="button" onClick={() => setAsking(false)} className="px-2 py-1.5 font-bold text-[#5E7491]">Vazgeç</button></span>
              : <button type="button" onClick={() => setAsking(true)} className="ml-auto inline-flex h-10 items-center gap-1.5 px-2 text-sm font-bold text-[#5E7491] hover:text-[#173F73]"><Trash2 className="h-4 w-4" />Sil</button>)}
          </div>
        )}
      </div>
    </div>
  );
};
