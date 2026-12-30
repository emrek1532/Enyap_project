import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useKept } from '../lib/kept';
import { CheckCircle2, ChevronDown, ChevronRight, FileUp, ImagePlus, Link2, Pencil, Loader2, Plus, Search, X, XCircle } from 'lucide-react';
import { MaterialPicker } from './MaterialPicker';
import { supabase } from '../lib/supabase';
import { CURRENCY_LABEL } from '../lib/money';
import { trMoney, trNum } from '../lib/num';
import { CodeChip, DetailTarget, ProductThumb } from './MaterialDetail';
import { useProductPhotos } from '../lib/productPhotos';
import { can, useAccess } from '../lib/access';
import { WideOnly, NarrowOnly, theadCls } from './ListUI';
import { SupplierItem, SupplierList, fetchSupplierLists, searchSupplierItems, deleteSupplierList, exportListToExcel, importListFromSheet, importListFromText, reimportList, updateSupplierListInfo, logoFromFile, setSupplierDiscount, setSupplierLogo, setSupplierOurCode, learnFromLinked, learnAllFromLinked, clearSupplierMatches, rematchSupplierItems, ruleMatchList, aiMatchUploaded, supplierColor, uploadSupplierPdf, uploadedSupplierFiles, priceDiffText } from '../lib/suppliers';

const PAGE = 50;

/** Liste tarihinden ("Ocak 2026", "2023") kaç ay geçtiğini kabaca hesaplar */
const MONTHS = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'];
const fold = (s: string) => s.toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c');
function ageMonths(listDate: string): number | null {
  const y = /(20\d\d)/.exec(listDate)?.[1];
  if (!y) return null;
  const m = MONTHS.findIndex(x => fold(listDate).includes(x));
  const now = new Date();
  return (now.getFullYear() - Number(y)) * 12 + (now.getMonth() - (m >= 0 ? m : 0));
}

type UpState = { name: string; status: 'wait' | 'run' | 'ok' | 'err' | 'skip'; info?: string };

/**
 * Fiyat listesi PDF'lerini toplu yükleme: PDF cihazda okunur, sadece yazısı sisteme gider
 * (543 MB'lık klasör bile birkaç MB yazı eder). Kalemlere ayrıştırma sonra yapılır.
 */
