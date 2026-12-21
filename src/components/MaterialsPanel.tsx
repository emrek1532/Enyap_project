import { trNum, trMoney } from '../lib/num';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, FileSpreadsheet, Loader2, Package, PackageSearch, Plus, SlidersHorizontal, Wallet, Warehouse, X } from 'lucide-react';
import { MaterialImport } from './MaterialImport';
import { LastImport, fetchLastImport } from '../lib/materialImport';
import { listCard, ctrl, theadCls, SearchBox, Pager, WideOnly, NarrowOnly, LastEdit } from './ListUI';
import { CURRENCY_LABEL, Currency } from '../lib/money';
import { parseDecimal } from './DecimalInput';
import { Material, MATERIAL_UNITS, MaterialFilters, MaterialSortKey, deleteMaterial, listMaterials, saveMaterial } from '../lib/materials';
import { MobileSortSelect, SortHeader, SortState, nextSort } from './SortHeader';
import { SupplierListsPanel } from './SupplierListsPanel';
import { TopSellers } from './TopSellers';
import { supabase } from '../lib/supabase';
import { fetchSupplierLists } from '../lib/suppliers';
import { allowed, can, useAccess } from '../lib/access';
import { Quote } from '../types';
import { PageHeader, SECTION_SUB } from './Sections';
import { CodeChip, DetailTarget, MaterialDetail, ProductThumb } from './MaterialDetail';
import { SupLink, bestLink, discountFor, fetchLinks, useProductPhotos } from '../lib/productPhotos';
import { soldIndex } from '../lib/materialSales';
import type { PurchaseOrder } from '../lib/purchases';

const PAGE = 25;
const CURRENCIES: Currency[] = ['TRY', 'USD', 'EUR'];
const EMPTY: Material = { code: '', name: '', price: 0, currency: 'TRY', unit: 'Adet', vatRate: 20, stock: null };

const selectCls = `${ctrl} w-full text-xs !border-[#E2EAF3] !text-[#17365D]`;
const dmy = (s: string) => s.split('-').reverse().join('.');
const fmtStock = (v?: number | null) => (v == null ? '-' : v.toLocaleString('tr-TR', { maximumFractionDigits: 2 }));

