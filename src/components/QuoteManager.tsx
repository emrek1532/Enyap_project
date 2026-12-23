import { createPortal } from 'react-dom';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { dayOf } from '../lib/dates';
import { Share2, Pencil, Eye, MoreHorizontal, Check, FileText, Filter, CalendarDays, Phone, BellRing, Inbox, Bookmark, X, MapPin, PackageCheck } from 'lucide-react';
import { listCard, ctrl, theadCls, SearchBox, ChipRow, StatusPill, IconBtn, Pager, FilterBar, WideOnly, NarrowOnly, NewButton, useFirstRows } from './ListUI';
import { Quote, QuoteStatus, UserRole } from '../types';
import { followDue, isPendingQuote, isExpiring, daysToExpiry, expiryLabel, followLabel, plusDays, isReviseAsked } from '../lib/quoteRules';
import { localDay } from '../lib/dates';
import { SwipeRow } from './SwipeRow';
import { quoteNo, isPassive, viewStatus } from '../lib/quoteRules';
import { SortHeader, SortState, nextSort, compareText, SortDir, MobileSortSelect } from './SortHeader';
import { QuoteDetailModal } from './QuoteDetailModal';
import { fetchRequestQuoteIds, type QuoteRequest } from '../lib/requests';
import { formatTl, quoteTry, useRates } from '../lib/rates';
import { usePriceChanges } from '../lib/priceWatch';
import { textMatcher } from '../lib/materials';
import { splitReason, isOrderWaiting } from '../lib/quoteRules';
import { DateInput } from './DateInput';
import { PAYMENT_TERMS } from '../lib/constants';

const LIST_PAGE = 25;

const fold = (s: string) =>
  s.toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g')
    .replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c');


type QuoteSortKey = 'number' | 'customer' | 'amount' | 'status' | 'date' | 'added';

/** Sisteme eklenme sırası: kimlikteki zaman damgası (qt-1791…); Excel'den aktarılanlar (imp-0001…) en eskiler */
const addedKey = (q: Quote) => {
  const ts = /(\d{13})/.exec(q.id)?.[1];
  if (ts) return Number(ts);
  const imp = /^imp-(\d+)/.exec(q.id)?.[1];
  return imp ? Number(imp) : 0;
};
const SORT_KEY = 'enyap-quote-sort';
const SAVED_KEY = 'enyap-quote-saved-filters';
/** Kayıtlı filtre: sık kullanılan arama/durum/şehir/tarih birleşimi (bu cihazda saklanır) */
interface SavedFilter { name: string; status: string; city: string; from: string; to: string; search: string; preset?: string | null; pay?: string[]; src?: SrcKey }
type SrcKey = 'all' | 'talep' | 'direkt';
const readJson = <T,>(k: string, d: T): T => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? d; } catch { return d; } };
const writeJson = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };
/** Ödeme şekli anahtarı ve etiketi (boşsa 'none' = belirtilmemiş) */
const payKeys = new Map<string, string>();
const payKey = (t?: string) => {
  const s = t || '';
  let k = payKeys.get(s);
  if (k === undefined) { k = s.trim().toLocaleUpperCase('tr') || 'none'; payKeys.set(s, k); }
  return k;
};
const payLabel = (k: string) => (k === 'none' ? 'Belirtilmemiş' : k.toLocaleLowerCase('tr').replace(/(^|\s)\S/g, m => m.toLocaleUpperCase('tr')));
/** Onay günü (yalnız onaylı teklifte; eski kayıtlarda onay zamanı yoksa boş) */
const approvedDay = (q: Quote) => (q.status === 'onaylandi' && q.approvedAt ? new Date(q.approvedAt).toLocaleDateString('tr-TR') : '');
/** Durum sırası: Beklemede → Onaylandı → İptal */
const STATUS_RANK: Record<string, number> = { gonderildi: 0, onaylandi: 1, iptal: 2 };

interface QuoteManagerProps {
  quotes: Quote[];
  /** Bakılmamış revizesi olan teklifler: kırmızı nokta + üstte "Revize geldi" şeridi */
  revised?: Set<string>;
  /** Bellekteki talepler: teklife bağlı talebin dosyaları "Ekler"de görünür */
  requests?: QuoteRequest[];
  /** "Talep" rozetine dokununca: teklife bağlı talebi pencerede aç */
  onOpenRequestOf?: (quoteId: string) => void;
  currentRole: UserRole;
  onOpenNewQuote: () => void;
  /** Yeni teklif düğmesi gösterilsin mi (yetki) */
  canNew?: boolean;
  onUpdateQuoteStatus: (id: string, status: QuoteStatus, lostReason?: string) => void;
  /** Takip tarihi / geçerlilik / pano taşıması (durum + takip birlikte) */
  onPatchQuote?: (id: string, patch: Partial<Pick<Quote, 'followUpAt' | 'validUntil' | 'status' | 'lostReason'>>) => void;
  onDeleteQuote: (id: string) => void;
  /** Ayrı numarayla girilmiş eski sürümler (güncel teklif id → eski kayıtlar); listelerde sayılmazlar */
  olderVersions?: Map<string, Quote[]>;
  onPrintQuote: (quote: Quote) => void;
  onEditQuote: (quote: Quote) => void;
  /** Yönetici: "Kontrol bekliyor" teklifini kontrol edildi say */
  onMarkReviewed?: (quote: Quote) => void;
  onRevise?: (quote: Quote, note: string) => Promise<void>;
  onResubmit?: (quote: Quote) => Promise<void>;
  /** Sadece görüntüleme yetkisi: onay/düzenle/sil düğmeleri gizlenir */
  readOnly?: boolean;
  /** "Siparişe aldım" (sunucuya yazar; başarıysa true) */
  onMarkProcessed?: (quote: Quote) => Promise<boolean>;
  statusFilter: string;
  onStatusFilterChange: (filter: string) => void;
  /** Bu teklifin detayını aç (ör. kaydedildikten hemen sonra) */
  focusQuote?: { id: string; n: number; back?: 'home' } | null;
  /** Odaklanan teklif ana sayfadan açıldıysa (back: 'home') pencere kapanınca ana sayfaya dön */
  onFocusBack?: () => void;
  /** Açılışta tarih aralığı (ör. ana sayfada "bu ay onaylanan"a dokununca) */
  /** by 'approved': tarih aralığı onay tarihine göre (ana sayfada "N onay"a dokununca) */
  initialRange?: { from?: string; to?: string; by?: 'approved' } | null;
  /** Filtre değişince süzülen teklifler (sayfa başlığındaki rakamlar için); filtre yoksa null */
  onViewChange?: (v: { quotes: Quote[]; label: string } | null) => void;
}