const SupplierUploader: React.FC<{ onImported?: () => void }> = ({ onImported }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<UpState[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploaded, setUploaded] = useState<number | null>(null);

  useEffect(() => { uploadedSupplierFiles().then(m => setUploaded(Object.keys(m).length), () => setUploaded(null)); }, []);

  // Sunucudaki yükleme işinin durumunu ekran açıkken takip et (5 sn'de bir, küçük sorgu)
  const watchJob = (name: string) => {
    const t = window.setInterval(async () => {
      const { data } = await supabase.from('pricelist_jobs').select('status,info').eq('file_name', name).maybeSingle();
      if (!data) return;
      const status = data.status === 'bitti' ? 'ok' : data.status === 'hata' ? 'err' : 'run';
      setRows(r => r.map(x => (x.name === name ? { ...x, status, info: data.info || x.info } : x)));
      if (status !== 'run') { window.clearInterval(t); if (status === 'ok') { onImported?.(); autoAi(name); } }
    }, 5000);
  };

  // Liste kaydedilince kural eşleşmesinin bağlayamadığı kalemler yapay zekâyla eşleştirilir (ekran açıkken)
  const autoAi = (name: string) => {
    // Mesajlar hep "yapay zekâ" ile başlar: öncekinin yerine yazılır
    const show = (info: string) => setRows(r => r.map(x => (x.name === name ? { ...x, info: `${(x.info || '').split(' · yapay zekâ')[0]} · ${info}` } : x)));
    aiMatchUploaded(name, show)
      .then(res => { if (res) show(`yapay zekâ ${res.linked.toLocaleString('tr-TR')} kalemi daha bağladı`); onImported?.(); })
      .catch(e => show(e?.message === 'quota' ? 'yapay zekâ kotası doldu; eşleştirmeyi yarın listeden "Yapay zekâ ile eşleştir" ile sürdürün' : 'yapay zekâ eşleştirmesi yapılamadı'));
  };

  const run = async (files: File[]) => {
    // Toplu yüklemede daha önce yüklenmiş dosyalar atlanır (yarıda kalan yükleme kaldığı yerden sürer);
    // tek dosya seçilince her zaman yeniden okunur ve aynı listenin üzerine yazılır
    const done = files.length > 1 ? await uploadedSupplierFiles().catch(() => ({} as Record<string, number>)) : {} as Record<string, number>;
    const already = files.filter(f => /\.pdf$/i.test(f.name) && done[f.name]);
    const isSheet = (f: File) => /\.(xlsx|csv)$/i.test(f.name);
    const pdfs = files.filter(f => (/\.pdf$/i.test(f.name) && !done[f.name]) || isSheet(f));
    const others = files.filter(f => !/\.pdf$/i.test(f.name) && !isSheet(f));
    const list: UpState[] = [
      ...pdfs.map(f => ({ name: f.name, status: 'wait' as const })),
      ...others.map(f => ({ name: f.name, status: 'skip' as const, info: 'desteklenmeyen dosya (PDF, Excel .xlsx ya da CSV yükleyin)' })),
      ...already.map(f => ({ name: f.name, status: 'ok' as const, info: 'zaten yüklü, atlandı' })),
    ];
    setRows(list);
    setBusy(true);
    // Yükleme sürerken ekran kararmasın (kararırsa telefon sayfayı durdurabilir)
    let lock: any = null;
    try { lock = await (navigator as any).wakeLock?.request('screen'); } catch { /* desteklenmiyor */ }
    for (let i = 0; i < pdfs.length; i++) {
      const f = pdfs[i];
      setRows(r => r.map(x => (x.name === f.name ? { ...x, status: 'run', info: 'okunuyor…' } : x)));
      try {
        // Excel / CSV: doğrudan listeye
        if (isSheet(f)) {
          const imp = await importListFromSheet(f, info => setRows(r => r.map(x => (x.name === f.name ? { ...x, info } : x))));
          setRows(r => r.map(x => (x.name === f.name ? {
            ...x, status: 'ok',
            info: `${imp.name}: ${imp.items.toLocaleString('tr-TR')} kalem · ${imp.matched.toLocaleString('tr-TR')} bizim koda bağlandı${imp.replaced ? ' · eski liste yerine geçti (eşleştirmeler, iskonto ve logo taşındı)' : ''}${imp.priceDiff ? ` · ${priceDiffText(imp.priceDiff)}` : ''}${imp.ambiguous ? ` · ⚠ ${imp.ambiguous} kalemde aynı ad farklı fiyat: renk/çeşit sütunu okunamamış olabilir, kontrol edin` : ''}`,
          } : x)));
          onImported?.();
          autoAi(f.name);
          continue;
        }
        const res = await uploadSupplierPdf(f, info =>
          setRows(r => r.map(x => (x.name === f.name ? { ...x, info } : x))));
        if (res.chars <= 200) {
          setRows(r => r.map(x => (x.name === f.name ? { ...x, status: 'err', info: `${res.pages} sayfa ama yazı okunamadı` } : x)));
          continue;
        }
        // Yazı kaydedildi: kalemlere ayırma ve eşleştirme sunucuda sürer (uygulamadan çıkılsa da); olmazsa burada yapılır
        if (await startServerImport(f.name)) {
          setRows(r => r.map(x => (x.name === f.name ? { ...x, status: 'run', info: 'sunucuda işleniyor — uygulamadan çıkabilirsiniz, bitince bildirim gelir' } : x)));
          watchJob(f.name);
          continue;
        }
        const imp = await importListFromText(f.name, res.text, info =>
          setRows(r => r.map(x => (x.name === f.name ? { ...x, info } : x))));
        setRows(r => r.map(x => (x.name === f.name ? {
          ...x, status: 'ok',
          info: `${imp.name}: ${imp.items.toLocaleString('tr-TR')} kalem · ${imp.matched.toLocaleString('tr-TR')} bizim koda bağlandı${imp.failedPages ? ` · ${imp.failedPages} sayfa okunamadı` : ''}${imp.skipped ? ` · ${imp.skipped} satırın adı okunamadı, atlandı` : ''}${imp.replaced ? ' · eski liste yerine geçti (eşleştirmeler, iskonto ve logo taşındı)' : ''}${imp.priceDiff ? ` · ${priceDiffText(imp.priceDiff)}` : ''}${imp.ambiguous ? ` · ⚠ ${imp.ambiguous} kalemde aynı ad farklı fiyat: renk/çeşit okunamamış olabilir, kontrol edin` : ''}${res.ocr ? ' (resimden okundu)' : ''}`,
        } : x)));
        onImported?.();
        autoAi(f.name);
      } catch (e) {
        setRows(r => r.map(x => (x.name === f.name ? { ...x, status: 'err', info: `okunamadı${e instanceof Error ? ': ' + e.message : ''}` } : x)));
      }
    }
    setBusy(false);
    try { await lock?.release(); } catch { /* yok */ }
    uploadedSupplierFiles().then(m => setUploaded(Object.keys(m).length), () => undefined);
  };

  const done = rows.filter(r => r.status === 'ok').length;
  const total = rows.filter(r => r.status !== 'skip').length;

  return (
    <div className="bg-white rounded-xl border border-dashed border-brand-300 p-3 space-y-2">
      <div className="flex items-center gap-3">
        <FileUp className="w-6 h-6 text-brand-600 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="font-bold text-sm text-slate-900">Fiyat listesi yükle (PDF, Excel)</div>
          <div className="text-xs text-slate-500">
            PDF ya da Excel (.xlsx, CSV) seçin; birden fazla dosya seçebilirsiniz. Excel'de başlık satırında "Ürün adı" ve "Fiyat" sütunları olmalı (isteğe bağlı: Kod, Grup, Ölçü, Para birimi). Firma adı ve tarih dosya adından alınır, ör. "FAF Nisan 2026.xlsx". Liste bizim kodlarla kendiliğinden eşleştirilir.
            {' '}<a href="/fiyat-listesi-sablonu.xlsx" download="Fiyat listesi şablonu.xlsx" className="font-semibold text-[#008F79] hover:underline">Excel şablonunu indir</a> (en sorunsuz yol).
            {uploaded !== null && uploaded > 0 && <> · Şu ana kadar <b>{uploaded}</b> dosya yüklendi.</>}
          </div>
          {busy && (
            <div className="mt-1 text-xs font-semibold text-[#173F73] bg-[#F1F6FC] border border-[#C7DFF5] rounded px-2 py-1">
              Yükleme bitene kadar bu sayfayı açık tutun. Kapanırsa aynı dosyaları tekrar seçin; yüklenmiş olanlar atlanır.
            </div>
          )}
        </div>
        <button
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          className="shrink-0 px-3 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold disabled:opacity-60"
        >
          {busy ? `Yükleniyor ${done}/${total}` : 'Dosya Seç'}
        </button>
        <input ref={inputRef} type="file" accept="application/pdf,.pdf,.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" multiple hidden
          onChange={e => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) run(fs); }} />
      </div>
      {rows.length > 0 && (
        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 border-t border-slate-100">
          {rows.map(r => (
            <div key={r.name} className="py-1.5 flex items-center gap-2 text-xs">
              {r.status === 'run' ? <Loader2 className="w-3.5 h-3.5 animate-spin text-brand-600 shrink-0" />
                : r.status === 'ok' ? <CheckCircle2 className="w-3.5 h-3.5 text-[#008F79] shrink-0" />
                : r.status === 'err' || r.status === 'skip' ? <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                : <span className="w-3.5 h-3.5 rounded-full border border-slate-300 shrink-0" />}
              <span className="min-w-0 flex-1 truncate text-slate-700">{r.name}</span>
              <span className="shrink-0 text-slate-500">{r.info}</span>
            </div>
          ))}
        </div>
      )}
      {!busy && total > 0 && done === total && (
        <div className="text-xs font-semibold text-[#008F79] bg-[#E6F7F4] rounded-md px-2 py-1.5">
          {done} liste eklendi. Firmaların adını, tarihini ve iskontosunu listeye girip kontrol edebilirsiniz.
        </div>
      )}
    </div>
  );
};