/** Stok: eksi → koyu lacivert + "Eksi" etiketi, 0/boş → gri + "Yok"; kırmızı kullanılmaz */
const StockCell: React.FC<{ v?: number | null; right?: boolean }> = ({ v, right }) => {
  const n = v ?? 0;
  const tag = n < 0 ? <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-[#E6F1FB] text-[#006DBB] border border-[#C7DFF5]">Eksi</span>
    : n === 0 ? <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-[#F1F6FC] text-[#5E7491] border border-[#E2EAF3]">Yok</span>
      : null;
  return (
    <span className={`inline-flex items-center gap-1.5 tabular-nums ${right ? 'flex-row-reverse' : ''}`}>
      <span className={n < 0 ? 'font-extrabold text-[#173F73]' : n === 0 ? 'text-[#5E7491]' : 'font-semibold text-[#17365D]'}>{fmtStock(v)}</span>
      {tag}
    </span>
  );
};

const OwnMaterials: React.FC<{
  quotes: Quote[]; newRequest?: number; importRequest?: number;
  onChanged?: () => void;
  /** Düğmeler (true: telefonda da Excel görünür) */
  actions?: (all: boolean) => React.ReactNode;
  /** istek karşılandı (sayaç sıfırlanır; sekme değişip geri gelince form yeniden açılmaz) */
  onConsumed?: (k: 'new' | 'import') => void;
  onOpen: (t: DetailTarget) => void;
  /** Dışarıdan (malzeme kartından) düzenleme isteği */
  editRequest?: Material | null;
  onEditDone?: () => void;
}> = ({ quotes, onOpen, editRequest, onEditDone, newRequest, importRequest, onChanged, onConsumed, actions }) => {
  const [page, setPage] = useState(0);
  useEffect(() => { if (newRequest) { setEditing({ m: { ...EMPTY } }); onConsumed?.('new'); } }, [newRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<MaterialFilters>({ currency: '', unit: '', price: '', stock: '' });
  const [sort, setSort] = useState<SortState<MaterialSortKey>>({ key: 'default', dir: 'asc' });
  const setFilter = <K extends keyof MaterialFilters>(k: K, v: MaterialFilters[K]) => setFilters(prev => ({ ...prev, [k]: v }));
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const [items, setItems] = useState<Material[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const changed = () => { setReload(n => n + 1); onChanged?.(); };
  const [editing, setEditing] = useState<{ m: Material; originalCode?: string } | null>(null);
  useEffect(() => { if (editRequest) setEditing({ m: editRequest, originalCode: editRequest.code }); }, [editRequest]);
  const closeForm = () => { setEditing(null); onEditDone?.(); };
  const [showSort, setShowSort] = useState(false);
  const me = useAccess();
  const canSup = can(me, 'suppliers');
  const photo = useProductPhotos();
  const soldOf = useMemo(() => soldIndex(quotes), [quotes]);
  // Sayfadaki malzemelerin firma kalemleri (iskonto, grup, fotoğraf): sayfa başına tek sorgu
  const [links, setLinks] = useState<Record<string, SupLink[]>>({});
  const reqId = useRef(0);
  // Mikro'dan Excel ile toplu güncelleme (düğme başlıkta: "Excel'den Malzeme Aktar")
  const [importing, setImporting] = useState(false);
  useEffect(() => { if (importRequest) { setImporting(true); onConsumed?.('import'); } }, [importRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  const [lastImport, setLastImport] = useState<LastImport | null>(null);
  useEffect(() => { fetchLastImport().then(setLastImport, () => undefined); }, [reload]);

  const load = async (offset: number, append: boolean) => {
    const id = ++reqId.current;
    setLoading(true);
    try {
      const r = await listMaterials(query.trim(), {
        limit: PAGE, offset, field: 'all', filters, sortKey: sort.key, sortDir: sort.dir,
      });
      if (id !== reqId.current) return;
      setItems(prev => (append ? [...prev, ...r.items] : r.items));
      setTotal(r.total);
      setError('');
      if (canSup) fetchLinks(r.items.map(m => m.code)).then(l => { if (id === reqId.current) setLinks(l); }, () => undefined);
    } catch {
      if (id !== reqId.current) return;
      setError('Malzeme listesi yüklenemedi. İnternet bağlantısını kontrol edin.');
      if (!append) { setItems([]); setTotal(0); }
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  };

  useEffect(() => {
    const t = window.setTimeout(() => load(page * PAGE, false), page ? 0 : 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, filters, sort, reload, page]);
  // Arama / filtre değişince ilk sayfaya dön
  useEffect(() => setPage(0), [query, filters, sort]);

  // Satır: fotoğraf, iskonto, net, satılan
  const view = (m: Material) => {
    const link = bestLink(m, links[m.code]);
    const disc = discountFor(m, link);
    return { link, disc, net: m.price * (1 - disc / 100), url: photo({ own: m.code, sup: link }).url, sold: soldOf(m.code, m.name) };
  };

  const anything = activeFilters > 0 || query || sort.key !== 'default';

  return (
    <div className="space-y-3 lg:space-y-4">
    <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
          <SearchBox value={query} onChange={setQuery} placeholder="Malzeme adı veya kod ara…" className="min-w-0 flex-1 [&_input]:h-10 [&_input]:!text-sm [&_input]:!border-[#E2EAF3]" />
          <button type="button" onClick={() => setShowSort(v => !v)} aria-label="Sıralama ve Excel" aria-expanded={showSort} className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border sm:hidden ${showSort || sort.key !== 'default' ? 'border-[#7DB6E3] bg-[#EAF5FC] text-[#006DBB]' : 'border-[#E2EAF3] bg-white text-[#5E7491]'}`}><SlidersHorizontal className="h-4 w-4" /></button>
          <div className={`${showSort ? 'order-last w-full' : 'hidden'} sm:order-none sm:block sm:w-52`}>
          <MobileSortSelect<MaterialSortKey>
            always
            sort={sort}
            onChange={setSort}
            className={`${selectCls} !h-10 !text-sm`}
            options={[
              { key: 'default', dir: 'asc', label: 'Sıra: Önerilen' },
              { key: 'name', dir: 'asc', label: 'Ad (A → Z)' },
              { key: 'name', dir: 'desc', label: 'Ad (Z → A)' },
              { key: 'code', dir: 'asc', label: 'Kod (A → Z)' },
              { key: 'price', dir: 'desc', label: 'Fiyat (yüksek → düşük)' },
              { key: 'price', dir: 'asc', label: 'Fiyat (düşük → yüksek)' },
              { key: 'stock', dir: 'desc', label: 'Stok (çok → az)' },
              { key: 'stock', dir: 'asc', label: 'Stok (az → çok)' },
              { key: 'updated', dir: 'desc', label: 'Son güncellenen' },
            ]}
          />
          </div>
          {actions && <div className="flex shrink-0 gap-2">{actions(showSort)}</div>}
        </div>
        {(loading || anything || lastImport) && <div className="text-xs text-[#5E7491] flex items-center gap-x-2 gap-y-1 flex-wrap">
          {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {anything && (
            <button
              onClick={() => { setFilters({ currency: '', unit: '', price: '', stock: '' }); setQuery(''); setSort({ key: 'default', dir: 'asc' }); }}
              className="text-[#006DBB] font-bold hover:underline"
            >
              Filtreleri temizle
            </button>
          )}
          {lastImport && (
            <span className="sm:ml-auto">
              Son toplu güncelleme: <b className="text-[#17365D]">{new Date(lastImport.at).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</b>
              {lastImport.byName && <> · {lastImport.byName}</>} · {lastImport.updated.toLocaleString('tr-TR')} değişti, {lastImport.inserted.toLocaleString('tr-TR')} yeni
            </span>
          )}
        </div>}
        {error && <div className="text-xs text-[#173F73] bg-[#E6F1FB] border border-[#C7DFF5] rounded-lg px-3 py-2">{error}</div>}
    </div>

    <div className={`${listCard} !rounded-2xl !border-[#E2EAF3] overflow-hidden`}>

      {/* Telefon / dar tablet */}
      <NarrowOnly from="lg"><div className="divide-y divide-[#E2EAF3] lg:hidden">
        {items.map(m => {
          const v = view(m);
          return (
            <button key={m.code} type="button" onClick={() => onOpen({ own: m })} className="flex w-full gap-3 p-3 text-left hover:bg-[#F6FAFE]">
              <ProductThumb url={v.url} className="h-14 w-14" />
              <span className="block min-w-0 flex-1">
                <span className="block break-words text-[13px] font-bold leading-snug text-[#17365D]">{m.name || '-'}</span>
                <span className="mt-1.5 flex items-center justify-between gap-2">
                  <CodeChip code={m.code} />
                  <span className="whitespace-nowrap text-sm font-black tabular-nums text-[#17365D]">{m.price > 0 ? <>{trMoney(v.net)} <span className="text-[11px] font-bold text-[#5E7491]">{CURRENCY_LABEL[m.currency]}</span></> : <span className="text-xs font-semibold text-[#5E7491]">fiyat yok</span>}</span>
                </span>
                <span className="mt-1 flex justify-between gap-2 text-[11px] text-[#5E7491]">
                  <span>{v.sold ? <>Satılan <b className="text-[#008F79]">{trNum(v.sold.qty)}</b></> : 'Satış yok'}</span>
                  {m.price > 0 && <span className="tabular-nums">{v.disc > 0 ? `liste ${trMoney(m.price)} · %${trNum(v.disc)}` : 'liste fiyatı'}</span>}
                </span>
              </span>
            </button>
          );
        })}
        {!loading && items.length === 0 && <EmptyState />}
      </div></NarrowOnly>

      {/* Geniş ekran */}
      <WideOnly from="lg"><div className="hidden overflow-x-auto lg:block">
        <table className="w-full text-sm">
          <thead className={`${theadCls} text-left`}>
            <tr className="[&>th]:whitespace-nowrap [&>th]:text-[12px] [&>th]:font-bold [&>th]:text-[#17365D]">
              <SortHeader className="pl-4" label="Malzeme" active={sort.key === 'name'} dir={sort.dir} onClick={() => setSort(s => nextSort(s, 'name', 'asc'))} />
              <SortHeader label="Bizim kod" active={sort.key === 'code'} dir={sort.dir} onClick={() => setSort(s => nextSort(s, 'code', 'asc'))} />
              <SortHeader label="Liste fiyatı" align="right" active={sort.key === 'price'} dir={sort.dir} onClick={() => setSort(s => nextSort(s, 'price', 'desc'))} />
              <th className="px-3 py-3 text-right">İskonto</th>
              <th className="px-3 py-3 text-right">Net fiyat</th>
              <th className="px-3 py-3 text-right">Satılan</th>
              <th className="px-3 py-3">Son satış</th>
              <th aria-hidden />
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2EAF3]">
            {items.map(m => {
              const v = view(m);
              return (
                <tr key={m.code} onClick={() => onOpen({ own: m })} className="cursor-pointer hover:bg-[#F1F8FE]">
                  <td className="py-2 pl-4 pr-3">
                    <div className="flex items-center gap-3">
                      <ProductThumb url={v.url} />
                      <div className="min-w-0">
                        <button type="button" className="break-words rounded-sm text-left text-[13px] font-bold leading-snug text-[#17365D] hover:text-[#006DBB] focus-visible:outline-2 focus-visible:outline-[#006DBB]">{m.name || '-'}</button>
                        <div className="mt-0.5 text-xs text-[#5E7491]">{v.link?.grp ? `${v.link.grp} · ` : ''}{m.unit}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3"><CodeChip code={m.code} /></td>
                  <td className="whitespace-nowrap px-3 text-right tabular-nums text-[#5E7491]">{m.price > 0 ? <>{trMoney(m.price)}{!v.disc && <span className="ml-1 text-[11px] font-bold">{CURRENCY_LABEL[m.currency]}</span>}</> : '—'}</td>
                  <td className="px-3 text-right tabular-nums text-[#5E7491]">{v.disc > 0 ? `%${trNum(v.disc)}` : '—'}</td>
                  <td className="whitespace-nowrap px-3 text-right font-black tabular-nums text-[#17365D]">{m.price > 0 && v.disc > 0 ? <>{trMoney(v.net)} <span className="text-[11px] font-bold text-[#5E7491]">{CURRENCY_LABEL[m.currency]}</span></> : '—'}</td>
                  <td className="px-3 text-right font-bold tabular-nums text-[#008F79]">{v.sold ? trNum(v.sold.qty) : <span className="font-normal text-[#5E7491]">—</span>}</td>
                  <td className="w-[200px] px-3 py-2 text-xs">{v.sold && <><div className="break-words font-semibold leading-snug text-[#17365D]">{v.sold.firm}</div><div className="text-[#5E7491]">{dmy(v.sold.last)}</div></>}</td>
                  <td className="pr-3"><ChevronRight className="h-4 w-4 text-[#9DB2C9]" /></td>
                </tr>
              );
            })}
            {!loading && items.length === 0 && <tr><td colSpan={8}><EmptyState /></td></tr>}
          </tbody>
        </table>
      </div></WideOnly>

      <Pager page={page} total={total} size={PAGE} onPage={p => { setPage(p); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
        label={<>Toplam {total.toLocaleString('tr-TR')} kayıt</>} />
    </div>

      {importing && <MaterialImport onClose={() => setImporting(false)} onDone={changed} />}
      {editing && (
        <MaterialForm
          initial={editing.m}
          originalCode={editing.originalCode}
          onClose={closeForm}
          onSaved={() => { closeForm(); changed(); }}
        />
      )}
    </div>
  );
};

const EmptyState: React.FC = () => (
  <div className="py-10 flex flex-col items-center gap-2 text-center">
    <span className="w-12 h-12 rounded-2xl bg-[#F1F6FC] text-[#006DBB] flex items-center justify-center"><PackageSearch className="w-6 h-6" /></span>
    <div className="text-sm font-bold text-[#17365D]">Malzeme bulunamadı</div>
    <div className="text-xs text-[#5E7491]">Aramayı kısaltın ya da filtreleri temizleyin.</div>
  </div>
);

/** Form bölüm başlığı: küçük simge + ad */
const Group: React.FC<{ icon: React.ElementType; title: string; note?: string; children: React.ReactNode }> = ({ icon: I, title, note, children }) => (
  <fieldset className="rounded-xl border border-[#E2EAF3] bg-white p-3 sm:p-3.5">
    <legend className="px-1.5 -ml-1.5 flex items-center gap-1.5 text-[12px] font-extrabold uppercase tracking-wider text-[#204D84]">
      <I className="w-4 h-4 text-[#006DBB]" /> {title}{note && <span className="normal-case tracking-normal font-semibold text-[#5E7491]">· {note}</span>}
    </legend>
    {children}
  </fieldset>
);

const MaterialForm: React.FC<{
  initial: Material;
  originalCode?: string;
  onClose: () => void;
  onSaved: () => void;
}> = ({ initial, originalCode, onClose, onSaved }) => {
  const [m, setM] = useState<Material>(initial);
  const [priceText, setPriceText] = useState(initial.price ? String(initial.price).replace('.', ',') : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof Material>(k: K, v: Material[K]) => setM(prev => ({ ...prev, [k]: v }));
  // Son değiştiren (tek satır sorgu; liste sorgusu değişmez)
  const [last, setLast] = useState<{ by: string | null; at: string | null } | null>(null);
  useEffect(() => {
    if (!originalCode) return;
    supabase.from('materials').select('updated_by, updated_at').eq('code', originalCode).maybeSingle()
      .then(({ data }) => data && setLast({ by: data.updated_by, at: data.updated_at }), () => undefined);
  }, [originalCode]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!m.code.trim() || !m.name.trim()) { setError('Kod ve malzeme adı zorunlu.'); return; }
    const price = parseDecimal(priceText);
    setSaving(true);
    try {
      await saveMaterial({ ...m, price }, originalCode);
      onSaved();
    } catch (err: any) {
      setError(err?.code === '23505' ? 'Bu kodla başka bir malzeme var.' : 'Kaydedilemedi. İnternet bağlantısını kontrol edin.');
      setSaving(false);
    }
  };

  const input = 'w-full h-10 px-3 border border-[#E2EAF3] rounded-lg text-sm text-[#17365D] bg-white focus:outline-none focus:ring-2 focus:ring-[#006DBB]/20 focus:border-[#7DB6E3]';
  const label = 'block text-xs font-bold text-[#17365D] mb-1';
  return (
    <div className="fixed inset-0 z-50 bg-[#0B2343]/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={e => e.stopPropagation()}
        className="bg-[#F7FAFD] w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl shadow-2xl max-h-[92vh] overflow-y-auto"
      >
        <div className="sticky top-0 z-10 relative flex items-center gap-3 px-4 sm:px-5 py-3.5 bg-gradient-to-r from-white to-[#EAF5FC] border-b border-[#E2EAF3]">
          <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#006DBB] to-[#173F73] text-white flex items-center justify-center shrink-0 shadow-[0_8px_18px_-10px_rgba(0,109,187,0.9)]"><Package className="w-5 h-5" /></span>
          <div className="min-w-0 flex-1">
            <h3 className="font-black text-lg tracking-tight text-[#173F73] leading-tight">{originalCode ? 'Malzemeyi Düzenle' : 'Yeni Malzeme'}</h3>
            <p className="text-xs text-[#5E7491] truncate">{originalCode ? <span className="tabular-nums">{originalCode}</span> : 'Kod ve ad zorunlu; diğer alanlar sonradan da girilebilir.'}</p>
          </div>
          <button type="button" onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white border border-[#E2EAF3] text-[#204D84] hover:bg-[#F1F6FC] shrink-0" aria-label="Kapat"><X className="w-5 h-5" /></button>
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-gradient-to-r from-[#006DBB] to-[#00B49A]" />
        </div>
        <div className="p-4 sm:p-5 space-y-3.5">
          {last?.by && <LastEdit by={last.by} at={last.at} />}
          <Group icon={Package} title="Malzeme Bilgileri">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className={label}>Malzeme Kodu *</label>
                <input value={m.code} onChange={e => set('code', e.target.value)} className={`${input} tabular-nums`} required />
              </div>
              <div className="sm:col-span-2">
                <label className={label}>Malzeme Adı *</label>
                <input value={m.name} onChange={e => set('name', e.target.value)} className={input} required />
              </div>
            </div>
          </Group>
          <Group icon={Wallet} title="Fiyat Bilgileri">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="col-span-2 sm:col-span-1">
                <label className={label}>Birim Fiyat</label>
                <input inputMode="decimal" value={priceText} onChange={e => setPriceText(e.target.value)} placeholder="0,00" className={`${input} tabular-nums text-right font-bold`} />
              </div>
              <div>
                <label className={label}>Para Birimi</label>
                <select value={m.currency} onChange={e => set('currency', e.target.value as Currency)} className={input}>
                  {CURRENCIES.map(c => <option key={c} value={c}>{CURRENCY_LABEL[c]}</option>)}
                </select>
              </div>
              <div>
                <label className={label}>KDV %</label>
                <input type="number" min="0" max="100" value={m.vatRate} onChange={e => set('vatRate', parseFloat(e.target.value) || 0)} className={input} />
              </div>
            </div>
          </Group>
          <Group icon={Warehouse} title="Stok Bilgileri" note="stok Mikro'dan gelir">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={label}>Birim</label>
                <select value={m.unit} onChange={e => set('unit', e.target.value)} className={input}>
                  {MATERIAL_UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                </select>
              </div>
              <div>
                <label className={label}>Stok Miktarı</label>
                <div className="h-10 px-3 rounded-lg border border-dashed border-[#E2EAF3] bg-[#F1F6FC] flex items-center"><StockCell v={m.stock} /></div>
              </div>
            </div>
          </Group>
          {error && <div className="text-xs text-[#173F73] bg-[#E6F1FB] border border-[#C7DFF5] rounded-lg px-3 py-2">{error}</div>}
        </div>
        <div className="sticky bottom-0 flex gap-2 px-4 sm:px-5 py-3 border-t border-[#E2EAF3] bg-white">
          <button type="button" onClick={onClose} className="flex-1 h-11 rounded-xl bg-white border border-[#E2EAF3] text-[#17365D] text-sm font-bold hover:bg-[#F1F6FC]">Vazgeç</button>
          <button type="submit" disabled={saving} className="flex-1 h-11 rounded-xl bg-[#006DBB] hover:bg-[#173F73] text-white text-sm font-bold disabled:opacity-60 shadow-[0_10px_22px_-12px_rgba(0,109,187,0.9)]">
            {saving ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
        </div>
      </form>
    </div>
  );
};

/** Sekmedeki kalem sayısı (tek `count head` isteği, satır inmez); 10 dakika bellekte, kayıt/aktarımdan sonra yenilenir */
type Counts = { total: number };
let countCache: { at: number; v: Counts } | null = null;
async function fetchCounts(force = false): Promise<Counts> {
  if (!force && countCache && Date.now() - countCache.at < 10 * 60_000) return countCache.v;
  const { count, error } = await supabase.from('materials').select('code', { count: 'exact', head: true });
  if (error) throw error;
  const v = { total: count ?? 0 };
  countCache = { at: Date.now(), v };
  return v;
}

/** Malzemeler: başlık bandı + özet kutuları; altta bizim kataloğumuz ve firma fiyat listeleri ayrı sekmelerde */
export const MaterialsPanel: React.FC<{
  quotes?: Quote[]; onOpenQuote?: (q: Quote) => void; newRequest?: number;
  /** Başlık (uygulamada verilir; deneme sayfasında yoksa geri düğmesi boş) */
  onBack?: () => void; canAdd?: boolean;
  /** Bellekteki satın alma siparişleri (malzeme kartının "Satın alma" sekmesi) */
  purchases?: PurchaseOrder[]; onOpenPurchase?: (id: string) => void;
}> = ({ quotes = [], onOpenQuote, newRequest, onBack, canAdd, purchases, onOpenPurchase }) => {
  const [detail, setDetail] = useState<DetailTarget | null>(null);
  const [editReq, setEditReq] = useState<Material | null>(null);
  const [version, setVersion] = useState(0);
  const me = useAccess();
  const showOwn = can(me, 'materials'), showSup = can(me, 'suppliers');
  const canImport = can(me, 'materials', 'edit') || allowed(me, 'matImport');
  type MTab = 'own' | 'top' | 'suppliers';
  const [tab, setTab] = useState<MTab>(() => {
    if (!showOwn) return 'suppliers';
    try {
      const t = localStorage.getItem('enyap-materials-tab');
      return t === 'top' ? 'top' : t === 'suppliers' && showSup ? 'suppliers' : 'own';
    } catch { return 'own'; }
  });
  const choose = (t: MTab) => { setTab(t); try { localStorage.setItem('enyap-materials-tab', t); } catch { /* */ } };
  // Başlıktaki düğmeler: yeni malzeme / Excel'den aktar (dışarıdan gelen istek de yeni malzeme açar)
  const [newLocal, setNewLocal] = useState(0);
  const [importReq, setImportReq] = useState(0);
  useEffect(() => { if (newRequest && showOwn) { setTab('own'); setNewLocal(n => n + 1); } }, [newRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  const [counts, setCounts] = useState<Counts | null>(countCache?.v ?? null);
  const loadCounts = (force = false) => fetchCounts(force).then(setCounts, () => undefined);
  useEffect(() => { if (showOwn) loadCounts(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [supInfo, setSupInfo] = useState<{ lists: number; items: number } | null>(null);
  useEffect(() => {
    if (showSup) fetchSupplierLists().then(l => setSupInfo({ lists: l.length, items: l.reduce((a, x) => a + x.itemCount, 0) }), () => undefined);
  }, [showSup]);

  const tr = (n?: number | null) => (n == null ? '–' : n.toLocaleString('tr-TR'));


  const tabs: [MTab, string, string][] = [
    ['own', 'Malzemelerimiz', tr(counts?.total)], ['top', 'Çok Satılanlar', ''],
    ...(showSup ? [['suppliers', 'Fiyat Listeleri', tr(supInfo?.items)] as [MTab, string, string]] : []),
  ];
  return (
    <div>
      <PageHeader
        title="Malzemeler"
        subtitle={SECTION_SUB.materials}
        icon={Package}
        onBack={onBack || (() => undefined)}
        hero={{ lg: '/hero-malzeme-sabit.webp', sm: '/hero-malzeme-sabit.webp', materials: true }}
      />
      <div className="space-y-3 lg:space-y-4">
        {showOwn && <div className="flex gap-1 rounded-2xl border border-[#E2EAF3] bg-[#E7F3FC] p-1" role="tablist">
          {tabs.map(([k, label, n]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => choose(k)}
              className={`min-w-0 flex-1 rounded-xl px-1 py-2 text-center text-xs font-extrabold sm:text-sm ${tab === k ? 'bg-white text-[#006DBB] shadow-sm' : 'text-[#5E7491] hover:text-[#17365D]'}`}>
              {label}{n && <span className="ml-1.5 hidden text-xs font-semibold opacity-70 sm:inline">{n}</span>}
            </button>
          ))}
        </div>}
        {tab === 'top' ? <TopSellers quotes={quotes} onOpenQuote={onOpenQuote} /> : null}
        {tab === 'top' ? null : tab === 'own'
          ? <OwnMaterials key={version} quotes={quotes} onOpen={setDetail} editRequest={editReq} onEditDone={() => setEditReq(null)} newRequest={newLocal} importRequest={importReq}
              actions={all => <>
                {canImport && <button type="button" onClick={() => setImportReq(n => n + 1)} title="Excel'den Malzeme Aktar" className={`${all ? 'inline-flex' : 'hidden sm:inline-flex'} h-10 items-center gap-1.5 rounded-xl border border-[#C9DDF1] bg-white px-3 text-sm font-bold text-[#173F73] hover:bg-[#F1F6FC]`}><FileSpreadsheet className="h-4 w-4 text-[#008F79]" />Excel</button>}
                {canAdd && <button type="button" onClick={() => setNewLocal(n => n + 1)} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#006DBB] px-3 text-sm font-bold text-white hover:bg-[#173F73]"><Plus className="h-4 w-4" />Yeni</button>}
              </>}
              onChanged={() => loadCounts(true)}
              onConsumed={k => (k === 'new' ? setNewLocal(0) : setImportReq(0))} />
          : <SupplierListsPanel onOpen={setDetail} />}
      </div>
      {detail && (
        <MaterialDetail target={detail} quotes={quotes} purchases={purchases} onOpenQuote={onOpenQuote} onOpenPurchase={onOpenPurchase}
          onClose={() => setDetail(null)}
          onEdit={m => { setDetail(null); setEditReq(m); }}
          onDelete={async code => { await deleteMaterial(code); setDetail(null); setVersion(v => v + 1); loadCounts(true); }} />
      )}
    </div>
  );
};