export const QuoteManager: React.FC<QuoteManagerProps> = ({
  quotes,
  revised,
  requests,
  onOpenRequestOf,
  onOpenNewQuote,
  canNew,
  onUpdateQuoteStatus,
  onPatchQuote,
  onDeleteQuote,
  olderVersions,
  onPrintQuote,
  onEditQuote,
  onMarkReviewed,
  onRevise,
  onResubmit,
  onMarkProcessed,
  readOnly = false,
  statusFilter,
  onStatusFilterChange: setStatusFilter,
  focusQuote,
  onFocusBack,
  initialRange,
  onViewChange,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [menuFor, setMenuFor] = useState<string | null>(null);
  /** "Diğer" menüsünün konumu: satırlar kırpılan (overflow-hidden) kutuda olduğu için menü body'ye taşınır */
  const [menuPos, setMenuPos] = useState<React.CSSProperties>({});
  const openMenu = (e: React.MouseEvent<HTMLButtonElement>, id: string) => {
    const r = e.currentTarget.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - r.right);
    setMenuPos(window.innerHeight - r.bottom < 180 ? { right, bottom: window.innerHeight - r.top + 4 } : { right, top: r.bottom + 4 });
    setMenuFor(id);
  };
  const [showMore, setShowMore] = useState(false);
  const [cityFilter, setCityFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState(initialRange?.from || '');
  const [dateTo, setDateTo] = useState(initialRange?.to || '');
  /** Tarih süzgeci onay tarihine göre mi (varsayılan: teklif tarihi) */
  const [byApproved, setByApproved] = useState(initialRange?.by === 'approved');
  const [selectedQuoteRaw, setSelectedQuote] = useState<Quote | null>(null);
  // Açık teklifin güncel hâli (takip tarihi vb. değişince pencere de güncellenir)
  const selectedQuote = selectedQuoteRaw ? (quotes.find(x => x.id === selectedQuoteRaw.id) ? { ...selectedQuoteRaw, ...quotes.find(x => x.id === selectedQuoteRaw.id)! } : selectedQuoteRaw) : null;
  /** Ödeme şekli süzgeci (birden çok seçilebilir; 'none' = belirtilmemiş) */
  const [payFilter, setPayFilter] = useState<string[]>([]);
  /** Kaynak: talepten gelen (bağlı talebi var) / direkt verilen */
  const [srcFilter, setSrcFilter] = useState<SrcKey>('all');
  const [serverReqIds, setServerReqIds] = useState<Set<string> | null>(null);
  useEffect(() => { let on = true; fetchRequestQuoteIds().then(s => on && setServerReqIds(s)).catch(() => undefined); return () => { on = false; }; }, []);
  const reqByQuote = useMemo(() => {
    const m = new Map<string, QuoteRequest>();
    (requests || []).forEach(r => { if (r.quoteId && !r.deletedAt) m.set(r.quoteId, r); });
    return m;
  }, [requests]);
  const fromRequest = (q: Quote) => reqByQuote.has(q.id) || !!serverReqIds?.has(q.id);
  const togglePay = (k: string) => { setPayFilter(v => (v.includes(k) ? v.filter(x => x !== k) : [...v, k])); setPage(0); };
  const [saved, setSavedState] = useState<SavedFilter[]>(() => { const v = readJson<SavedFilter[]>(SAVED_KEY, []); return Array.isArray(v) ? v : []; });
  const setSaved = (v: SavedFilter[]) => { setSavedState(v); writeJson(SAVED_KEY, v); };
  const today = localDay();
  useEffect(() => {
    const q = focusQuote && quotes.find(x => x.id === focusQuote.id);
    if (q) setSelectedQuote(q);
  }, [focusQuote]); // eslint-disable-line react-hooks/exhaustive-deps
  // Pencereyi kapat (✕ / dışarı / geri tuşu); ana sayfadan açıldıysa ana sayfaya dön
  const closeQuote = () => {
    const home = focusQuote?.back === 'home' && selectedQuote?.id === focusQuote.id;
    setSelectedQuote(null);
    if (home) onFocusBack?.();
  };
  // Müşteri kartı: o müşteriye verilen tüm teklifler
  const [customerView, setCustomerView] = useState<string | null>(null);
  // Tutarlar KDV dahil TL karşılığı (döviz TCMB kuruyla çevrilir)
  const rates = useRates(quotes);
  const priceChanges = usePriceChanges(quotes);
  const priceBadge = (id: string) => {
    const ch = priceChanges.get(id);
    if (!ch) return null;
    const avg = Math.round((ch.reduce((a, c) => a + c.pct, 0) / ch.length) * 100);
    return <span title={`${ch.length} kalemin katalog fiyatı değişti`} className="text-[11px] px-2 py-0.5 rounded-full font-bold border whitespace-nowrap bg-rose-50 text-rose-700 border-rose-200">Fiyat değişti {avg > 0 ? '+' : ''}%{avg}</span>;
  };
  const netTry = useMemo(() => {
    const m = new Map<string, number>();
    quotes.forEach(q => m.set(q.id, quoteTry(q, rates)));
    return m;
  }, [quotes, rates]);
  // Sütun başlığına tıklayarak sıralama (varsayılan: tarih, yeniden eskiye)
  // Varsayılan: son eklenen en üstte (teklif tarihi eski olsa bile); seçilen sıralama hatırlanır
  const [sort, setSortState] = useState<SortState<QuoteSortKey>>(() => {
    try { const v = JSON.parse(localStorage.getItem(SORT_KEY) || 'null'); if (v?.key && v?.dir) return v; } catch { /* */ }
    return { key: 'added', dir: 'desc' };
  });
  const setSort = (u: SortState<QuoteSortKey> | ((s: SortState<QuoteSortKey>) => SortState<QuoteSortKey>)) =>
    setSortState(prev => {
      const next = typeof u === 'function' ? u(prev) : u;
      try { localStorage.setItem(SORT_KEY, JSON.stringify(next)); } catch { /* */ }
      return next;
    });
  const sortBy = (key: QuoteSortKey, firstDir: SortDir) => { setSort(s => nextSort(s, key, firstDir)); setPage(0); };

  // Filtered quotes (newest first). Memoized: there can be thousands of quotes.
  // Arama dizini: her teklifin aranacak yazıları bir kez sadeleştirilir (her tuşta yeniden değil)
  // Yalnız arama yapılınca kurulur: sayfa her açılışta bunu beklemesin
  const searching = !!searchTerm.trim();
  const searchIndex = useMemo(() => new Map((searching ? quotes : []).map(qt => {
    const items = (qt.items || []).map(it => `${it.productName} ${it.code || ''}`);
    return [qt.id, { head: fold(`${qt.customerName}\n${qt.quoteNumber}\n${quoteNo(qt)}\n${qt.city || ''}\n${qt.notes || ''}`), items, itemsF: items.map(fold) }];
  })), [quotes, searching]);
  // Yazarken liste bir adım geriden gelir: kutu takılmaz
  const deferredSearch = useDeferredValue(searchTerm);
  // Ödeme dışındaki süzgeçler (ödeme çiplerindeki sayılar buna göre)
  const baseQuotes = useMemo(() => {
    const q = fold(deferredSearch.trim());
    const itemMatch = q ? textMatcher(deferredSearch) : null;
    return quotes
      .filter((quote) => {
        const ix = searchIndex.get(quote.id);
        const matchesSearch =
          !q || !ix ||
          ix.head.includes(q) ||
          ix.itemsF.some((t, i) => t.includes(q) || !!itemMatch?.(ix.items[i]));

        const matchesStatus =
          statusFilter === 'all' ||
          (statusFilter === 'aktif'
            ? isPendingQuote(quote)
            : statusFilter === 'takip'
              ? followDue(quote)
              : statusFilter === 'pasif'
                ? isPassive(quote)
              : statusFilter === 'siparis'
                ? isOrderWaiting(quote)
              : statusFilter === 'expiring'
                ? isExpiring(quote, today)
                : quote.status === statusFilter);
        const matchesCity = cityFilter === 'all' || quote.city === cityFilter;
        // Gün çevirme yavaş: yalnız tarih süzgeci varken
        if (!dateFrom && !dateTo) return matchesSearch && matchesStatus && matchesCity;
        const day = byApproved ? dayOf(quote.approvedAt || quote.updatedAt) : dayOf(quote.createdAt);
        const matchesDate = (!dateFrom || day >= dateFrom) && (!dateTo || day <= dateTo);

        return matchesSearch && matchesStatus && matchesCity && matchesDate;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotes, searchIndex, deferredSearch, statusFilter, cityFilter, dateFrom, dateTo, byApproved, today]);
  const filteredQuotes = useMemo(() => {
    const added = new Map<Quote, number>();
    const addedOf = (q: Quote) => { let n = added.get(q); if (n === undefined) { n = addedKey(q); added.set(q, n); } return n; };
    return baseQuotes
      .filter(quote => !payFilter.length || payFilter.includes(payKey(quote.paymentTerm)))
      .filter(quote => srcFilter === 'all' || (srcFilter === 'talep') === fromRequest(quote))
      .sort((a, b) => {
        let r = 0;
        switch (sort.key) {
          case 'number': r = compareText(a.quoteNumber, b.quoteNumber); break;
          case 'customer': r = compareText(a.customerName, b.customerName) || compareText(a.city, b.city); break;
          case 'amount': r = (netTry.get(a.id) || 0) - (netTry.get(b.id) || 0); break;
          case 'added': r = addedOf(a) - addedOf(b); break;
          case 'status': r = (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9); break;
          default: r = (a.createdAt || '').localeCompare(b.createdAt || '');
        }
        // Eşitlikte yeni teklif üstte
        return (sort.dir === 'asc' ? r : -r) || (b.createdAt || '').localeCompare(a.createdAt || '');
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseQuotes, payFilter, srcFilter, reqByQuote, serverReqIds, sort, netTry]);

  const cities = useMemo(
    () => [...new Set(quotes.map((q) => q.city).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr')),
    [quotes]
  );
  const payCounts = useMemo(() => { const m = new Map<string, number>(); baseQuotes.forEach(q => { const k = payKey(q.paymentTerm); m.set(k, (m.get(k) || 0) + 1); }); return m; }, [baseQuotes]);
  const srcCount = useMemo(() => { const n = baseQuotes.filter(fromRequest).length; return { talep: n, direkt: baseQuotes.length - n }; },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseQuotes, reqByQuote, serverReqIds]);
  const followUpCount = useMemo(() => quotes.filter(q => followDue(q)).length, [quotes]);
  const orderCount = useMemo(() => quotes.filter(isOrderWaiting).length, [quotes]);
  const expiringCount = useMemo(() => quotes.filter(q => isExpiring(q, today)).length, [quotes, today]);
  // Hızlı tarih aralıkları: [etiket, başlangıç, bitiş]
  const datePresets = useMemo((): [string, string, string][] => {
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const d = new Date();
    const mon = new Date(d); mon.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const lastMon = new Date(mon); lastMon.setDate(mon.getDate() - 7);
    const lastSun = new Date(mon); lastSun.setDate(mon.getDate() - 1);
    return [
      ['Bugün', iso(d), iso(d)],
      ['Bu hafta', iso(mon), iso(d)],
      ['Geçen hafta', iso(lastMon), iso(lastSun)],
      ['Bu ay', iso(new Date(d.getFullYear(), d.getMonth(), 1)), iso(d)],
      ['Geçen ay', iso(new Date(d.getFullYear(), d.getMonth() - 1, 1)), iso(new Date(d.getFullYear(), d.getMonth(), 0))],
      ['Bu yıl', iso(new Date(d.getFullYear(), 0, 1)), iso(d)],
    ];
  }, []);
  const hasExtraFilters = payFilter.length > 0 || srcFilter !== 'all' || cityFilter !== 'all' || !!dateFrom || !!dateTo || !!searchTerm;
  const resetFilters = () => {
    setSearchTerm(''); setStatusFilter('all');
    setCityFilter('all'); setDateFrom(''); setDateTo(''); setByApproved(false); setPayFilter([]); setSrcFilter('all'); setPage(0);
  };

  const getStatusBadge = (status: QuoteStatus | 'pasif') => {
    switch (status) {
      case 'pasif':
        return { label: 'Pasif', color: 'bg-[#EEF2F7] text-[#173F73] border-[#173F73]/20' };
      case 'gonderildi':
        return { label: 'Beklemede', color: 'bg-[#EAF5FC] text-[#006DBB] border-[#006DBB]/25' };
      case 'onaylandi':
        return { label: 'Onaylandı', color: 'bg-[#E6F7F4] text-[#008F79] border-[#00B49A]/30' };
      case 'iptal':
        return { label: 'İptal', color: 'bg-slate-100 text-slate-700 border-slate-200' };
    }
  };

  const pageRows = filteredQuotes.slice(page * LIST_PAGE, (page + 1) * LIST_PAGE);
  const shownRows = useFirstRows(pageRows);
  const allOnPage = pageRows.length > 0 && pageRows.every(q => selected.has(q.id));
  const toggleSel = (id: string) => setSelected(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setSelected(s => { const n = new Set(s); pageRows.forEach(q => (allOnPage ? n.delete(q.id) : n.add(q.id))); return n; });
  const approveSelected = () => {
    const ids = quotes.filter(q => selected.has(q.id) && isPendingQuote(q)).map(q => q.id);
    if (!ids.length || !confirm(`${ids.length} bekleyen teklif onaylandı olarak işaretlensin mi?`)) return;
    ids.forEach(id => onUpdateQuoteStatus(id, 'onaylandi'));
    setSelected(new Set());
  };
  const activePreset = datePresets.find(([, f, t]) => f === dateFrom && t === dateTo)?.[0] ?? null;
  const filteredSum = filteredQuotes.reduce((t, q) => t + (netTry.get(q.id) || 0), 0);
  const filtering = !!(payFilter.length || srcFilter !== 'all' || searchTerm.trim() || statusFilter !== 'all' || cityFilter !== 'all' || dateFrom || dateTo);

  // Sayfa başlığındaki rakamlar filtreyi izlesin (tarih ön ayarının adı ya da aralık; yalnız durum/şehir/aramada "Süzülen")
  const viewCb = useRef(onViewChange);
  viewCb.current = onViewChange;
  const viewFiltering = !!(payFilter.length || srcFilter !== 'all' || deferredSearch.trim() || statusFilter !== 'all' || cityFilter !== 'all' || dateFrom || dateTo);
  const trDay = (v: string) => v.split('-').reverse().slice(0, 2).join('.');
  const viewLabel = activePreset ?? (dateFrom || dateTo ? `${dateFrom ? trDay(dateFrom) : '…'}–${dateTo ? trDay(dateTo) : '…'}` : 'Süzülen');
  useEffect(() => { viewCb.current?.(viewFiltering ? { quotes: filteredQuotes, label: viewLabel } : null); }, [filteredQuotes, viewFiltering, viewLabel]);
  useEffect(() => () => viewCb.current?.(null), []);

  const setFollow = (q: Quote, day: string | undefined) => onPatchQuote?.(q.id, { followUpAt: day });

  // Takip / geçerlilik rozetleri (liste ve kartlarda)
  /** Talepten gelen teklif rozeti; dokununca talep penceresi açılır */
  const reqBadge = (q: Quote) => (
    <button type="button" onClick={() => onOpenRequestOf?.(q.id)} disabled={!onOpenRequestOf} title="Talebi aç"
      className="text-[11px] px-2 py-0.5 rounded-full font-bold border whitespace-nowrap inline-flex items-center gap-1 bg-violet-50 text-violet-700 border-violet-200 hover:bg-violet-100 disabled:cursor-default">
      <Inbox className="w-3 h-3" />Talep
    </button>
  );
  /** Bakılmamış revize: teklif no'nun yanında kırmızı nokta + yazı */
  const revDot = (q: Quote) => revised?.has(q.id)
    ? <span className="ml-1.5 align-middle inline-block text-[11px] leading-none px-2 py-1 rounded-full font-bold whitespace-nowrap bg-rose-500 text-white">Revize geldi</span> : null;
  // Fazla iskontoyla, sebep yazılarak kaydedilen teklif: küçük kırmızı işaret
  const discMark = (q: Quote) => q.discountNote
    ? <span title={`Fazla iskonto: ${q.discountNote}${q.discountNoteBy ? ` · ${q.discountNoteBy}` : ''}`} aria-label="Fazla iskontolu kaydedildi"
        className="ml-1.5 align-middle inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-black leading-none text-white">%</span> : null;
  const revisedList = revised?.size ? quotes.filter(q => revised.has(q.id)).sort((a, b) => (b.revisedAt || '').localeCompare(a.revisedAt || '')) : [];
  const extraBadges = (q: Quote) => {
    if (!isPendingQuote(q)) return null;
    const exp = daysToExpiry(q, today);
    return (<>
      {q.reviewPending && <span className="text-[11px] px-2 py-0.5 rounded-full font-bold border whitespace-nowrap bg-[#EAF5FC] text-[#006DBB] border-[#006DBB]/25" title="Ekip yükledi; kontrol edip müşteriye gönderin">Kontrol bekliyor</span>}
      {isReviseAsked(q) && <span className="text-[11px] px-2 py-0.5 rounded-full font-bold border whitespace-nowrap bg-rose-50 text-rose-700 border-rose-200" title={q.reviseNote || ''}>Revize istendi</span>}
      {q.followUpAt && <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold border whitespace-nowrap inline-flex items-center gap-1 ${q.followUpAt <= today ? 'bg-red-50 text-red-700 border-red-200' : 'bg-[#E6F7F4] text-[#008F79] border-[#00B49A]/30'}`}><BellRing className="w-3 h-3" />{followLabel(q.followUpAt, today)}</span>}
      {exp !== null && isExpiring(q, today) && <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold border whitespace-nowrap ${exp < 0 ? 'bg-red-50 text-red-700 border-red-200' : 'bg-[#EEF2F7] text-[#173F73] border-[#173F73]/15'}`}>{expiryLabel(exp)}</span>}
    </>);
  };

  // Telefonda kartı sola kaydırınca: Onayla / Ara / Yarın ara
  const swipeActions = (q: Quote) => {
    const pending = isPendingQuote(q);
    const tel = (q.customerPhone || '').replace(/[^\d+]/g, '');
    return [
      ...(pending && !readOnly ? [{ key: 'ok', label: 'Onayla', icon: <Check className="w-5 h-5" />, cls: 'bg-emerald-600', onClick: () => onUpdateQuoteStatus(q.id, 'onaylandi') }] : []),
      ...(tel ? [{ key: 'tel', label: 'Ara', icon: <Phone className="w-5 h-5" />, cls: 'bg-sky-600', onClick: () => { window.location.href = `tel:${tel}`; } }] : []),
      ...(pending && !readOnly && onPatchQuote ? [{ key: 'fu', label: 'Yarın ara', icon: <BellRing className="w-5 h-5" />, cls: 'bg-[#00B49A]', onClick: () => setFollow(q, plusDays(1)) }] : []),
    ];
  };

  // Kayıtlı filtreler
  const saveCurrent = () => {
    const def = [statusFilter !== 'all' ? ({ aktif: 'Beklemede', siparis: 'Sipariş bekleyen', takip: 'Bugün aranacak', expiring: 'Süresi dolan', onaylandi: 'Onaylı', iptal: 'İptal' } as Record<string, string>)[statusFilter] : '', cityFilter !== 'all' ? cityFilter : '', activePreset || '', srcFilter === 'talep' ? 'Talepten' : srcFilter === 'direkt' ? 'Direkt' : '', payFilter.map(payLabel).join('+'), searchTerm.trim()].filter(Boolean).join(' · ');
    const name = prompt('Bu filtreye bir ad verin', def || 'Filtrem')?.trim();
    if (!name) return;
    setSaved([...saved.filter(f => f.name !== name), { name, status: statusFilter, city: cityFilter, from: dateFrom, to: dateTo, search: searchTerm, preset: activePreset, pay: payFilter, src: srcFilter }].slice(-8));
  };
  const applySaved = (f: SavedFilter) => {
    setStatusFilter(f.status || 'all'); setCityFilter(f.city || 'all'); setSearchTerm(f.search || ''); setPayFilter(f.pay || []); setSrcFilter(f.src || 'all');
    // "Bu ay" gibi ön ayarlar bugüne göre yeniden hesaplanır
    const p = f.preset ? datePresets.find(x => x[0] === f.preset) : undefined;
    setDateFrom(p ? p[1] : f.from || ''); setDateTo(p ? p[2] : f.to || ''); setPage(0);
  };
  const savedActive = (f: SavedFilter) => f.status === statusFilter && f.city === cityFilter && (f.search || '') === searchTerm
    && [...(f.pay || [])].sort().join() === [...payFilter].sort().join() && (f.src || 'all') === srcFilter
    && (f.preset ? f.preset === activePreset : (f.from || '') === dateFrom && (f.to || '') === dateTo);

  const moreMenu = (quote: Quote) => menuFor === quote.id && createPortal(
    <div onTouchStart={e => e.stopPropagation()} onTouchMove={e => e.stopPropagation()} onTouchEnd={e => e.stopPropagation()}>
      <div className="fixed inset-0 z-[60]" onClick={e => { e.stopPropagation(); setMenuFor(null); }} />
      <div style={menuPos} className="fixed z-[61] w-48 rounded-xl border border-slate-200 bg-white shadow-lg py-1 text-left text-sm">
        {isPendingQuote(quote) && !readOnly && (
          <button onClick={() => { onUpdateQuoteStatus(quote.id, 'onaylandi'); setMenuFor(null); }} className="w-full flex items-center gap-2 px-3 py-2 hover:bg-emerald-50 text-emerald-700 font-semibold"><Check className="w-4 h-4" /> Onayla</button>
        )}
        <button onClick={() => { onPrintQuote(quote); setMenuFor(null); }} className="w-full flex items-center gap-2 px-3 py-2 hover:bg-slate-50 text-slate-700"><Share2 className="w-4 h-4" /> Gönder / yazdır</button>
        <button onClick={() => { setCustomerView(quote.customerName); setMenuFor(null); }} className="w-full flex items-center gap-2 px-3 py-2 hover:bg-slate-50 text-slate-700"><FileText className="w-4 h-4" /> Müşterinin teklifleri</button>
      </div>
    </div>,
    document.body
  );

  return (
    <div className="space-y-4">
      {/* Sipariş bekleyen: onaylanmış, henüz siparişe alınmamış teklifler */}
      {/* Bakılmamış revizeler: eski teklif listede aşağıda kalsa da buradan açılır */}
      {revisedList.length > 0 && (
        <div className="mb-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-black text-rose-900"><span className="w-2.5 h-2.5 rounded-full bg-rose-500" />Revize geldi · {revisedList.length} teklif</div>
          <div className="mt-1 max-h-56 overflow-y-auto">
            {revisedList.map(q => (
              <button key={q.id} type="button" onClick={() => setSelectedQuote(q)} className="w-full py-1.5 flex items-baseline gap-2 text-left text-sm">
                <b className="text-[#173F73] tabular-nums whitespace-nowrap">{quoteNo(q)}</b>
                <span className="flex-1 min-w-0 break-words text-slate-800">{q.customerName}</span>
                <span className="text-[11px] text-slate-500 whitespace-nowrap">{new Date(q.revisedAt!).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {orderCount > 0 && (
        <button type="button" onClick={() => { setStatusFilter(statusFilter === 'siparis' ? 'all' : 'siparis'); setPage(0); }}
          className={`w-full mb-3 flex items-center gap-3 px-4 py-3 rounded-2xl border text-left transition ${statusFilter === 'siparis' ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100'}`}>
          <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${statusFilter === 'siparis' ? 'bg-white/15' : 'bg-emerald-600 text-white'}`}><PackageCheck className="w-5 h-5" /></span>
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-black">Sipariş bekleyen · {orderCount} teklif</span>
            <span className={`block text-xs ${statusFilter === 'siparis' ? 'text-emerald-50' : 'text-emerald-700'}`}>{statusFilter === 'siparis' ? 'Tüm tekliflere dönmek için dokunun' : 'Onaylandı, siparişe alınmayı bekliyor · göster'}</span>
          </span>
        </button>
      )}
      <div className={listCard}>
        {/* Filtreler */}
        <FilterBar className="p-3 sm:p-4 flex flex-col xl:flex-row gap-2" active={(payFilter.length ? 1 : 0) + (srcFilter !== 'all' ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0) + (cityFilter !== 'all' ? 1 : 0) + (dateFrom || dateTo ? 1 : 0)}
          search={<><SearchBox value={searchTerm} onChange={v => { setSearchTerm(v); setPage(0); }} placeholder="Müşteri adı veya teklif no..." className="flex-1" /></>}
          action={canNew && <NewButton label="Yeni Teklif" onClick={onOpenNewQuote} />}>
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap xl:flex-nowrap gap-2">
            <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(0); }} className={`${ctrl} transition-colors ${statusFilter !== 'all' ? 'border-[#006DBB] bg-[#EAF5FC] text-[#006DBB] font-bold' : ''}`} aria-label="Durum">
              <option value="all">Tüm Teklifler</option>
              <option value="aktif">Beklemede</option>
              <option value="pasif">Pasif (neden seçilmiş)</option>
              <option value="takip">Bugün aranacak ({followUpCount})</option>
              <option value="expiring">Süresi Dolanlar ({expiringCount})</option>
              <option value="siparis">Sipariş Bekleyen ({orderCount})</option>
              <option value="onaylandi">Onaylandı</option>
              <option value="iptal">İptal</option>
            </select>
            <select value={cityFilter} onChange={e => { setCityFilter(e.target.value); setPage(0); }} className={`${ctrl} transition-colors ${cityFilter !== 'all' ? 'border-[#006DBB] bg-[#EAF5FC] text-[#006DBB] font-bold' : ''}`} aria-label="Şehir">
              <option value="all">Tüm Şehirler</option>
              {cities.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <div className={`${ctrl} col-span-2 flex items-center gap-1.5 transition-colors ${dateFrom || dateTo ? 'border-[#006DBB] bg-[#EAF5FC] text-[#006DBB]' : 'text-slate-500'}`}>
              <CalendarDays className="w-4 h-4 shrink-0" />
              <DateInput value={dateFrom} onChange={v => { setDateFrom(v); setPage(0); }} className="w-full sm:w-24 bg-transparent text-xs text-slate-700 focus:outline-none" />
              <span>–</span>
              <DateInput value={dateTo} onChange={v => { setDateTo(v); setPage(0); }} className="w-full sm:w-24 bg-transparent text-xs text-slate-700 focus:outline-none" />
            </div>
            <button type="button" onClick={() => setShowMore(v => !v)}
              title="Sırala" className={`${ctrl} col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 font-bold ${showMore ? 'border-[#006DBB] bg-[#EAF5FC] text-[#006DBB] font-bold' : ''}`}>
              <Filter className="w-4 h-4" /> <span className="xl:max-[1439px]:hidden">Sırala</span>
            </button>
          </div>
        </FilterBar>
        {showMore && (
          <div className="px-3 sm:px-4 pb-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <MobileSortSelect always sort={sort} onChange={(s) => { setSort(s); setPage(0); }} options={[
              { key: 'added', dir: 'desc', label: 'Son eklenen en üstte' },
              { key: 'date', dir: 'desc', label: 'Tarih: yeniden eskiye' },
              { key: 'date', dir: 'asc', label: 'Tarih: eskiden yeniye' },
              { key: 'customer', dir: 'asc', label: 'Müşteri: A → Z' },
              { key: 'customer', dir: 'desc', label: 'Müşteri: Z → A' },
              { key: 'amount', dir: 'desc', label: 'Tutar: yüksek' },
              { key: 'status', dir: 'asc', label: 'Durum' },
              { key: 'number', dir: 'desc', label: 'Teklif No' },
            ]} />
            {filtering && <span>{filteredQuotes.length} teklif · <b className="text-slate-800 tabular-nums">{formatTl(filteredSum)}</b> KDV dahil</span>}
            {(hasExtraFilters || statusFilter !== 'all') && (
              <button onClick={resetFilters} className="font-bold text-brand-600 hover:underline">Filtreleri temizle</button>
            )}
          </div>
        )}
        {/* Hızlı tarih */}
        <div className="px-3 sm:px-4 pb-3 sm:pb-4">
          <ChipRow value={activePreset} onChange={k => {
            const p = datePresets.find(x => x[0] === k)!;
            if (activePreset === k) { setDateFrom(''); setDateTo(''); } else { setDateFrom(p[1]); setDateTo(p[2]); }
            setPage(0);
          }} items={datePresets.map(([label]) => ({ key: label, label }))} />
          {byApproved && (dateFrom || dateTo) && (
            <button type="button" onClick={() => { setByApproved(false); setPage(0); }}
              className="mt-2 inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-[#00B49A]/40 bg-[#E6F7F4] text-[#008F79] text-xs font-bold">
              Tarih: onay tarihine göre <span aria-hidden className="text-sm leading-none">×</span>
            </button>
          )}
        </div>
        {/* Kaynak: talepten gelen / direkt (WhatsApp, talepsiz) verilen */}
        <div className="px-3 sm:px-4 pb-3 sm:pb-4 -mt-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <span className="shrink-0 text-xs font-bold text-slate-500 mr-0.5">Kaynak:</span>
          {([['talep', 'Talepten'], ['direkt', 'Direkt']] as const).map(([k, label]) => {
            const on = srcFilter === k;
            return (
              <button key={k} type="button" onClick={() => { setSrcFilter(on ? 'all' : k); setPage(0); }} aria-pressed={on}
                className={`shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full border text-xs font-bold whitespace-nowrap ${on ? 'bg-[#006DBB] border-[#006DBB] text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-[#006DBB]/40'}`}>
                {on && <Check className="w-3.5 h-3.5" />}{label}
                <span className={`tabular-nums font-semibold ${on ? 'text-sky-100' : 'text-slate-400'}`}>{srcCount[k]}</span>
              </button>
            );
          })}
        </div>
        {/* Ödeme şekli: birden çok seçilebilir (ör. Peşin + Kredi kartı) */}
        <div className="px-3 sm:px-4 pb-3 sm:pb-4 -mt-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <span className="shrink-0 text-xs font-bold text-slate-500 mr-0.5">Ödeme:</span>
          {[...PAYMENT_TERMS, 'none'].map(k => {
            const on = payFilter.includes(k);
            return (
              <button key={k} type="button" onClick={() => togglePay(k)} aria-pressed={on}
                className={`shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full border text-xs font-bold whitespace-nowrap ${on ? 'bg-[#006DBB] border-[#006DBB] text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-[#006DBB]/40'}`}>
                {on && <Check className="w-3.5 h-3.5" />}{payLabel(k)}
                <span className={`tabular-nums font-semibold ${on ? 'text-sky-100' : 'text-slate-400'}`}>{payCounts.get(k) || 0}</span>
              </button>
            );
          })}
          {payFilter.length > 0 && <button type="button" onClick={() => { setPayFilter([]); setPage(0); }} className="shrink-0 px-2 py-1.5 text-xs font-bold text-brand-600 hover:underline whitespace-nowrap">Temizle</button>}
        </div>
        {/* Kayıtlı filtreler: tek dokunuşla uygula */}
        {(saved.length > 0 || filtering) && (
          <div className="px-3 sm:px-4 pb-3 sm:pb-4 -mt-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <Bookmark className="w-4 h-4 text-slate-400 shrink-0" />
            {saved.map(f => {
              const on = savedActive(f);
              return (
                <span key={f.name} className={`shrink-0 inline-flex items-center rounded-full border text-xs font-bold ${on ? 'bg-[#173F73] border-[#173F73] text-white' : 'bg-white border-slate-200 text-slate-600'}`}>
                  <button type="button" onClick={() => (on ? resetFilters() : applySaved(f))} className="pl-3 pr-1.5 py-1.5 whitespace-nowrap">{f.name}</button>
                  <button type="button" onClick={() => confirm(`"${f.name}" kayıtlı filtresi kaldırılsın mı?`) && setSaved(saved.filter(x => x.name !== f.name))}
                    aria-label={`${f.name} filtresini kaldır`} className={`pr-2 py-1.5 ${on ? 'text-sky-200' : 'text-slate-400 hover:text-rose-600'}`}><X className="w-3.5 h-3.5" /></button>
                </span>
              );
            })}
            {filtering && !saved.some(savedActive) && (
              <button type="button" onClick={saveCurrent} className="shrink-0 px-3 py-1.5 rounded-full border border-dashed border-brand-300 text-xs font-bold text-brand-700 hover:bg-brand-50 whitespace-nowrap">+ Bu filtreyi kaydet</button>
            )}
          </div>
        )}
      </div>

      <div className={`${listCard} overflow-hidden`}>
        {selected.size > 0 && (
          <div className="mx-3 sm:mx-4 my-3 flex items-center gap-2 rounded-xl bg-brand-50 border border-brand-100 px-3 py-2 text-xs text-brand-800">
            <b>{selected.size} teklif seçili</b>
            <span className="text-brand-600/80 tabular-nums">· {formatTl(quotes.filter(q => selected.has(q.id)).reduce((t, q) => t + (netTry.get(q.id) || 0), 0))}</span>
            <span className="flex-1" />
            {!readOnly && <button onClick={approveSelected} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold">Seçilenleri onayla</button>}
            <button onClick={() => setSelected(new Set())} className="px-2 py-1 rounded-lg font-bold hover:bg-brand-100">Temizle</button>
          </div>
        )}

        {/* Telefon: kartlar (sola kaydırınca hızlı işlem) */}
        <NarrowOnly from="lg"><div className="lg:hidden divide-y divide-slate-100">
          {pageRows.length === 0 && <p className="py-8 text-center text-sm text-slate-500">Arama kriterine uygun teklif bulunamadı.</p>}
          {shownRows.map(quote => (
            <SwipeRow key={quote.id} actions={swipeActions(quote)}>
            <div className="p-3 space-y-2">
              {/* Sol: no, ad (tek satır, sığmazsa "…"), şehir·tarih; sağ: tutar */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <button onClick={() => setSelectedQuote(quote)} className="font-black text-[#173F73] text-base leading-tight tabular-nums">{quoteNo(quote)}{discMark(quote)}{revDot(quote)}</button>
                  <button onClick={() => setCustomerView(quote.customerName)} title={quote.customerName} className="block w-full truncate font-semibold text-slate-900 text-sm leading-snug text-left mt-0.5">{quote.customerName}</button>
                  <div className="text-[11px] text-slate-500 truncate">{quote.city || '-'} · {new Date(quote.createdAt).toLocaleDateString('tr-TR')}{approvedDay(quote) && <span className="text-[#008F79] font-semibold"> · Onay {approvedDay(quote)}</span>}</div>
                </div>
                <button onClick={() => setSelectedQuote(quote)} className="text-right shrink-0">
                  <div className="text-sm font-black text-slate-900 tabular-nums whitespace-nowrap">{formatTl(netTry.get(quote.id) || 0)}</div>
                  <div className="text-[11px] text-slate-500">KDV dahil</div>
                  {quote.paymentTerm && <div className="text-[11px] font-bold text-[#173F73]">{payLabel(quote.paymentTerm)}</div>}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 flex-wrap">
                  <StatusPill status={viewStatus(quote)} />
                  {fromRequest(quote) && reqBadge(quote)}
                  {priceBadge(quote.id)}
                  {quote.status === 'iptal' && quote.lostReason && <span className="line-clamp-2 text-[11px] font-semibold text-slate-600 break-words" title={quote.lostReason}>Neden: {quote.lostReason}</span>}
                  {quote.status === 'gonderildi' && quote.lostReason && <span className="text-[11px] px-2 py-0.5 rounded-full font-bold border whitespace-nowrap bg-[#EAF5FC] text-[#006DBB] border-[#006DBB]/25" title={quote.lostReason}>{splitReason(quote.lostReason).reason}</span>}
                  {extraBadges(quote)}
                </div>
                <div className="relative flex items-center gap-1.5 shrink-0">
                  <IconBtn title="Detay" onClick={() => setSelectedQuote(quote)}><Eye className="w-4 h-4" /></IconBtn>
                  {!readOnly && <IconBtn title="Düzenle / Revize Et" onClick={() => onEditQuote(quote)}><Pencil className="w-4 h-4" /></IconBtn>}
                  <IconBtn title="Diğer" onClick={e => openMenu(e, quote.id)}><MoreHorizontal className="w-4 h-4" /></IconBtn>
                  {moreMenu(quote)}
                </div>
              </div>
            </div>
            </SwipeRow>
          ))}
        </div></NarrowOnly>

        {/* Tablet / bilgisayar: tablo (teklif no üstte büyük, firma altında) */}
        <WideOnly from="lg"><div className="hidden lg:block overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className={theadCls}>
              <tr className="[&>th]:text-[12px] [&>th]:font-bold [&>th]:text-slate-500">
                <th className="hidden xl:table-cell py-3 pl-5 pr-1 w-8"><input type="checkbox" checked={allOnPage} onChange={toggleAll} aria-label="Sayfadakilerin hepsini seç" className="w-4 h-4 rounded border-slate-300 accent-brand-500" /></th>
                <SortHeader className="max-xl:pl-4" label="Teklif No" active={sort.key === 'number'} dir={sort.dir} onClick={() => sortBy('number', 'desc')} />
                <SortHeader label="Müşteri & Şehir" active={sort.key === 'customer'} dir={sort.dir} onClick={() => sortBy('customer', 'asc')} />
                <SortHeader label="Durum" active={sort.key === 'status'} dir={sort.dir} onClick={() => sortBy('status', 'asc')} />
                <SortHeader className="hidden xl:table-cell" label="Tarih" active={sort.key === 'date'} dir={sort.dir} onClick={() => sortBy('date', 'desc')} />
                <SortHeader label="Tutar · Ödeme" align="right" active={sort.key === 'amount'} dir={sort.dir} onClick={() => sortBy('amount', 'desc')} />
                <th className="py-3 px-3 text-center">İşlemler</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageRows.length === 0 && (
                <tr><td colSpan={7} className="py-8 text-center text-slate-500">Arama kriterine uygun teklif bulunamadı.</td></tr>
              )}
              {shownRows.map(quote => (
                <tr key={quote.id} className={`transition-colors duration-150 hover:bg-[#EAF5FC]/70 ${selected.has(quote.id) ? 'bg-[#EAF5FC]' : 'bg-white'}`}>
                  <td className="hidden xl:table-cell py-3 pl-5 pr-1"><input type="checkbox" checked={selected.has(quote.id)} onChange={() => toggleSel(quote.id)} aria-label="Seç" className="w-4 h-4 rounded border-slate-300 accent-brand-500" /></td>
                  <td className="py-3 px-3 max-xl:pl-4 align-middle">
                    <button onClick={() => setSelectedQuote(quote)} title="Teklifi aç" className="font-black text-[15px] text-[#173F73] hover:text-[#006DBB] whitespace-nowrap tabular-nums leading-tight transition-colors">{quoteNo(quote)}{discMark(quote)}{revDot(quote)}</button>
                    <div className="xl:hidden text-[11px] text-slate-500 tabular-nums">{new Date(quote.createdAt).toLocaleDateString('tr-TR')}</div>
                  </td>
                  <td className="py-3 px-3">
                    <button onClick={() => setCustomerView(quote.customerName)} title="Müşterinin tüm teklifleri" className="block font-bold text-[#17365D] text-left hover:text-[#006DBB] leading-snug transition-colors">{quote.customerName}</button>
                    <span className="mt-0.5 flex items-center gap-1 text-xs text-slate-500"><MapPin className="w-3.5 h-3.5 shrink-0 text-[#006DBB]/70" />{quote.city || '-'}</span>
                  </td>
                  <td className="py-3 px-3">
                    <StatusPill status={viewStatus(quote)} />
                    {fromRequest(quote) && <span className="mt-1 block w-fit">{reqBadge(quote)}</span>}
                    {approvedDay(quote) && <span className="mt-1 block text-[11px] font-semibold text-[#008F79] tabular-nums whitespace-nowrap" title={quote.approvedBy ? `Onaylayan: ${quote.approvedBy}` : undefined}>Onay: {approvedDay(quote)}</span>}
                    {priceChanges.has(quote.id) && <span className="mt-1 block w-fit">{priceBadge(quote.id)}</span>}
                    {quote.status === 'iptal' && quote.lostReason && <span className="mt-1 line-clamp-2 max-w-[220px] text-[11px] font-semibold text-slate-600 break-words" title={quote.lostReason}>Neden: {quote.lostReason}</span>}
                    {quote.status === 'gonderildi' && quote.lostReason && <span className="mt-1 block w-fit text-[11px] px-2 py-0.5 rounded-full font-bold border whitespace-nowrap bg-[#EAF5FC] text-[#006DBB] border-[#006DBB]/25" title={quote.lostReason}>{splitReason(quote.lostReason).reason}</span>}
                    {isPendingQuote(quote) && <span className="mt-1 flex flex-wrap gap-1">{extraBadges(quote)}</span>}
                  </td>
                  <td className="hidden xl:table-cell py-3 px-3 text-slate-600 whitespace-nowrap tabular-nums"><span className="inline-flex items-center gap-1.5"><CalendarDays className="w-4 h-4 text-slate-400" />{new Date(quote.createdAt).toLocaleDateString('tr-TR')}</span></td>
                  <td className="py-3 px-3 text-right whitespace-nowrap">
                    <div className="font-black text-[#17365D] tabular-nums">{formatTl(netTry.get(quote.id) || 0)}</div>
                    {quote.paymentTerm && <span className="mt-1 inline-block text-[11px] px-2 py-0.5 rounded-full font-bold border bg-slate-50 text-[#173F73] border-slate-200">{payLabel(quote.paymentTerm)}</span>}
                  </td>
                  <td className="py-3 px-3">
                    <div className="relative flex items-center justify-center gap-1">
                      <IconBtn title="Detay" onClick={() => setSelectedQuote(quote)}><Eye className="w-4 h-4" /></IconBtn>
                      {!readOnly && <IconBtn title="Düzenle / Revize Et" onClick={() => onEditQuote(quote)}><Pencil className="w-4 h-4" /></IconBtn>}
                      <IconBtn title="Diğer" onClick={e => openMenu(e, quote.id)}><MoreHorizontal className="w-4 h-4" /></IconBtn>
                      {moreMenu(quote)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div></WideOnly>
        <Pager page={page} total={filteredQuotes.length} size={LIST_PAGE} onPage={p => { setPage(p); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
          label={<>Toplam {filteredQuotes.length.toLocaleString('tr-TR')} teklif</>} />
      </div>

      {/* Müşteri kartı: verilen tüm teklifler */}
      {customerView && (
        <CustomerQuotes
          name={customerView}
          quotes={quotes}
          netTry={netTry}
          statusBadge={getStatusBadge}
          onOpenQuote={setSelectedQuote}
          onClose={() => setCustomerView(null)}
        />
      )}

      {/* Teklif detay penceresi (her yerde aynı: QuoteDetailModal) */}
      {selectedQuote && (
        <QuoteDetailModal
          quote={selectedQuote}
          quotes={quotes}
          requests={requests}
          readOnly={readOnly}
          rates={rates}
          priceChanges={priceChanges.get(selectedQuote.id)}
          older={olderVersions?.get(selectedQuote.id)}
          onClose={closeQuote}
          onUpdateQuoteStatus={onUpdateQuoteStatus}
          onPatchQuote={onPatchQuote}
          onDeleteQuote={onDeleteQuote}
          onPrintQuote={onPrintQuote}
          onEditQuote={onEditQuote}
          onMarkReviewed={onMarkReviewed}
          onRevise={onRevise}
          onResubmit={onResubmit}
          onMarkProcessed={onMarkProcessed}
          onOpenCustomer={name => { setCustomerView(name); setSelectedQuote(null); }}
        />
      )}

    </div>
  );
};

/** Müşteri kartı: özet + o müşteriye verilen tüm teklifler (tıklayınca teklif açılır) */
export const CustomerQuotes: React.FC<{
  name: string;
  quotes: Quote[];
  netTry: Map<string, number>;
  statusBadge: (s: QuoteStatus | 'pasif') => { label: string; color: string } | undefined;
  onOpenQuote: (q: Quote) => void;
  onClose: () => void;
}> = ({ name, quotes, netTry, statusBadge, onOpenQuote, onClose }) => {
  const list = useMemo(
    () => quotes.filter(q => q.customerName.trim().toLocaleLowerCase('tr') === name.trim().toLocaleLowerCase('tr')).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
    [quotes, name],
  );
  const sum = (xs: Quote[]) => xs.reduce((t, q) => t + (netTry.get(q.id) || 0), 0);
  const approved = list.filter(q => q.status === 'onaylandi');
  const pending = list.filter(q => isPendingQuote(q));
  const cancelled = list.filter(q => q.status === 'iptal');
  const city = list.find(q => q.city)?.city;
  const first = list[list.length - 1]?.createdAt;
  const rate = list.length ? Math.round((approved.length / list.length) * 100) : 0;
  const stats: { k: string; v: string; sub?: string; tone: string }[] = [
    { k: 'Toplam teklif', v: `${list.length}`, sub: formatTl(sum(list)), tone: 'bg-brand-50 border-brand-100 text-brand-800' },
    { k: 'Onaylanan', v: `${approved.length}`, sub: formatTl(sum(approved)), tone: 'bg-accent-50 border-accent-100 text-accent-800' },
    { k: 'Beklemede', v: `${pending.length}`, sub: formatTl(sum(pending)), tone: 'bg-[#EAF5FC] border-[#006DBB]/15 text-[#006DBB]' },
    { k: 'Onay oranı', v: list.length ? `%${rate}` : '—', sub: `${cancelled.length} iptal`, tone: 'bg-slate-50 border-slate-200 text-slate-800' },
  ];
  return (
    <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-stretch sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-white w-full sm:max-w-3xl sm:rounded-3xl shadow-2xl flex flex-col h-full sm:h-auto sm:max-h-[90vh] overflow-hidden">
        <div className="px-4 sm:px-6 pb-4 pt-safe bg-gradient-to-br from-[#173F73] to-[#204D84] text-white">
          <div className="pt-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-lg sm:text-[22px] font-black tracking-tight leading-tight truncate">{name}</h3>
              <p className="text-xs text-sky-200/80">
                {city || '—'}{first ? ` · ilk teklif ${new Date(first).toLocaleDateString('tr-TR')}` : ''}
              </p>
            </div>
            <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0 text-base font-bold leading-none" aria-label="Kapat">✕</button>
          </div>
          {/* Onay oranı çubuğu */}
          {list.length > 0 && (
            <div className="mt-3">
              <div className="h-1.5 rounded-full bg-white/20 overflow-hidden">
                <div className="h-full rounded-full bg-accent-400" style={{ width: `${rate}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-sky-200/80">Tekliflerin %{rate}'i onaylandı</div>
            </div>
          )}
        </div>
        <div className="p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 border-b border-slate-100">
          {stats.map(s => (
            <div key={s.k} className={`rounded-xl border px-3 py-2 min-w-0 ${s.tone}`}>
              <div className="text-[11px] font-bold uppercase tracking-wide opacity-70">{s.k}</div>
              <div className="text-lg font-black tabular-nums">{s.v}</div>
              {s.sub && <div className="text-[11px] opacity-80 tabular-nums truncate">{s.sub}</div>}
            </div>
          ))}
        </div>
        {/* Liste: sütunlar ekrana sığar, yana kaymaz */}
        <div className="overflow-y-auto overflow-x-hidden flex-1">
          <div className="px-3 py-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 bg-slate-50 sticky top-0 flex justify-between">
            <span>Teklifler</span><span>Tutar (KDV dahil)</span>
          </div>
          <ul className="divide-y divide-slate-100">
            {list.map(q => {
              const b = statusBadge(viewStatus(q));
              return (
                <li key={q.id}>
                  <button onClick={() => onOpenQuote(q)} className="w-full text-left px-3 py-2.5 flex items-center gap-3 hover:bg-brand-50/60 active:bg-brand-50">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="tabular-nums font-bold text-brand-700 text-sm">{quoteNo(q)}</span>
                        <span className="text-xs text-slate-500 whitespace-nowrap">{new Date(q.createdAt).toLocaleDateString('tr-TR')}</span>
                      </div>
                      {b && <span className={`inline-block mt-1 text-[11px] px-2 py-0.5 rounded-full font-bold border whitespace-nowrap ${b.color}`}>{b.label}</span>}
                    </div>
                    <div className="text-right font-bold tabular-nums whitespace-nowrap text-sm text-slate-900">{formatTl(netTry.get(q.id) || 0)}</div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
};