/** Firma logosu (çoğu yatay olduğu için geniş kutuda); yoksa (ya da yüklenemezse) renkli baş harf */
const SupplierLogo: React.FC<{ list: SupplierList; size?: 'md' | 'lg' }> = ({ list, size = 'lg' }) => {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [list.logo]);
  const box = size === 'lg' ? 'w-12 h-12 rounded-2xl text-lg' : 'w-9 h-9 rounded-xl text-sm';
  // public/logos dosyaları kutuyla aynı oranda (8:3, 384x144), beyaz zeminde ve kendi payıyla ortalı: kutuya boşluksuz konur.
  // Elle yüklenen logonun oranı belli değil, boşlukla sığdırılır.
  const ready = !!list.logo?.startsWith('/logos/');
  if (list.logo && !broken) {
    return (
      <span className={`${size === 'lg' ? 'h-12 w-32 rounded-2xl' : 'h-9 w-24 rounded-xl'} ${ready ? '' : size === 'lg' ? 'px-2.5 py-1.5' : 'px-2 py-1'} max-w-full bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0`}>
        <img src={ready ? `${list.logo}?v=2` : list.logo} alt={list.name} loading="lazy" onError={() => setBroken(true)} className={ready ? 'w-full h-full object-cover' : 'max-w-full max-h-full object-contain'} />
      </span>
    );
  }
  return (
    <span className={`${box} flex items-center justify-center text-white font-black shrink-0`} style={{ background: supplierColor(list.name) }}>
      {list.name.slice(0, 1).toLocaleUpperCase('tr')}
    </span>
  );
};

/** Malzemeler → Firma Fiyat Listeleri: her firma ayrı klasör; kalemleri bizim katalogla karışmaz */
export const SupplierListsPanel: React.FC<{ onOpen: (t: DetailTarget) => void }> = ({ onOpen }) => {
  const canEdit = can(useAccess(), 'suppliers', 'edit');
  const photo = useProductPhotos();
  // "Liste işlemleri": iskonto, liste bilgisi, logo, Excel, eşleştirme, silme (kapalı gelir)
  const [tools, setTools] = useState(false);
  const [lists, setLists] = useKept<SupplierList[]>('supplier-lists');
  const [active, setActive] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<SupplierItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [discountDraft, setDiscountDraft] = useState('');
  // Bizim koda bağlama: açık olan kalem ve arama metni
  const [linking, setLinking] = useState<number | null>(null);
  const [linkText, setLinkText] = useState('');
  const [onlyUnlinked, setOnlyUnlinked] = useState(false);
  const [notice, setNotice] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);
  const linkItem = async (it: SupplierItem, code: string | null) => {
    try {
      await setSupplierOurCode(it.id, code);
      setItems(prev => prev.map(x => (x.id === it.id ? { ...x, ourCode: code, ourName: undefined } : x)));
      setLinking(null); setLinkText('');
      if (code) {
        // aynı adlı diğer ölçüler de bu kodun ailesine bağlanır
        const n = await learnFromLinked(it.id).catch(() => 0);
        if (n > 0) { setNotice(`Aynı ürünün ${n} farklı ölçüsü de ${code.replace(/\d.*$/, '')}… kodlarına bağlandı`); load(0, false); }
      }
    } catch (e) {
      setError((e as { message?: string })?.message || 'Kaydedilemedi');
    }
  };
  // Elle bağlanan kalemden aynı adlı diğer ölçüleri bağlar ("eşleşmedi" kilitlileri de)
  const [learning, setLearning] = useState<number | null>(null);
  const learnAll = async (it: SupplierItem) => {
    setLearning(it.id);
    try {
      const n = await learnAllFromLinked(it.id);
      setNotice(n > 0 ? `Aynı ürünün ${n} farklı ölçüsü ${(it.ourCode || '').replace(/\d.*$/, '')}… kodlarına bağlandı` : 'Bağlanacak başka ölçü bulunamadı (katalogda aynı ailede karşılığı yok ya da elle bağlı)');
      if (n > 0) load(0, false);
    } catch (e) {
      setError((e as { message?: string })?.message || 'Uygulanamadı');
    } finally {
      setLearning(null);
    }
  };
  const reqId = useRef(0);
  // Toplu eşleşme işlemleri (grup ya da tüm liste)
  const [bulk, setBulk] = useState<{ key: string; ask?: 'clear' | 'rematch' | 'rule'; info?: string } | null>(null);
  const runBulk = async (kind: 'clear' | 'rematch' | 'rule', grp: string | null) => {
    if (!active) return;
    const key = grp ?? '*';
    setBulk({ key, info: kind === 'clear' ? 'bağlar kaldırılıyor…' : 'eşleştiriliyor…' });
    try {
      if (kind === 'clear') await clearSupplierMatches(active, grp);
      else if (kind === 'rule') {
        const r = await ruleMatchList(active, info => setBulk({ key, info }));
        setNotice(r.linked > 0 ? `Kuralla ${r.linked} kalem bağlandı (fiyat, ad ve ölçü tuttu)` : 'Kuralla bağlanacak yeni kalem bulunamadı (katalogda karşılığı yok ya da birden çok aday var)');
      }
      else await rematchSupplierItems(active, grp, info => setBulk({ key, info }));
      setBulk(null);
      load(0, false);
    } catch (e) {
      setBulk(null);
      const msg = (e as { message?: string })?.message;
      setError(msg === 'quota' ? 'Yapay zekâ kotası doldu, biraz sonra tekrar deneyin (kaldığı yerden sürer).' : msg || 'İşlem yapılamadı');
    }
  };
  const bulkActions = (grp: string | null, tone: string) => {
    const key = grp ?? '*';
    const b = bulk?.key === key ? bulk : null;
    const btn = 'px-2 py-0.5 rounded-md border text-[11px] font-bold normal-case tracking-normal bg-white/70 hover:bg-white';
    if (b?.info) return <span className="ml-auto text-[11px] font-semibold normal-case tracking-normal inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />{b.info}</span>;
    if (b?.ask) return (
      <span className="ml-auto inline-flex items-center gap-1 normal-case tracking-normal">
        <span className="text-[11px] font-semibold">{b.ask === 'clear' ? 'Bağlar kaldırılsın mı?' : b.ask === 'rule' ? 'Bağsız kalemler fiyat, ad ve ölçüye bakılarak bağlansın mı? (bağlı olanlara dokunmaz)' : 'Bağlar silinip yeniden eşleştirilsin mi?'}</span>
        <button type="button" onClick={() => runBulk(b.ask!, grp)} className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[11px] font-bold">Evet</button>
        <button type="button" onClick={() => setBulk(null)} className="px-1.5 text-[11px] font-semibold">Vazgeç</button>
      </span>
    );
    return (
      <span className="ml-auto inline-flex items-center gap-1">
        <button type="button" disabled={!!bulk} onClick={() => setBulk({ key, ask: 'clear' })} className={btn} style={{ borderColor: tone }}>Bağları kaldır</button>
        <button type="button" disabled={!!bulk} onClick={() => setBulk({ key, ask: 'rematch' })} className={btn} style={{ borderColor: tone }}>Yeniden eşleştir</button>
        {grp === null && <button type="button" disabled={!!bulk} onClick={() => setBulk({ key, ask: 'rule' })} className={btn} style={{ borderColor: tone }}>Kuralla eşleştir</button>}
      </span>
    );
  };

  const reloadLists = () => fetchSupplierLists().then(setLists).catch(() => { setLists(l => l || []); setError('Fiyat listeleri yüklenemedi.'); });
  useEffect(() => { reloadLists(); resumeStuckJobs().catch(() => undefined); }, []);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  const reread = async () => {
    if (!current?.sourceFile) return;
    setReading('başlıyor…');
    try {
      const r = await reimportList(current.sourceFile, setReading);
      setReading(null);
      if (r.failedPages || r.skipped) setError(`${r.items} kalem okundu${r.failedPages ? `; ${r.failedPages} sayfa okunamadı` : ''}${r.skipped ? `; adı okunamayan ${r.skipped} satır atlandı` : ''}. PDF'i tekrar yükleyerek yeniden deneyebilirsiniz.`);
      await reloadLists();
      setActive(r.listId);
      load(0, false);
    } catch (e) {
      setReading(null);
      setError(`Yeniden okunamadı: ${(e as { message?: string })?.message || ''}`);
    }
  };
  const [editInfo, setEditInfo] = useState<{ name: string; listDate: string; currency: SupplierList['currency'] } | null>(null);
  const saveInfo = async () => {
    if (!current || !editInfo || !editInfo.name.trim()) return;
    try {
      await updateSupplierListInfo(current.id, { ...editInfo, name: editInfo.name.trim() });
      setEditInfo(null);
      reloadLists();
      if (active) load(0, false);
    } catch { setError('Liste bilgisi kaydedilemedi.'); }
  };
  const removeList = async () => {
    if (!current) return;
    try {
      await deleteSupplierList(current.id);
      setActive(null); setConfirmDelete(false);
      reloadLists();
    } catch { setError('Liste silinemedi.'); }
  };

  const current = useMemo(() => lists?.find(l => l.id === active) || null, [lists, active]);
  useEffect(() => { setDiscountDraft(current ? String(current.discount || '') : ''); }, [current]);

  const load = async (offset: number, append: boolean) => {
    const id = ++reqId.current;
    setLoading(true);
    try {
      const r = await searchSupplierItems(query.trim(), { list: active, limit: PAGE, offset });
      if (id !== reqId.current) return;
      setItems(prev => (append ? [...prev, ...r.items] : r.items));
      setTotal(r.total);
      setError('');
    } catch {
      if (id === reqId.current) setError('Liste yüklenemedi. İnternet bağlantısını kontrol edin.');
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!lists?.length) return;
    if (!active && !query.trim()) { setItems([]); setTotal(0); return; }
    const t = window.setTimeout(() => load(0, false), 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, active, lists]);

  const saveDiscount = async () => {
    if (!current) return;
    // "%10", "10 %" gibi yazımlar da kabul edilir; okunamayan değer iskontoyu sıfırlamaz
    const n = discountDraft.trim() === '' ? 0 : Number(discountDraft.replace(/[^\d,.]/g, '').replace(',', '.'));
    if (!Number.isFinite(n)) { setDiscountDraft(String(current.discount)); return; }
    const v = Math.min(100, Math.max(0, n));
    if (v === current.discount) return;
    try {
      await setSupplierDiscount(current.id, v);
      setLists(prev => prev?.map(l => (l.id === current.id ? { ...l, discount: v } : l)) || prev);
      setItems(prev => prev.map(it => (it.listId === current.id ? { ...it, discount: v } : it)));
    } catch {
      setError('İskonto kaydedilemedi.');
    }
  };

  if (lists === null) {
    return <div className="py-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-slate-500" /></div>;
  }

  const net = (it: SupplierItem) => it.price * (1 - (it.discount || 0) / 100);
  const ageBadge = (listDate: string) => {
    const age = ageMonths(listDate);
    if (age === null) return null;
    return age >= 6
      ? <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-[#F1F6FC] text-[#173F73] border border-[#C7DFF5] whitespace-nowrap">{age} ay önce</span>
      : <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-[#E6F7F4] text-[#008F79] border border-[#BFE9DF] whitespace-nowrap">Güncel</span>;
  };
  const visible = items.filter(it => !onlyUnlinked || !it.ourCode);
  const open = (it: SupplierItem) => onOpen({ sup: { ...it, listDate: lists.find(l => l.id === it.listId)?.listDate } });
  const newGroup = (it: SupplierItem, i: number) => !!it.grp && (i === 0 || visible[i - 1].grp !== it.grp || visible[i - 1].listId !== it.listId);
  const groupHead = (it: SupplierItem) => (
    <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold text-[#204D84]">
      <span className="min-w-0 break-words">{it.grp}</span>
      {active && tools && bulkActions(it.grp!, '#C9DDF1')}
    </div>
  );
  const firmLine = (it: SupplierItem) => `${active ? '' : `${it.listName} · `}${it.code ? `Firma kodu: ${it.code}` : 'kodsuz'}`;
  // Bizim kod: dokununca bağlama satırı açılır (kartı açmaz)
  const codeCell = (it: SupplierItem) => !canEdit
    ? (it.ourCode ? <CodeChip code={it.ourCode} /> : <span className="text-xs text-[#5E7491]">bağlı değil</span>)
    : (
      <button type="button" title={it.ourCode ? 'Bağı değiştir' : 'Bizim malzemeye bağla'}
        onClick={e => { e.stopPropagation(); setLinking(l => (l === it.id ? null : it.id)); setLinkText(''); }}>
        {it.ourCode ? <CodeChip code={it.ourCode} />
          : <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-dashed border-[#7DB6E3] px-2 py-1 text-xs font-bold text-[#006DBB]"><Link2 className="h-3 w-3" />Kod bağla</span>}
      </button>
    );
  const linkEditor = (it: SupplierItem) => (
    <div className="space-y-2">
      {it.ourCode && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5E7491]">
          <span className="min-w-0 break-words">Bağlı: <b className="text-[#17365D]">{it.ourCode}</b>{it.ourName ? ` · ${it.ourName}` : ''}</span>
          <button type="button" onClick={() => learnAll(it)} disabled={learning === it.id} className="inline-flex items-center gap-1 font-bold text-[#006DBB] disabled:opacity-60">
            {learning === it.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />}Diğer ölçülere uygula
          </button>
          <button type="button" onClick={() => linkItem(it, null)} className="inline-flex items-center gap-1 font-bold text-[#5E7491] hover:text-rose-600"><X className="h-3 w-3" />Bağı kaldır</button>
        </div>
      )}
      <div className="flex items-center gap-2">
        <MaterialPicker field="all" ownOnly autoFocus value={linkText} onChange={setLinkText} onPick={m => linkItem(it, m.code)}
          placeholder="Bizim malzemelerde ara (kod veya ad)…" className="flex-1 min-w-0"
          inputClassName="w-full px-3 py-2 border border-brand-300 rounded-xl text-sm bg-white" />
        <button type="button" onClick={() => setLinking(null)} className="px-2 py-2 text-xs font-semibold text-[#5E7491]">Vazgeç</button>
      </div>
    </div>
  );
  const showUploader = uploadOpen || !lists.length;

  return (
    <div className="space-y-3">
      {/* Arama ve yükleme tek satırda (liste/kalem sayısı üstteki sekmede yazıyor) */}
      <div className="flex items-center gap-2">
        {lists.length > 0 ? (
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={current ? `${current.name} listesinde ara…` : 'Listelerde ara (kod, ürün)…'}
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#E2EAF3] text-sm bg-white"
            />
          </div>
        ) : <div className="flex-1" />}
        <button
          type="button"
          onClick={() => setUploadOpen(o => !o)}
          className="shrink-0 inline-flex h-10 items-center gap-1.5 px-3 rounded-xl border border-[#C9DDF1] bg-white text-[#173F73] text-sm font-bold hover:bg-[#F1F6FC]"
        >
          {uploadOpen ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />} Liste Yükle
        </button>
      </div>
      {/* Yükleyici kapatılsa da yükleme sürer (bileşen yerinde kalır, sadece gizlenir) */}
      <div className={showUploader ? '' : 'hidden'}><SupplierUploader onImported={reloadLists} /></div>

      {!lists.length ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center text-sm text-slate-500">
          Henüz firma fiyat listesi eklenmedi. Listeler eklendiğinde burada her firma ayrı bir klasör olarak görünecek.
        </div>
      ) : (
        <>
          {/* Firma şeridi */}
          <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 [scrollbar-width:none]">
            {[{ id: null as string | null, name: 'Tümü', count: lists.reduce((a, l) => a + l.itemCount, 0) },
              ...lists.map(l => ({ id: l.id as string | null, name: l.name, count: l.itemCount }))].map(c => {
              const on = active === c.id;
              return (
                <button
                  key={c.id ?? 'all'}
                  onClick={() => { setActive(c.id); setOnlyUnlinked(false); setConfirmDelete(false); setEditInfo(null); setLinking(null); }}
                  className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-bold ${on ? 'border-[#006DBB] bg-[#006DBB] text-white' : 'border-[#E2EAF3] bg-white text-[#173F73] hover:border-[#7DB6E3]'}`}
                >
                  {c.name}
                </button>
              );
            })}
          </div>

          {/* Seçili firmanın bilgi kartı veya firma kartları */}
          {current ? (<>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-[#E2EAF3] bg-white px-4 py-3 text-sm">
              <b className="text-base text-[#0B2343]">{current.name}</b>
              <span className="text-[#5E7491]">{current.listDate || 'tarih yok'} · {CURRENCY_LABEL[current.currency]}</span>
              <span className="rounded-lg bg-[#EAF5FC] px-2.5 py-1 font-bold text-[#173F73]">İskonto {current.discount ? `%${trNum(current.discount)}` : 'yok'}</span>
              {ageBadge(current.listDate)}
              <button type="button" onClick={() => setTools(v => !v)} aria-expanded={tools} className="ml-auto inline-flex items-center gap-1 font-bold text-[#006DBB] hover:text-[#173F73]">
                Liste işlemleri <ChevronDown className={`h-4 w-4 transition-transform ${tools ? 'rotate-180' : ''}`} />
              </button>
            </div>
            {tools && <div className="bg-white rounded-2xl border border-[#E2EAF3] p-3.5 flex items-center gap-3.5">
              <label className="relative cursor-pointer shrink-0" title="Logoyu değiştir">
                <SupplierLogo list={current} />
                <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-white border border-slate-300 flex items-center justify-center text-slate-500">
                  <ImagePlus className="w-3 h-3" />
                </span>
                <input type="file" accept="image/*" hidden onChange={async e => {
                  const f = e.target.files?.[0]; e.target.value = '';
                  if (!f) return;
                  try {
                    const logo = await logoFromFile(f);
                    await setSupplierLogo(current.id, logo);
                    setLists(prev => prev?.map(l => (l.id === current.id ? { ...l, logo } : l)) || prev);
                  } catch { setError('Logo kaydedilemedi.'); }
                }} />
              </label>
              <div className="min-w-0 flex-1">
                {editInfo ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input value={editInfo.name} onChange={e => setEditInfo({ ...editInfo, name: e.target.value })} placeholder="Firma adı"
                      className="w-32 px-2 py-1 border border-slate-300 rounded-lg text-sm font-bold" />
                    <input value={editInfo.listDate} onChange={e => setEditInfo({ ...editInfo, listDate: e.target.value })} placeholder="Ocak 2026"
                      className="w-24 px-2 py-1 border border-slate-300 rounded-lg text-sm" />
                    <select value={editInfo.currency} onChange={e => setEditInfo({ ...editInfo, currency: e.target.value as SupplierList['currency'] })}
                      className="px-1.5 py-1 border border-slate-300 rounded-lg text-sm">
                      <option value="TRY">TL</option><option value="EUR">EUR</option><option value="USD">USD</option>
                    </select>
                    <button type="button" onClick={saveInfo} className="px-2 py-1 rounded-lg bg-brand-600 text-white text-xs font-bold">Kaydet</button>
                    <button type="button" onClick={() => setEditInfo(null)} className="px-2 py-1 text-xs font-semibold text-slate-500">Vazgeç</button>
                  </div>
                ) : (
                  <>
                    <div className="font-black text-slate-900 leading-tight">
                      {current.name} Fiyat Listesi
                      <button type="button" onClick={() => setEditInfo({ name: current.name, listDate: current.listDate, currency: current.currency })}
                        className="ml-1.5 align-middle text-slate-500 hover:text-brand-700" title="Firma adı, tarih, para birimi">
                        <Pencil className="w-3.5 h-3.5 inline" />
                      </button>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {current.listDate || 'tarih yok'} · {CURRENCY_LABEL[current.currency]} · liste fiyatı
                    </div>
                  </>
                )}
                <label className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
                  İskonto %
                  <input
                    value={discountDraft}
                    onChange={e => setDiscountDraft(e.target.value)}
                    onBlur={saveDiscount}
                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                    inputMode="decimal"
                    placeholder="0"
                    className="w-14 px-2 py-1 border border-slate-300 rounded-lg text-sm text-right font-black text-slate-900"
                  />
                </label>
              </div>
              <div className="shrink-0 self-stretch flex flex-col items-end justify-center gap-2">
                {confirmDelete ? (
                  <span className="flex items-center gap-1.5 text-xs">
                    <button type="button" onClick={removeList} className="px-2 py-1 rounded-lg bg-rose-600 text-white font-bold">Sil</button>
                    <button type="button" onClick={() => setConfirmDelete(false)} className="px-2 py-1 rounded-lg border border-slate-200 text-slate-600 font-semibold">Vazgeç</button>
                  </span>
                ) : (
                  <span className="flex flex-col items-end gap-1">
                    <button type="button" onClick={() => exportListToExcel(current).catch(() => setError('Excel oluşturulamadı.'))}
                      className="text-xs font-semibold text-[#008F79] hover:underline">Excel olarak indir</button>
                    {current.sourceFile && (
                      <button type="button" onClick={reread} disabled={!!reading} className="text-xs font-semibold text-brand-700 hover:underline disabled:opacity-60">
                        {reading ? <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />{reading}</span> : 'Yeniden oku'}
                      </button>
                    )}
                    <button type="button" onClick={() => runBulk('rule', null)} disabled={!!bulk} className="text-xs font-semibold text-[#006DBB] hover:underline disabled:opacity-60">
                      {bulk?.key === '*' && bulk.info ? <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />{bulk.info}</span> : 'Kuralla eşleştir (tümü)'}
                    </button>
                    <button type="button" onClick={() => setConfirmDelete(true)} className="text-xs font-semibold text-slate-500 hover:text-rose-600">Listeyi sil</button>
                  </span>
                )}
              </div>
            </div>}
          </>) : !query.trim() && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {lists.map(l => (
                <button key={l.id} onClick={() => setActive(l.id)}
                  className="text-left bg-white rounded-2xl border border-slate-200 hover:border-brand-300 hover:shadow-sm p-3.5 flex flex-col gap-1.5 transition">
                  <SupplierLogo list={l} />
                  <span className="font-black text-slate-900 text-base leading-tight break-words mt-0.5">{l.name}</span>
                  <span className="text-xs text-slate-500">{l.itemCount.toLocaleString('tr-TR')} kalem · {CURRENCY_LABEL[l.currency]}</span>
                  <span className="text-xs text-slate-500">{l.listDate || 'tarih yok'}{l.discount ? ` · %${l.discount}` : ''}</span>
                  <span className="mt-0.5">{ageBadge(l.listDate)}</span>
                </button>
              ))}
            </div>
          )}

          {current?.priceDiff && (
            <div className="bg-white rounded-2xl border border-slate-200 p-3.5 text-xs space-y-1.5">
              <div className={`font-bold ${current.priceDiff.up ? 'text-rose-700' : 'text-[#008F79]'}`}>{priceDiffText(current.priceDiff)}</div>
              <div className="text-slate-500">Son yükleme {new Date(current.priceDiff.at).toLocaleDateString('tr-TR')} · tüm kalemlerde ortalama değişim %{current.priceDiff.avgAll.toLocaleString('tr-TR')}</div>
              {current.priceDiff.top.length > 0 && (
                <ul className="divide-y divide-slate-100">
                  {current.priceDiff.top.map(t => (
                    <li key={t.name} className="flex justify-between gap-2 py-1">
                      <span className="min-w-0 truncate text-slate-700">{t.name}</span>
                      <span className="shrink-0 tabular-nums text-slate-500">{t.old.toLocaleString('tr-TR')} → <b className="text-slate-900">{t.now.toLocaleString('tr-TR')}</b> <b className="text-rose-600">+%{t.pct.toLocaleString('tr-TR')}</b></span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {error && <div className="text-sm text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{error}</div>}
          {notice && (
            <button onClick={() => setNotice('')} className="w-full text-left text-sm text-[#006B5B] bg-[#E6F7F4] rounded-lg px-3 py-2">{notice}</button>
          )}

          {(active || query.trim()) && (
            <>
              {(loading || tools || onlyUnlinked) && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-slate-500">
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {items.length > 0 && (tools || onlyUnlinked) && (
                  <label className="ml-auto inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={onlyUnlinked} onChange={e => setOnlyUnlinked(e.target.checked)} />
                    sadece bizim koda bağlı olmayanlar
                  </label>
                )}
              </div>}
              <div className="bg-white rounded-2xl border border-[#E2EAF3] shadow-[0_14px_34px_-24px_rgba(15,60,120,0.55)] overflow-hidden">
                {visible.length === 0 && !loading && <p className="py-8 text-center text-sm text-slate-500">{onlyUnlinked && items.length ? 'Yüklenen kalemlerin hepsi bağlı. Daha fazlası için aşağı kaydırın ya da aramayı daraltın.' : 'Sonuç yok.'}</p>}
                {visible.length > 0 && <>
                <WideOnly from="lg"><table className="hidden w-full text-sm lg:table">
                  <thead className={`${theadCls} text-left`}>
                    <tr className="[&>th]:whitespace-nowrap [&>th]:px-3 [&>th]:py-3 [&>th]:text-[12px] [&>th]:font-bold [&>th]:text-[#17365D]">
                      <th className="!pl-4">Ürün</th><th>Bizim kod</th><th className="text-right">Liste fiyatı</th><th className="text-right">İskonto</th><th className="text-right">Net fiyat</th><th aria-hidden />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2EAF3]">
                    {visible.map((it, idx) => (
                      <React.Fragment key={it.id}>
                        {newGroup(it, idx) && <tr className="bg-[#F6FAFE]"><td colSpan={6} className="px-4 py-2">{groupHead(it)}</td></tr>}
                        <tr onClick={() => open(it)} className="cursor-pointer hover:bg-[#F1F8FE]">
                          <td className="py-2 pl-4 pr-3">
                            <div className="flex items-center gap-3">
                              <ProductThumb url={photo({ sup: it }).url} />
                              <div className="min-w-0">
                                <button type="button" className="break-words rounded-sm text-left text-[13px] font-bold leading-snug text-[#17365D] hover:text-[#006DBB]">{it.name}</button>
                                <div className="mt-0.5 break-words text-xs text-[#5E7491]">{firmLine(it)}</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-3">{codeCell(it)}</td>
                          <td className="whitespace-nowrap px-3 text-right tabular-nums text-[#5E7491]">{it.price > 0 ? <>{trMoney(it.price)}{!it.discount && <span className="ml-1 text-[11px] font-bold">{CURRENCY_LABEL[it.currency]}</span>}</> : 'fiyat yok'}</td>
                          <td className="px-3 text-right tabular-nums text-[#5E7491]">{it.discount > 0 ? `%${trNum(it.discount)}` : '—'}</td>
                          <td className="whitespace-nowrap px-3 text-right font-black tabular-nums text-[#17365D]">{it.price > 0 && it.discount > 0 ? <>{trMoney(net(it))} <span className="text-[11px] font-bold text-[#5E7491]">{CURRENCY_LABEL[it.currency]}</span></> : '—'}</td>
                          <td className="pr-3"><ChevronRight className="h-4 w-4 text-[#9DB2C9]" /></td>
                        </tr>
                        {linking === it.id && <tr><td colSpan={6} className="bg-[#FAFCFF] px-4 py-3">{linkEditor(it)}</td></tr>}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table></WideOnly>
                <NarrowOnly from="lg"><div className="divide-y divide-[#E2EAF3] lg:hidden">
                  {visible.map((it, idx) => (
                    <React.Fragment key={it.id}>
                      {newGroup(it, idx) && <div className="bg-[#F6FAFE] px-3 py-2">{groupHead(it)}</div>}
                      <div>
                        <div onClick={() => open(it)} className="flex cursor-pointer gap-3 p-3 hover:bg-[#F6FAFE]">
                          <ProductThumb url={photo({ sup: it }).url} className="h-14 w-14" />
                          <div className="min-w-0 flex-1">
                            <button type="button" className="block break-words text-left text-[13px] font-bold leading-snug text-[#17365D]">{it.name}</button>
                            <div className="mt-0.5 break-words text-[11px] text-[#5E7491]">{firmLine(it)}</div>
                            <div className="mt-1.5 flex items-center justify-between gap-2">
                              {codeCell(it)}
                              <span className="whitespace-nowrap text-right tabular-nums">
                                {it.price > 0 ? <span className="text-sm font-black text-[#17365D]">{trMoney(net(it))} <span className="text-[11px] font-bold text-[#5E7491]">{CURRENCY_LABEL[it.currency]}</span></span> : <span className="text-xs text-[#5E7491]">fiyat yok</span>}
                                {it.price > 0 && <span className="block text-[11px] text-[#5E7491]">{it.discount > 0 ? `liste ${trMoney(it.price)} · %${trNum(it.discount)}` : 'liste fiyatı'}</span>}
                              </span>
                            </div>
                          </div>
                        </div>
                        {linking === it.id && <div className="bg-[#FAFCFF] px-3 pb-3">{linkEditor(it)}</div>}
                      </div>
                    </React.Fragment>
                  ))}
                </div></NarrowOnly>
                </>}
                {items.length < total && (
                  <button onClick={() => load(items.length, true)} disabled={loading}
                    className="w-full py-3 text-sm font-bold text-brand-700 hover:bg-brand-50 border-t border-slate-100 disabled:opacity-50">
                    Daha fazla göster ({(total - items.length).toLocaleString('tr-TR')} kalem kaldı)
                  </button>
                )}
              </div>
              {active && tools && (
                <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-slate-500">
                  <span className="font-semibold">Tüm liste:</span>
                  {bulkActions(null, '#cbd5e1')}
                </div>
              )}
              {tools && <p className="px-1 text-xs text-slate-500">Firma kodları bizim kodlarla karışmaz; aynı ürünse "Bizim kod" bağlantısı gösterilir. Elle bağladığınız ya da kaldırdığınız kalemlere otomatik eşleştirme dokunmaz; liste yeniden yüklense de korunur.</p>}
            </>
          )}
        </>
      )}
    </div>
  );
};

/** Yüklemeyi sunucuya devreder; başaramazsa false (uygulama içinde yapılır) */
/** Sunucuda yarıda kalmış (3 dakikadır ilerlemeyen) liste yüklemelerini kaldığı yerden sürdürür */
async function resumeStuckJobs() {
  const { data } = await supabase.from('pricelist_jobs').select('file_name')
    .in('status', ['kuyrukta', 'calisiyor']).lt('updated_at', new Date(Date.now() - 3 * 60_000).toISOString());
  for (const j of data || []) await supabase.functions.invoke('pricelist-import', { body: { file: j.file_name } }).catch(() => undefined);
}

async function startServerImport(fileName: string): Promise<boolean> {
  try {
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from('pricelist_jobs').upsert({
      file_name: fileName, status: 'kuyrukta', info: 'sunucuya gönderildi', state: null, result: null, error: null,
      user_email: u.user?.email ?? null, updated_at: new Date().toISOString(),
    });
    if (error) return false;
    const { error: fe } = await supabase.functions.invoke('pricelist-import', { body: { file: fileName } });
    return !fe;
  } catch { return false; }
}
