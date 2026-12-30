import { listCard, ctrl, theadCls, SearchBox, FilterBar, WideOnly, NarrowOnly, LastEdit, NewButton } from './ListUI';
import { rangeName } from '../lib/shareName';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Pencil, Trash2, X, Wallet, Receipt, ReceiptText, Send, Loader2, Camera, PackageX } from 'lucide-react';
import { Collection, Customer, Expense, Quote, UserRole } from '../types';
import { CURRENCY_LABEL, Currency } from '../lib/money';
import { findCustomer } from '../lib/customers';
import { DecimalInput } from './DecimalInput';
import { trMoney } from '../lib/num';
import { DateInput } from './DateInput';
import { CityInput, TextSuggest } from './TextSuggest';
import { PrintDoc, useReportSender } from './ReportPrint';
import { SuggestInput } from './SuggestInput';
import { CollectionReceipt } from './CollectionReceipt';
import { ReturnFormModal } from './ReturnFormModal';
import { ChoiceInput } from './ChoiceInput';
import { flushSync } from 'react-dom';

const CEK_SENET = '__cek_senet';
export const COLLECTION_METHODS = ['Çek', 'Nakit', 'Havale/EFT', 'Kredi Kartı', 'Senet', IADE];
export { EXPENSE_METHODS, EXPENSE_CATEGORIES, BANKS } from '../lib/constants';
import { EXPENSE_METHODS, EXPENSE_CATEGORIES, BANKS, IADE, notIade, companyExpenses } from '../lib/constants';
import { PersonalPayment, addPersonalPayment, cancelPersonalPayment, fetchPersonalPayments } from '../lib/personalPayments';
/** Vadesi olan tahsilat şekilleri */
const HAS_DUE = ['Çek', 'Senet'];

type Kind = 'collections' | 'expenses';
type LedgerRecord = Collection | Expense;

interface LedgerPanelProps {
  kind: Kind;
  records: LedgerRecord[];
  customers?: Customer[];
  currentRole: UserRole;
  onSave: (record: LedgerRecord) => void;
  onDelete: (id: string) => void;
  /** Ana sayfadaki "Ekle" kısayoluyla açıldıysa formu hemen aç */
  startNew?: boolean;
  /** Yeni kayıt düğmesi gösterilsin mi (yetki) */
  canNew?: boolean;
  onStartNewHandled?: () => void;
  /** Filtre değişince süzülen kayıtlar (sayfa başlığındaki rakamlar için); filtre yoksa null */
  onViewChange?: (v: { records: LedgerRecord[]; label: string } | null) => void;
  /** Makbuzda "Tahsil Eden" (giriş yapan kişi) */
  userName?: string;
  /** İade formunda "Tekliften çek" için (yalnız tahsilatlar) */
  quotes?: Quote[];
  /** İade formuyla sunucuda açılan İade satırı yerel listeye eklenir (yeniden yazılmaz) */
  onLocalAdd?: (c: Collection) => void;
}

const LIST_PAGE = 25;
const CURRENCIES: Currency[] = ['TRY', 'USD', 'EUR'];
const CUR_OPTS = CURRENCIES.map(c => ({ value: c as string, label: CURRENCY_LABEL[c] }));
const opts = (list: string[]) => list.map(m => ({ value: m, label: m }));

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmtDate = (s?: string) => (s ? s.split('-').reverse().join('.') : '-');
// Vade aralığı kısa: aynı yılsa ilkinde yıl yazılmaz (06.02 – 10.02.2027)
const dueRange = (a: string, b: string) => {
  if (a === b) return fmtDate(a);
  const fa = fmtDate(a);
  return `${a.slice(0, 4) === b.slice(0, 4) ? fa.slice(0, 5) : fa} – ${fmtDate(b)}`;
};
const nf2 = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v: number, c: Currency) => `${nf2.format(v)} ${CURRENCY_LABEL[c]}`;
const fold = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i');

/** Yazılana göre öneriler: tüm kelimeler geçmeli, yazılanla başlayanlar önce; birebir eşleşmede liste kapanır */
function suggest<T>(items: T[], q: string, label: (t: T) => string, limit = 8): T[] {
  const f = fold(q.trim());
  if (!f) return [];
  const toks = f.split(/\s+/);
  const rows = items.map(t => ({ t, f: fold(label(t)) }));
  if (rows.some(r => r.f === f)) return [];
  return rows
    .filter(r => toks.every(k => r.f.includes(k)))
    .sort((a, b) => Number(b.f.startsWith(f)) - Number(a.f.startsWith(f)) || a.f.localeCompare(b.f, 'tr'))
    .slice(0, limit)
    .map(r => r.t);
}

const isCollectionRec = (r: LedgerRecord): r is Collection => 'customerName' in r;
/** Kaydın "kime / ne için" alanı: tahsilatta müşteri, harcamada kategori */
const partyOf = (r: LedgerRecord) => (isCollectionRec(r) ? r.customerName : r.category);
const searchText = (r: LedgerRecord) => isCollectionRec(r)
  ? `${r.customerName} ${r.city || ''} ${r.bankName || ''} ${r.bankBranch || ''} ${r.checkNo || ''} ${r.description || ''} ${r.method}`
  : `${r.category} ${r.region || ''} ${r.description || ''} ${r.method}`;

const sumByCurrency = (list: LedgerRecord[]) =>
  list.reduce<Record<Currency, number>>((acc, r) => {
    acc[r.currency || 'TRY'] += r.amount || 0;
    return acc;
  }, { TRY: 0, USD: 0, EUR: 0 });

const totalsText = (t: Record<Currency, number>) => {
  const parts = CURRENCIES.filter(c => t[c] > 0).map(c => money(t[c], c));
  return parts.length ? parts.join(' + ') : money(0, 'TRY');
};

/** Sabit liste + kayıtlarda geçen değerler (sıra korunur) */
const withExisting = (base: string[], values: (string | undefined)[]) => {
  const set = new Set(base);
  values.forEach(v => { if (v && v.trim()) set.add(v.trim()); });
  return [...set];
};

/** Kayıtlardaki banka şubeleri (öneri için) */
const branchesOf = (records: LedgerRecord[]) => {
  const out: { bank: string; branch: string }[] = [];
  const seen = new Set<string>();
  records.forEach(r => {
    if (!isCollectionRec(r) || !r.bankBranch?.trim()) return;
    const k = fold(`${r.bankName || ''}|${r.bankBranch}`);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ bank: r.bankName || '', branch: r.bankBranch.trim() });
  });
  return out;
};

export const LedgerPanel: React.FC<LedgerPanelProps> = ({ kind, records, customers = [], currentRole, onSave, onDelete, startNew, canNew, onStartNewHandled, onViewChange, userName = '', quotes = [], onLocalAdd }) => {
  const isCollection = kind === 'collections';
  const t = isCollection
    ? { one: 'Tahsilat', party: 'Müşteri / Firma', Icon: Wallet, tone: 'text-[#008F79] bg-[#E6F7F4]' }
    : { one: 'Harcama', party: 'Kategori', Icon: Receipt, tone: 'text-[#006DBB] bg-[#EAF5FC]' };

  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [methodFilter, setMethodFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [regionFilter, setRegionFilter] = useState('all');
  const [dueFilter, setDueFilter] = useState<'all' | 'upcoming' | 'past'>('all');
  // Çek vade takvimi: yalnız çek/senet, vade gününe göre gruplu; tarih aralığı vadeye uygulanır
  const [view, setView] = useState<'list' | 'due'>('list');
  const dueView = isCollection && view === 'due';
  // Sıralama: varsayılan son eklenen en üstte (tarihi eski olsa bile); seçim cihazda hatırlanır
  // Varsayılan: tarihe göre (en yeni tarih üstte)
  const sortStore = `enyap-ledger-sort3-${kind}`;
  const defaultSort = 'date';
  const [sortMode, setSortModeState] = useState<'added' | 'date'>(() => {
    try { const v = localStorage.getItem(sortStore); return v === 'date' || v === 'added' ? v : defaultSort; } catch { return defaultSort; }
  });
  const setSortMode = (v: 'added' | 'date') => {
    setSortModeState(v);
    try { localStorage.setItem(sortStore, v); } catch { /* */ }
  };
  const [currencyFilter, setCurrencyFilter] = useState('all');
  // Harcama kapsamı: Şirket (varsayılan) / Şahsi (kendi toplamı ve kalan borç)
  const [scope, setScope] = useState<'company' | 'personal'>('company');
  const [limit, setLimit] = useState(LIST_PAGE);
  const [editing, setEditing] = useState<LedgerRecord | null>(null);
  // Dijital makbuz: aynı firmadan aynı gün (aynı para birimi) alınan parçalar tek makbuzda (iade hariç)
  const [receiptFor, setReceiptFor] = useState<Collection[] | null>(null);
  const [issuedNos, setIssuedNos] = useState<Record<string, string>>({});
  const receiptKey = (c: Collection) => `${fold(c.customerName || '')}|${c.date}|${c.currency}`;
  const openReceipt = (r: LedgerRecord) => {
    const c = r as Collection;
    const no = c.receiptNo || issuedNos[c.id];
    const all = (records as Collection[]).filter(x => x.method !== IADE);
    const items = no
      ? all.filter(x => (x.receiptNo || issuedNos[x.id]) === no)
      : all.filter(x => receiptKey(x) === receiptKey(c) && !(x.receiptNo || issuedNos[x.id]));
    setReceiptFor(items.length ? items.sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : [c]);
  };
  // İade malzeme formu: İade satırında form (varsa açılır, yoksa o satıra bağlı yeni form); üstte "+ İade formu"
  const [returnFor, setReturnFor] = useState<{ no?: string; link?: Collection } | null>(null);
  const returnBtn = (c: Collection, cls: string) => {
    const no = c.receiptNo || issuedNos[c.id];
    return (
      <button onClick={e => { e.stopPropagation(); setReturnFor(no ? { no } : { link: c }); }} title={no ? `İade formu ${no}` : 'İade formu'}
        className={`${cls} gap-1 text-xs font-bold ${no ? 'bg-amber-50 text-amber-700 hover:bg-amber-100' : 'bg-slate-50 text-slate-600 hover:bg-slate-100'}`}>
        <PackageX className="w-4 h-4" /> İade formu
      </button>
    );
  };
  const receiptBtn = (r: LedgerRecord, cls: string) => {
    if (!isCollection) return null;
    if (r.method === IADE) return returnBtn(r as Collection, cls);
    const has = !!((r as Collection).receiptNo || issuedNos[r.id]);
    return (
      <button onClick={e => { e.stopPropagation(); openReceipt(r); }} title={has ? `Makbuz ${(r as Collection).receiptNo || issuedNos[r.id]}` : 'Makbuz'}
        className={`${cls} gap-1 text-xs font-bold ${has ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'bg-brand-50 text-brand-700 hover:bg-brand-100'}`}>
        <ReceiptText className="w-4 h-4" /> Makbuz
      </button>
    );
  };

  const todayStr = today();
  const methods = useMemo(() => withExisting(isCollection ? COLLECTION_METHODS : EXPENSE_METHODS, records.map(r => r.method)), [records, isCollection]);
  const categories = useMemo(() => (isCollection ? [] : withExisting(EXPENSE_CATEGORIES, records.map(r => partyOf(r)))), [records, isCollection]);
  // Kayıtlardaki şubeler, bankaya göre (öneri için)
  const branches = useMemo(() => branchesOf(records), [records]);
  const regions = useMemo(() => (isCollection ? [] : withExisting([], records.map(r => (r as Expense).region)).sort((a, b) => a.localeCompare(b, 'tr'))), [records, isCollection]);

  // Aranacak yazılar bir kez sadeleştirilir; liste yazarken bir adım geriden gelir (kutu takılmaz)
  const searching = !!search.trim(); // yalnız arama yapılınca kurulur
  const searchIndex = useMemo(() => new Map((searching ? records : []).map(r => [r.id, fold(searchText(r))])), [records, searching]); // eslint-disable-line react-hooks/exhaustive-deps
  const deferredSearch = useDeferredValue(search);
  const filtered = useMemo(() => {
    const q = fold(deferredSearch.trim());
    return records
      .filter(r => {
        if (q && searchIndex.size && !(searchIndex.get(r.id) ?? '').includes(q)) return false;
        if (dueView) {
          const due = (r as Collection).dueDate;
          if (!due || !HAS_DUE.includes(r.method)) return false;
          if (dateFrom || dateTo) { if ((dateFrom && due < dateFrom) || (dateTo && due > dateTo)) return false; }
          else if (due < todayStr) return false;
          if (currencyFilter !== 'all' && r.currency !== currencyFilter) return false;
          return true;
        }
        if (dateFrom && r.date < dateFrom) return false;
        if (dateTo && r.date > dateTo) return false;
        if (methodFilter === CEK_SENET ? !(r.method === 'Çek' || r.method === 'Senet') : (methodFilter !== 'all' && r.method !== methodFilter)) return false;
        if (categoryFilter !== 'all' && partyOf(r) !== categoryFilter) return false;
        if (regionFilter !== 'all' && (r as Expense).region !== regionFilter) return false;
        if (currencyFilter !== 'all' && r.currency !== currencyFilter) return false;
        if (!isCollection && !!(r as Expense).personal !== (scope === 'personal')) return false;
        if (dueFilter !== 'all') {
          const due = (r as Collection).dueDate;
          if (!due) return false;
          if (dueFilter === 'upcoming' && due < todayStr) return false;
          if (dueFilter === 'past' && due >= todayStr) return false;
        }
        return true;
      })
      .sort((a, b) => {
        // Vade filtresinde / vade takviminde en yakın vade üstte
        if (dueView) return ((a as Collection).dueDate || '').localeCompare((b as Collection).dueDate || '') || partyOf(a).localeCompare(partyOf(b), 'tr');
        if (dueFilter === 'upcoming') return ((a as Collection).dueDate || '').localeCompare((b as Collection).dueDate || '');
        if (sortMode === 'added') return (b.createdAt || '').localeCompare(a.createdAt || '') || (b.date || '').localeCompare(a.date || '');
        return (b.date || '').localeCompare(a.date || '') || b.createdAt.localeCompare(a.createdAt);
      });
  }, [records, searchIndex, deferredSearch, dateFrom, dateTo, methodFilter, categoryFilter, regionFilter, currencyFilter, dueFilter, todayStr, sortMode, dueView, scope]);

  // İade tahsilat toplamına girmez (yalnız İade süzülünce kendi toplamı görünür)
  // Şahsi harcama toplama girmez (yalnız "Şahsi" seçilince kendi toplamı görünür)
  const filteredTotals = useMemo(() => sumByCurrency(isCollection
    ? (methodFilter === IADE ? filtered : notIade(filtered))
    : (scope === 'personal' ? filtered : companyExpenses(filtered as Expense[]))), [filtered, methodFilter, scope, isCollection]);
  // Şahsi harcamalar (her zaman tümü, süzgeçten bağımsız): toplam, şirkete ödenen (Ödendi işaretli kayıtlar + girilen ödemeler), kalan borç
  const [payments, setPayments] = useState<PersonalPayment[] | null>(null);
  const [payErr, setPayErr] = useState('');
  useEffect(() => {
    if (isCollection) return;
    let live = true;
    // Alınamazsa null kalır: ödemeler bilinmeden borç yazılmaz (ödenmiş borç, borç gibi görünmesin)
    fetchPersonalPayments().then(p => { if (live) setPayments(p); }, () => { if (live) setPayErr('Ödemeler alınamadı, kalan borç hesaplanamadı; bağlantıyı kontrol edip sayfayı yeniden açın.'); });
    return () => { live = false; };
  }, [isCollection]);
  const personalSum = useMemo(() => {
    if (isCollection) return null;
    const list = records.filter(r => (r as Expense).personal) as Expense[];
    if (!list.length && !payments?.some(p => !p.cancelledAt)) return null;
    const tl = (l: Expense[]) => l.filter(e => (e.currency || 'TRY') === 'TRY').reduce((t, e) => t + (e.amount || 0), 0);
    const total = tl(list), marked = tl(list.filter(e => e.personalPaidAt));
    const paidIn = (payments || []).filter(p => !p.cancelledAt).reduce((t, p) => t + p.amount, 0);
    // Ödemeler inmeden borç bilinmez: null (sekme rozeti, şerit ve kutu yalnız kesin borcu gösterir)
    const open = payments ? Math.round((total - marked - paidIn) * 100) / 100 : null;
    return { count: list.length, markedCount: list.filter(e => e.personalPaidAt).length, total, marked, paidIn, paid: marked + paidIn, open,
      payCount: (payments || []).filter(p => !p.cancelledAt).length, other: list.some(e => (e.currency || 'TRY') !== 'TRY') };
  }, [isCollection, records, payments]);
  const tl = (v: number) => `${trMoney(v)} TL`;
  const [payForm, setPayForm] = useState({ date: todayStr, amount: 0, note: '' });
  const [paySaving, setPaySaving] = useState(false);
  const addPayment = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!(payForm.amount > 0) || !payForm.date) { setPayErr('Tarih ve tutar girin.'); return; }
    setPaySaving(true); setPayErr('');
    try {
      const p = await addPersonalPayment(payForm);
      setPayments(l => [p, ...(l || [])].sort((x, y) => y.date.localeCompare(x.date) || y.createdAt.localeCompare(x.createdAt)));
      setPayForm({ date: todayStr, amount: 0, note: '' });
    } catch (e) { setPayErr(e instanceof Error ? e.message : String(e)); } finally { setPaySaving(false); }
  };
  const cancelPayment = async (p: PersonalPayment) => {
    if (!confirm(`${fmtDate(p.date)} tarihli ${tl(p.amount)} ödeme iptal edilsin mi? (Kalan borca geri eklenir)`)) return;
    try { await cancelPersonalPayment(p.id); setPayments(l => (l || []).map(x => (x.id === p.id ? { ...x, cancelledAt: new Date().toISOString() } : x))); }
    catch (e) { setPayErr(e instanceof Error ? e.message : String(e)); }
  };
  const [showCancelled, setShowCancelled] = useState(false);
  // PDF'e şahsi harcama girmez
  const printable = useMemo(() => (isCollection ? filtered : companyExpenses(filtered as Expense[])), [filtered, isCollection]);
  const markPaid = (e: Expense) => {
    if (e.personalPaidAt && !confirm(`${fmtDate(e.personalPaidAt)} tarihli "Ödendi" işareti kaldırılsın mı?`)) return;
    onSave({ ...e, personalPaidAt: e.personalPaidAt ? undefined : todayStr, updatedAt: new Date().toISOString() });
  };
  const personalTag = (e: Expense | null, cls = '') => e?.personal ? (
    <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 ${cls}`}>Şahsi</span>
  ) : null;
  const paidBtn = (e: Expense | null, cls: string) => e?.personal ? (
    <button type="button" onClick={ev => { ev.stopPropagation(); markPaid(e); }} disabled={canNew === false}
      title={e.personalPaidAt ? 'Şirkete ödendi (geri almak için dokunun)' : 'Şirkete ödediğinizde işaretleyin'}
      className={`${cls} gap-1 text-xs font-bold disabled:opacity-60 ${e.personalPaidAt ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'bg-amber-50 text-amber-800 hover:bg-amber-100'}`}>
      {e.personalPaidAt ? `Ödendi · ${fmtDate(e.personalPaidAt).slice(0, 5)}` : 'Ödendi işaretle'}
    </button>
  ) : null;
  const hasFilters = dueView || !!(search || dateFrom || dateTo || methodFilter !== 'all' || categoryFilter !== 'all' || regionFilter !== 'all' || currencyFilter !== 'all' || dueFilter !== 'all');
  // Hızlı tarih aralığı (ör. seyahat dönüşü muhasebeye gönderilecek harcamalar)
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const setRange = (from: string, to: string) => { setDateFrom(from); setDateTo(to); setLimit(dueView ? 200 : LIST_PAGE); };
  const presets = useMemo((): [string, string, string][] => {
    const d = new Date();
    const mon = new Date(d); mon.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const f7 = new Date(d); f7.setDate(d.getDate() - 6);
    return [
      ['Bu hafta', iso(mon), iso(d)],
      ['Son 7 gün', iso(f7), iso(d)],
      ['Bu ay', iso(new Date(d.getFullYear(), d.getMonth(), 1)), iso(d)],
      ['Geçen ay', iso(new Date(d.getFullYear(), d.getMonth() - 1, 1)), iso(new Date(d.getFullYear(), d.getMonth(), 0))],
    ];
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Vade takvimi kısayolları (ileriye dönük)
  const duePresets = useMemo((): [string, string, string][] => {
    const d = new Date();
    const tm = new Date(d); tm.setDate(d.getDate() + 1);
    const sun = new Date(d); sun.setDate(d.getDate() + (7 - d.getDay()) % 7);
    return [
      ['Bugün', iso(d), iso(d)],
      ['Yarın', iso(tm), iso(tm)],
      ['Bu hafta', iso(d), iso(sun)],
      ['Bu ay', iso(d), iso(new Date(d.getFullYear(), d.getMonth() + 1, 0))],
      ['Gelecek ay', iso(new Date(d.getFullYear(), d.getMonth() + 1, 1)), iso(new Date(d.getFullYear(), d.getMonth() + 2, 0))],
    ];
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Vade günlerine göre gruplar (en yakın gün üstte)
  const dueDays = useMemo(() => {
    if (!dueView) return [];
    const out: { day: string; items: Collection[]; totals: Record<Currency, number> }[] = [];
    for (const r of filtered.slice(0, limit) as Collection[]) {
      const last = out[out.length - 1];
      if (last && last.day === r.dueDate) last.items.push(r);
      else out.push({ day: r.dueDate!, items: [r], totals: { TRY: 0, USD: 0, EUR: 0 } });
      out[out.length - 1].totals[r.currency || 'TRY'] += r.amount || 0;
    }
    return out;
  }, [dueView, filtered, limit]);
  const dayName = (s: string) => { const [y, m, dd] = s.split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString('tr-TR', { weekday: 'long' }); };

  // Sayfa başlığındaki rakamlar filtreyi izlesin (tarih ön ayarının adı ya da aralık; tarihsiz filtrede "Süzülen")
  const viewCb = useRef(onViewChange);
  viewCb.current = onViewChange;
  const viewFiltering = dueView || scope === 'personal' || !!(deferredSearch.trim() || dateFrom || dateTo || methodFilter !== 'all' || categoryFilter !== 'all' || regionFilter !== 'all' || currencyFilter !== 'all' || dueFilter !== 'all');
  const trDay = (v: string) => v.split('-').reverse().slice(0, 2).join('.');
  const viewLabel = dueView
    ? `Vade ${dateFrom || dateTo ? (dateFrom === dateTo ? trDay(dateFrom) : `${dateFrom ? trDay(dateFrom) : '…'}–${dateTo ? trDay(dateTo) : '…'}`) : 'bugünden sonra'}`
    : presets.find(([, f, t]) => f === dateFrom && t === dateTo)?.[0]
    ?? (dateFrom || dateTo ? `${dateFrom ? trDay(dateFrom) : '…'}–${dateTo ? trDay(dateTo) : '…'}` : 'Süzülen');
  // "Yalnız şahsi"de üstteki şirket rakamları değişmez (şahsilerin kendi kutuları listede)
  useEffect(() => { viewCb.current?.(viewFiltering && scope !== 'personal' ? { records: filtered, label: viewLabel } : null); }, [filtered, viewFiltering, viewLabel, scope]);
  useEffect(() => () => viewCb.current?.(null), []);

  // PDF'te "Harcamayı yapan" (cihazda hatırlanır)
  const [spender, setSpenderState] = useState(() => { try { return localStorage.getItem('enyap-expense-spender') ?? 'Emre KARAKAYA'; } catch { return 'Emre KARAKAYA'; } });
  const setSpender = (v: string) => { setSpenderState(v); try { localStorage.setItem('enyap-expense-spender', v); } catch { /* */ } };
  // Listelenen kayıtların PDF dökümü (muhasebeye göndermek için): tarih sırasıyla, kategori/ödeme özetli
  const report = useReportSender();
  const printDoc = useMemo<PrintDoc>(() => {
    const rows = dueView ? filtered : [...printable].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
    if (dueView) {
      const period = dateFrom || dateTo ? `Vade ${dateFrom ? fmtDate(dateFrom) : '…'} – ${dateTo ? fmtDate(dateTo) : '…'}` : `Vade ${fmtDate(todayStr)} ve sonrası`;
      return {
        title: 'Çek / Senet Vade Listesi', period, hideFooter: true,
        fileName: `Cek vadeleri ${dateFrom || dateTo ? rangeName(dateFrom && fmtDate(dateFrom), dateTo && fmtDate(dateTo)) : rangeName(fmtDate(todayStr), '')}`,
        sections: [{
          heading: 'Vadesine göre', compact: true,
          columns: [{ label: 'Vade', width: 64, nowrap: true }, { label: 'Firma', width: 270, clip: true }, { label: 'Ödeme', width: 56, clip: true }, { label: 'Banka / No', width: 162, clip: true }, { label: 'Alım', width: 64, nowrap: true }, { label: 'Tutar', align: 'right' as const }],
          rows: rows.map(r => { const c = r as Collection; return [fmtDate(c.dueDate), c.customerName, c.method, [c.bankName, c.checkNo].filter(Boolean).join(' · '), fmtDate(c.date), money(c.amount, c.currency)]; }),
          foot: ['Toplam', '', '', '', `${rows.length} kayıt`, totalsText(filteredTotals)],
        }],
      };
    }
    const period = dateFrom || dateTo ? `${dateFrom ? fmtDate(dateFrom) : '…'} – ${dateTo ? fmtDate(dateTo) : '…'}` : 'Tüm kayıtlar';
    const tot = totalsText(filteredTotals);
    const detail = isCollection
      ? {
          heading: 'Tahsilat Listesi', compact: true,
          columns: [{ label: 'Tarih', width: 64, nowrap: true }, { label: 'Firma', width: 236, clip: true }, { label: 'Ödeme', width: 58, clip: true }, { label: 'Vade', width: 64, nowrap: true }, { label: 'Banka', width: 118, clip: true }, { label: 'Çek No', width: 70, clip: true }, { label: 'Tutar', width: 92, align: 'right' as const }],
          rows: rows.map(r => { const c = r as Collection; return [fmtDate(c.date), c.customerName, c.method, c.dueDate ? fmtDate(c.dueDate) : '', c.bankName || '', c.checkNo || '', money(c.amount, c.currency)]; }),
          foot: ['Toplam', '', '', '', '', `${rows.length} kayıt`, tot],
        }
      : {
          heading: 'Harcama Listesi', compact: true,
          columns: [{ label: 'Tarih', width: 72, nowrap: true }, { label: 'Kategori', width: 124, clip: true }, { label: 'Şehir', width: 130, clip: true }, { label: 'Ödeme', width: 128, clip: true }, { label: 'Açıklama', width: 138, clip: true }, { label: 'Tutar', width: 100, align: 'right' as const }],
          rows: rows.map(r => { const e = r as Expense; return [fmtDate(e.date), e.category, e.region || '', e.method, e.description || '', money(e.amount, e.currency)]; }),
          foot: ['Toplam', '', '', '', `${rows.length} kayıt`, tot],
        };
    return {
      title: isCollection ? 'Tahsilat Dökümü' : 'Harcama Dökümü',
      period,
      fileName: `${isCollection ? 'Tahsilatlar' : 'Harcamalar'} ${dateFrom || dateTo ? rangeName(dateFrom && fmtDate(dateFrom), dateTo && fmtDate(dateTo)) : 'Tüm kayıtlar'}`,
      hideFooter: true,
      sections: [
        detail,
      ],
    };
  }, [filtered, printable, filteredTotals, dateFrom, dateTo, search, isCollection, spender, dueView, todayStr]);

  const resetFilters = () => {
    setSearch(''); setDateFrom(''); setDateTo(''); setMethodFilter('all'); setCategoryFilter('all');
    setRegionFilter('all'); setCurrencyFilter('all'); setDueFilter('all'); setScope('company'); setLimit(LIST_PAGE);
  };
  const changed = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); setLimit(LIST_PAGE); };

  const openNew = () => {
    const now = new Date().toISOString();
    const base = {
      id: `${isCollection ? 'thl' : 'hrc'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      date: todayStr,
      amount: 0,
      currency: 'TRY' as Currency,
      method: methods[0],
      description: '',
      createdBy: currentRole,
      createdAt: now,
      updatedAt: now,
    };
    setEditing(isCollection
      ? { ...base, customerName: '' } as Collection
      : { ...base, category: '' } as Expense);
  };

  useEffect(() => {
    if (startNew) { openNew(); onStartNewHandled?.(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startNew]);

  const handleDelete = (r: LedgerRecord) => {
    if (confirm(`${fmtDate(r.date)} tarihli ${money(r.amount, r.currency)} ${t.one.toLocaleLowerCase('tr')} kaydı silinsin mi?`)) onDelete(r.id);
  };


  // Aynı firmadan aynı gün alınan tahsilatlar (ör. 4 çek) tek satırda toplanır; dokununca parçalar açılır
  const [merge, setMerge] = useState(() => { try { return localStorage.getItem('enyap-ledger-merge') !== '0'; } catch { return true; } });
  const toggleMerge = () => setMerge(m => { try { localStorage.setItem('enyap-ledger-merge', m ? '0' : '1'); } catch { /* */ } return !m; });
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const groups = useMemo(() => {
    const out: { key: string; items: LedgerRecord[] }[] = [];
    const idx = new Map<string, number>();
    for (const r of filtered.slice(0, limit)) {
      const key = isCollection ? `${fold(partyOf(r) || '')}|${r.date}|${r.currency}` : r.id;
      const at = idx.get(key);
      if (at === undefined) { idx.set(key, out.length); out.push({ key, items: [r] }); }
      else out[at].items.push(r);
    }
    return out;
  }, [filtered, limit, isCollection]);
  const toggleGroup = (k: string) => setOpenGroups(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const groupInfo = (g: { items: LedgerRecord[] }) => {
    const first = g.items[0] as Collection;
    const total = g.items.reduce((t, r) => t + r.amount, 0);
    const methods = [...new Set(g.items.map(r => r.method).filter(Boolean))].join(', ');
    const dues = g.items.map(r => (r as Collection).dueDate).filter(Boolean).sort() as string[];
    return { first, total, methods, dues };
  };
  const mobileItem = (r: LedgerRecord) => {
            const c = isCollectionRec(r) ? r : null;
            const e = c ? null : (r as Expense);
            const overdue = !!c?.dueDate && c.dueDate < todayStr;
            const detail = c
              ? [c.method, c.bankName, c.checkNo ? `No ${c.checkNo}` : ''].filter(Boolean).join(' · ')
              : [e?.region, r.method].filter(Boolean).join(' · ');
            return (
              <div key={r.id} className="p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 text-sm leading-snug">{partyOf(r) || '-'}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{fmtDate(r.date)}{c?.city ? ` · ${c.city}` : ''}</div>
                  </div>
                  <div className={`font-black text-sm tabular-nums whitespace-nowrap ${e?.personal ? 'text-amber-800' : 'text-slate-900'}`}>{money(r.amount, r.currency)}</div>
                </div>
                {detail && <div className="text-xs text-slate-600 mt-1">{detail}</div>}
                {r.description && <div className="text-xs text-slate-500 mt-0.5 line-clamp-2">{r.description}</div>}
                <div className="mt-2 flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {personalTag(e)}
                    {c?.dueDate && (
                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${overdue ? 'bg-slate-100 text-slate-500' : 'bg-brand-50 text-brand-700'}`}>
                        Vade {fmtDate(c.dueDate)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {receiptBtn(r, 'inline-flex items-center px-2 py-1.5 rounded-md border border-slate-200')}
                    {paidBtn(e, 'inline-flex items-center px-2 py-1.5 rounded-md border border-slate-200')}
                    <button onClick={() => setEditing(r)} title="Düzenle" className="p-1.5 rounded-md bg-slate-50 text-slate-600 border border-slate-200"><Pencil className="w-4 h-4" /></button>
                    <button onClick={() => handleDelete(r)} title="Sil" className="p-1.5 rounded-md bg-slate-50 text-slate-500 border border-slate-200"><Trash2 className="w-4 h-4" /></button>
                  </div>
                </div>
              </div>
            );
          };
  const tableRow = (r: LedgerRecord) => {
                const c = isCollectionRec(r) ? r : null;
                const e = c ? null : (r as Expense);
                const overdue = !!c?.dueDate && c.dueDate < todayStr;
                return (
                  <tr key={r.id} className="hover:bg-slate-50 align-top">
                    <td className="hidden xl:table-cell py-3 px-3 pl-5 whitespace-nowrap font-semibold text-[#173F73] tabular-nums">{fmtDate(r.date)}</td>
                    <td className={`py-2.5 px-3 min-w-[140px]${c ? '' : ' w-[40%]'}`}>
                      <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">{partyOf(r) || '-'}{personalTag(e)}</div>
                      <div className="text-xs text-slate-500"><span className="xl:hidden tabular-nums">{fmtDate(r.date)}{c?.city ? ' · ' : ''}</span>{c?.city}</div>
                      {r.description && (c
                        ? <div className="xl:hidden text-xs text-slate-500 line-clamp-1 max-w-[16rem]" title={r.description}>{r.description}</div>
                        : <div className="mt-0.5 text-xs text-slate-600 line-clamp-2" title={r.description}>{r.description}</div>)}
                    </td>
                    {c ? (
                      <td className="py-2.5 px-3">
                        <div className="text-slate-800 whitespace-nowrap">{c.method || '-'}</div>
                        {c.bankName && <div className="text-xs text-slate-500">{c.bankName}</div>}
                        {(c.bankBranch || c.checkNo) && (
                          <div className="text-xs text-slate-500">
                            {[c.bankBranch, c.checkNo ? `No ${c.checkNo}` : ''].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>
                    ) : (
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">{e?.region || '-'}</td>
                    )}
                    {c ? (
                      <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                        {c.dueDate ? (
                          <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${overdue ? 'bg-slate-100 text-slate-500' : 'bg-brand-50 text-brand-700'}`}>
                            {fmtDate(c.dueDate)}
                          </span>
                        ) : <span className="text-slate-500">-</span>}
                      </td>
                    ) : (
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{r.method || '-'}</td>
                    )}
                    {c && <td className="hidden xl:table-cell py-2.5 px-3 text-slate-600 max-w-[260px] truncate" title={r.description || ''}>{r.description || '-'}</td>}
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className={`font-black tabular-nums ${e?.personal ? 'text-amber-800' : 'text-slate-900'}`}>{money(r.amount, r.currency)}</div>
                      {receiptBtn(r, 'mt-1 px-2.5 h-8 inline-flex items-center justify-center rounded-lg')}
                      {paidBtn(e, 'mt-1 px-2.5 h-8 inline-flex items-center justify-center rounded-lg')}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => setEditing(r)} title="Düzenle" className="w-9 h-8 inline-flex items-center justify-center rounded-lg bg-brand-50 text-brand-600 hover:bg-brand-100">
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button onClick={() => handleDelete(r)} title="Sil" className="w-9 h-8 inline-flex items-center justify-center rounded-lg bg-slate-50 text-slate-500 hover:text-rose-600 hover:bg-rose-50">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              };
  const mobileGroup = (g: { key: string; items: LedgerRecord[] }) => {
    const { first, total, methods, dues } = groupInfo(g);
    const open = openGroups.has(g.key);
    return (
      <div key={g.key} className={open ? 'bg-slate-50/60' : ''}>
        <div role="button" tabIndex={0} onClick={() => toggleGroup(g.key)} className="w-full text-left p-3 cursor-pointer">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="font-bold text-slate-900 text-sm leading-snug">{partyOf(first) || '-'}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">{fmtDate(first.date)}{first.city ? ` · ${first.city}` : ''}</div>
            </div>
            <div className="text-right">
              <div className="font-black text-slate-900 text-sm tabular-nums whitespace-nowrap">{money(total, first.currency)}</div>
              <div className="text-[11px] font-bold text-brand-700">{g.items.length} parça {open ? '▲' : '▼'}</div>
            </div>
          </div>
          <div className="text-xs text-slate-600 mt-1 flex items-center justify-between gap-2"><span>{methods}{dues.length ? ` · vade ${fmtDate(dues[0])}${dues.length > 1 ? ` – ${fmtDate(dues[dues.length - 1])}` : ''}` : ''}</span>{receiptBtn(g.items.find(x => x.method !== IADE) ?? first, 'inline-flex items-center px-2 py-1.5 rounded-md border border-slate-200 shrink-0')}</div>
        </div>
        {open && <div className="border-t border-dashed border-slate-200 divide-y divide-slate-100 pl-3">{g.items.map(mobileItem)}</div>}
      </div>
    );
  };
  const tableGroup = (g: { key: string; items: LedgerRecord[] }) => {
    const { first, total, methods, dues } = groupInfo(g);
    const open = openGroups.has(g.key);
    return (
      <React.Fragment key={g.key}>
        <tr onClick={() => toggleGroup(g.key)} className="hover:bg-slate-50 cursor-pointer align-top bg-white">
          <td className="hidden xl:table-cell py-2.5 px-3 pl-5 whitespace-nowrap font-semibold text-[#173F73] tabular-nums">{fmtDate(first.date)}</td>
          <td className="py-2.5 px-3 min-w-[140px]">
            <div className="font-semibold text-slate-900">{partyOf(first) || '-'}</div>
            <div className="text-xs text-slate-500"><span className="xl:hidden tabular-nums">{fmtDate(first.date)}{first.city ? ' · ' : ''}</span>{first.city}</div>
            <div className="xl:hidden text-xs font-bold text-brand-700">{g.items.length} parça {open ? '▲' : '▼'}</div>
          </td>
          <td className="py-2.5 px-3 whitespace-nowrap text-slate-800">{methods || '-'}</td>
          <td className="py-2.5 px-3 text-xs text-slate-600 tabular-nums">{dues.length ? <span className="whitespace-nowrap">{dueRange(dues[0], dues[dues.length - 1])}</span> : '-'}</td>
          <td className="hidden xl:table-cell py-2.5 px-3 text-xs font-bold text-brand-700">{g.items.length} parça {open ? '▲' : '▼'}</td>
          <td className="py-2.5 px-3 text-right whitespace-nowrap">
            <div className="font-black text-slate-900 tabular-nums">{money(total, first.currency)}</div>
            {receiptBtn(g.items.find(x => x.method !== IADE) ?? first, 'mt-1 px-2.5 h-8 inline-flex items-center justify-center rounded-lg')}
          </td>
          <td />
        </tr>
        {open && g.items.map(tableRow)}
      </React.Fragment>
    );
  };

  const colCount = isCollection ? 7 : 6;

  return (
    <div className="space-y-4">
      {isCollection && (
        <div className="inline-flex p-1 rounded-2xl bg-white border border-slate-200 shadow-sm">
          {([['list', 'Tüm tahsilatlar'], ['due', 'Çek vade takvimi']] as const).map(([v, label]) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => { setView(v); setDateFrom(''); setDateTo(''); setLimit(v === 'due' ? 200 : LIST_PAGE); }}
              className={`h-9 px-4 rounded-xl text-sm font-bold ${view === v ? 'bg-[#0b2a4c] text-white' : 'text-slate-600 hover:text-slate-900'}`}>{label}</button>
          ))}
        </div>
      )}
      {!isCollection && (
        <div className="grid grid-cols-2 sm:inline-flex p-1 rounded-2xl bg-white border border-slate-200 shadow-sm">
          {([['company', 'Şirket'], ['personal', 'Şahsi']] as const).map(([v, label]) => (
            <button key={v} type="button" role="tab" aria-selected={scope === v} onClick={() => { setScope(v); setLimit(LIST_PAGE); }}
              className={`h-9 px-4 rounded-xl text-sm font-bold whitespace-nowrap ${scope === v ? (v === 'personal' ? 'bg-amber-600 text-white' : 'bg-[#0b2a4c] text-white') : 'text-slate-600 hover:text-slate-900'}`}>
              {label}<span className="hidden sm:inline">{v === 'company' ? ' harcamaları' : ' harcamalar'}</span>{v === 'personal' && personalSum?.open != null && personalSum.open > 0.009 && <span className={`ml-1.5 text-[11px] px-1.5 py-0.5 rounded-full ${scope === v ? 'bg-white/20' : 'bg-amber-100 text-amber-800'}`}>{trMoney(personalSum.open)}</span>}
            </button>
          ))}
        </div>
      )}
      {dueView && (
        <div className={`${listCard} p-3 sm:p-4 flex flex-col xl:flex-row xl:items-center gap-2 sm:gap-3`}>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 [&>div]:flex-1 [&>div]:min-w-0 sm:[&>div]:flex-none sm:[&>div]:w-40">
            <span className="font-bold text-slate-700 whitespace-nowrap">Vade günü:</span>
            <DateInput value={dateFrom} onChange={v => { changed(setDateFrom)(v); setDateTo(v); }} className={`${ctrl} w-full`} />
            <span>-</span>
            <DateInput value={dateTo} onChange={v => changed(setDateTo)(v)} className={`${ctrl} w-full`} />
          </div>
          <div className="flex flex-wrap items-center gap-1 min-w-0">
            {duePresets.map(([label, f, t]) => (
              <button key={label} type="button" onClick={() => setRange(f, t)} className={`h-8 px-3.5 rounded-full border text-xs font-bold ${dateFrom === f && dateTo === t ? 'border-brand-400 bg-brand-50 text-brand-700' : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 hover:text-brand-700'}`}>{label}</button>
            ))}
            <button type="button" onClick={() => setRange('', '')} className={`h-8 px-3.5 rounded-full border text-xs font-bold ${!dateFrom && !dateTo ? 'border-brand-400 bg-brand-50 text-brand-700' : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 hover:text-brand-700'}`}>Tüm gelecek</button>
          </div>
        </div>
      )}
      {/* Şahsi harcamalar: toplam, şirkete ödenen, kalan borç + ödeme girişi */}
      {scope === 'personal' && !isCollection && (
        <div className={`${listCard} p-3 sm:p-4 space-y-3`}>
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 sm:p-3 min-w-0">
              <div className="text-[11px] font-bold text-slate-500 uppercase">Şahsi toplam</div>
              <div className="font-black text-slate-900 tabular-nums text-sm sm:text-lg break-words">{tl(personalSum?.total || 0)}</div>
              <div className="text-[11px] text-slate-500">{personalSum?.count || 0} harcama</div>
            </div>
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5 sm:p-3 min-w-0">
              <div className="text-[11px] font-bold text-emerald-700 uppercase">Şirkete ödenen</div>
              <div className="font-black text-emerald-800 tabular-nums text-sm sm:text-lg break-words">{payments ? tl(personalSum?.paid || 0) : '…'}</div>
              <div className="text-[11px] text-emerald-700">{[personalSum?.markedCount ? `${personalSum.markedCount} kayıt ödendi` : '', personalSum?.payCount ? `${personalSum.payCount} ödeme` : ''].filter(Boolean).join(' + ') || '—'}</div>
            </div>
            <div className={`rounded-xl border p-2.5 sm:p-3 min-w-0 ${(personalSum?.open || 0) < 0 ? 'bg-sky-50 border-sky-200' : 'bg-amber-50 border-amber-200'}`}>
              <div className={`text-[11px] font-bold uppercase ${(personalSum?.open || 0) < 0 ? 'text-sky-800' : 'text-amber-800'}`}>{(personalSum?.open || 0) < 0 ? 'Fazla ödeme' : 'Kalan borç'}</div>
              <div className={`font-black tabular-nums text-sm sm:text-lg break-words ${(personalSum?.open || 0) < 0 ? 'text-sky-900' : 'text-amber-900'}`}>{payments ? tl(Math.abs(personalSum?.open || 0)) : '…'}</div>
              <div className="text-[11px] text-amber-800">{payments ? 'şirkete' : payErr ? 'ödemeler alınamadı' : 'ödemeler yükleniyor…'}</div>
            </div>
          </div>
          {personalSum?.other && <p className="text-[11px] text-slate-500">Döviz şahsi harcamalar bu toplamlara girmez (yalnız TL).</p>}

          {canNew !== false && (
            <form onSubmit={addPayment} className="rounded-xl border border-slate-200 p-3 grid grid-cols-2 sm:flex sm:items-end gap-2">
              <div className="col-span-2 sm:col-span-1 sm:w-auto text-sm font-black text-[#173F73] sm:self-center sm:mr-1">Şirkete ödeme gir</div>
              <label className="block sm:w-40"><span className="block text-[11px] font-bold text-slate-600 mb-1">Tarih</span>
                <DateInput value={payForm.date} onChange={v => setPayForm(f => ({ ...f, date: v }))} className={`${ctrl} w-full h-10`} /></label>
              <label className="block sm:w-40"><span className="block text-[11px] font-bold text-slate-600 mb-1">Tutar (TL)</span>
                <DecimalInput placeholder="0,00" value={payForm.amount || 0} onValueChange={v => setPayForm(f => ({ ...f, amount: v }))} className={`${ctrl} w-full h-10 tabular-nums text-right`} /></label>
              <label className="block col-span-2 sm:flex-1 min-w-0"><span className="block text-[11px] font-bold text-slate-600 mb-1">Not</span>
                <input value={payForm.note} onChange={e => setPayForm(f => ({ ...f, note: e.target.value }))} placeholder="Örn: havale, maaştan kesinti" className={`${ctrl} w-full h-10`} /></label>
              <button type="submit" disabled={paySaving || !payments} className="col-span-2 sm:col-span-1 h-10 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold disabled:opacity-60 inline-flex items-center justify-center gap-1.5">
                {paySaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Ödeme ekle
              </button>
            </form>
          )}
          {payErr && <p className="text-xs font-bold text-red-600">{payErr}</p>}

          {!!payments?.length && (
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="text-xs font-bold text-slate-600 uppercase">Ödemeler</div>
                {payments.some(p => p.cancelledAt) && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-500"><input type="checkbox" checked={showCancelled} onChange={e => setShowCancelled(e.target.checked)} /> İptalleri göster</label>
                )}
              </div>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
                {payments.filter(p => showCancelled || !p.cancelledAt).map(p => (
                  <div key={p.id} className={`flex items-center gap-3 px-3 py-2 text-sm ${p.cancelledAt ? 'bg-slate-50 text-slate-400 line-through' : ''}`}>
                    <span className="tabular-nums font-semibold text-[#173F73] w-24 shrink-0">{fmtDate(p.date)}</span>
                    <span className="flex-1 min-w-0 text-slate-600 break-words">{p.note || '—'}{p.by ? <span className="text-slate-400"> · {p.by}</span> : null}</span>
                    <b className="tabular-nums text-emerald-700 whitespace-nowrap">{tl(p.amount)}</b>
                    {!p.cancelledAt && canNew !== false && (
                      <button type="button" onClick={() => cancelPayment(p)} title="Ödemeyi iptal et" className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"><X className="w-4 h-4" /></button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {scope === 'company' && personalSum?.open != null && personalSum.open > 0.009 && (
        <button type="button" onClick={() => { setScope('personal'); setLimit(LIST_PAGE); }}
          className="w-full sm:w-auto flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900 hover:bg-amber-100 text-left">
          <span className="font-bold whitespace-nowrap">Şahsi harcama borcu:</span> <b className="tabular-nums whitespace-nowrap">{tl(personalSum.open)}</b>
          <span className="text-amber-800 whitespace-nowrap">· göster ›</span>
        </button>
      )}

      {/* Filtreler */}
      <FilterBar className={`${listCard} p-3 sm:p-4 flex flex-col gap-3`}
        active={(methodFilter !== 'all' ? 1 : 0) + (dueFilter !== 'all' ? 1 : 0) + (currencyFilter !== 'all' ? 1 : 0) + (dateFrom || dateTo ? 1 : 0)}
        search={<><SearchBox value={search} onChange={v => changed(setSearch)(v)} placeholder={isCollection ? 'Müşteri, banka, çek no ara...' : 'Kategori, şehir, açıklama ara...'} className="flex-1" />{canNew && <NewButton label={`Yeni ${t.one}`} onClick={() => openNew()} />}</>}>
        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:flex-wrap [&>select]:w-full sm:[&>select]:w-auto [&>select]:min-w-0 sm:[&>select]:min-w-[190px] sm:[&>select]:flex-1 [&>select]:h-10 [&>select]:rounded-xl">
          {isCollection && !dueView && (
            <select value={methodFilter} onChange={e => changed(setMethodFilter)(e.target.value)} className={ctrl}>
              <option value="all">Tüm Ödeme Şekilleri</option>
              <option value={CEK_SENET}>Çek + Senet</option>
              {methods.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          )}
          {isCollection && !dueView && (
            <select value={dueFilter} onChange={e => changed(setDueFilter)(e.target.value as typeof dueFilter)} className={ctrl}>
              <option value="all">Tüm Vadeler</option>
              <option value="upcoming">Vadesi Gelmemiş</option>
              <option value="past">Vadesi Geçmiş</option>
            </select>
          )}
          {!dueView && <select value={sortMode} onChange={e => setSortMode(e.target.value as 'added' | 'date')} className={ctrl} aria-label="Sıralama">
            <option value="added">Son eklenen en üstte</option>
            <option value="date">{isCollection ? 'Alım tarihi: yeni → eski' : 'Tarih: yeniden eskiye'}</option>
          </select>}
          {isCollection && (
            <select value={currencyFilter} onChange={e => changed(setCurrencyFilter)(e.target.value)} className={ctrl}>
              <option value="all">Tüm Para Birimleri</option>
              {CURRENCIES.map(c => <option key={c} value={c}>{CURRENCY_LABEL[c]}</option>)}
            </select>
          )}
          {!isCollection && (
            <input value={spender} onChange={e => setSpender(e.target.value)} placeholder="Harcamayı yapan (PDF'te yazar)"
              title="PDF'te 'Harcamayı Yapan' olarak yazılır" className={`${ctrl} col-span-2 h-10 rounded-xl sm:flex-1 min-w-0`} />
          )}
          {!dueView && <>
            <div className="hidden sm:block basis-full h-0" />
            <div className="col-span-2 flex items-center gap-1 text-xs text-slate-500 [&>div]:flex-1 [&>div]:min-w-0 sm:[&>div]:flex-none sm:[&>div]:w-36">
              <DateInput value={dateFrom} onChange={v => changed(setDateFrom)(v)} className={`${ctrl} w-full`} />
              <span>-</span>
              <DateInput value={dateTo} onChange={v => changed(setDateTo)(v)} className={`${ctrl} w-full`} />
            </div>
            <div className="col-span-2 sm:col-span-1 flex flex-wrap items-center gap-1">
              {presets.map(([label, f, t]) => (
                <button key={label} type="button" onClick={() => setRange(f, t)} className="h-8 px-3.5 rounded-full border border-slate-200 bg-white text-xs font-bold text-slate-600 hover:border-brand-300 hover:text-brand-700">{label}</button>
              ))}
            </div>
          </>}
          {hasFilters && (
            <button onClick={resetFilters} className="px-2 py-2 rounded-lg border border-slate-200 sm:border-0 text-xs font-bold text-slate-500 hover:text-slate-800 sm:underline">Filtreleri temizle</button>
          )}
        </div>
      </FilterBar>

      {/* Liste üstü: listedeki kayıtların toplamı ve birleştirme seçeneği */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        {hasFilters && scope !== 'personal' && (
          <div className="text-sm text-slate-600">
            Filtrelenen: <b className="text-slate-900 tabular-nums">{totalsText(filteredTotals)}</b>
            <span className="text-slate-500"> · {printable.length} kayıt</span>
          </div>
        )}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
          {isCollection && !dueView && (
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600">
              <input type="checkbox" checked={merge} onChange={toggleMerge} />
              Aynı gün aynı firmayı birleştir
            </label>
          )}
              {scope !== 'personal' && <button type="button" onClick={() => report.open(printDoc)} disabled={!printable.length || report.busy}
                title="Listelenen kayıtların PDF'ini gör, sonra gönder / indir"
                className="h-9 flex items-center justify-center gap-1.5 px-4 rounded-xl border border-brand-200 bg-white text-brand-700 text-xs sm:text-sm font-bold hover:bg-brand-50 disabled:opacity-40">
                {report.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} {report.busy ? 'Hazırlanıyor…' : `PDF Gönder (${printable.length})`}
              </button>}
              {report.msg && <p className="w-full text-xs text-slate-600">{report.msg}</p>}
        </div>
      </div>

      {/* Çek vade takvimi: her vade günü bir başlık, altında o gün ödemesi olan firmalar */}
      {dueView && (
        <div className={`${listCard} overflow-hidden`}>
          {dueDays.length === 0 && <p className="py-10 text-center text-sm text-slate-500">Bu aralıkta vadesi gelen çek/senet yok.</p>}
          {dueDays.map(g => (
            <div key={g.day} className="border-b border-slate-100 last:border-0">
              <div className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 ${g.day === todayStr ? 'bg-amber-50' : 'bg-slate-50'}`}>
                <div className="font-black text-[#173F73]">
                  {fmtDate(g.day)} <span className="font-semibold text-slate-500 capitalize">· {dayName(g.day)}</span>
                  {g.day === todayStr && <span className="ml-2 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-200 text-amber-900">Bugün</span>}
                </div>
                <div className="text-sm text-slate-600"><b className="text-slate-900 tabular-nums">{totalsText(g.totals)}</b> · {g.items.length} kayıt</div>
              </div>
              <div className="divide-y divide-slate-100">
                {g.items.map(c => (
                  <button key={c.id} type="button" onClick={() => setEditing(c)} className="w-full text-left px-4 py-2.5 flex items-start justify-between gap-3 hover:bg-slate-50">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 text-sm leading-snug">{c.customerName || '-'}</div>
                      <div className="text-xs text-slate-500">{[c.method, c.bankName, c.checkNo ? `No ${c.checkNo}` : '', `alındı ${fmtDate(c.date)}`].filter(Boolean).join(' · ')}</div>
                    </div>
                    <div className="font-black text-slate-900 text-sm tabular-nums whitespace-nowrap">{money(c.amount, c.currency)}</div>
                  </button>
                ))}
              </div>
            </div>
          ))}
          {filtered.length > limit && (
            <div className="p-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>{limit} / {filtered.length} kayıt gösteriliyor</span>
              <button onClick={() => setLimit(n => n + 200)} className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-700">Daha fazla göster</button>
            </div>
          )}
        </div>
      )}

      {/* Liste */}
      {!dueView && <div className={`${listCard} overflow-hidden`}>
        {/* Telefon: kart görünümü */}
        <NarrowOnly from="lg"><div className="lg:hidden divide-y divide-slate-100">
          {filtered.length === 0 && (
            <p className="py-8 text-center text-sm text-slate-500">
              {scope === 'personal' && !records.some(r => (r as Expense).personal) ? 'Henüz şahsi işaretli harcama yok. Bir harcamayı kalemle açıp "Şahsi harcama" kutusunu işaretleyin; yeni harcamada kutu formun altında.' : records.length === 0 ? `Henüz ${t.one.toLocaleLowerCase('tr')} kaydı yok.` : 'Filtrelere uygun kayıt bulunamadı.'}
            </p>
          )}
          {groups.map(g => (g.items.length === 1 || !merge ? g.items.map(mobileItem) : mobileGroup(g)))}
        </div></NarrowOnly>
        <WideOnly from="lg"><div className="overflow-x-auto hidden lg:block">
          <table className="w-full text-left text-sm">
            <thead className={`${theadCls} text-[12px] font-bold text-slate-500`}>
              <tr>
                <th className="hidden xl:table-cell py-3 px-3 pl-5 whitespace-nowrap">Tarih</th>
                <th className="py-3 px-3">{t.party}</th>
                <th className="py-3 px-3 whitespace-nowrap">{isCollection ? 'Ödeme Şekli / Banka' : 'Şehir'}</th>
                {isCollection ? <th className="py-3 px-3 whitespace-nowrap">Vade</th> : <th className="py-3 px-3 whitespace-nowrap">Ödeme Şekli</th>}
                {isCollection && <th className="hidden xl:table-cell py-3 px-3">Açıklama</th>}
                <th className="py-3 px-3 text-right">Tutar</th>
                <th className="py-3 px-3 text-right">İşlemler</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {groups.map(g => (g.items.length === 1 || !merge ? g.items.map(tableRow) : tableGroup(g)))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={colCount} className="py-10 text-center text-slate-500 text-sm">
                    {scope === 'personal' && !records.some(r => (r as Expense).personal) ? 'Henüz şahsi işaretli harcama yok. Bir harcamayı kalemle açıp "Şahsi harcama" kutusunu işaretleyin; yeni harcamada kutu formun altında.' : records.length === 0 ? `Henüz ${t.one.toLocaleLowerCase('tr')} kaydı yok. üstteki "Yeni ${t.one}" ile başlayın.` : 'Filtrelere uygun kayıt bulunamadı.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div></WideOnly>
        {filtered.length > limit && (
          <div className="p-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span>{limit} / {filtered.length} kayıt gösteriliyor</span>
            <button onClick={() => setLimit(n => n + LIST_PAGE)} className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-700">
              Daha fazla göster
            </button>
          </div>
        )}
      </div>}

      {report.modal}
      {returnFor && (
        <ReturnFormModal no={returnFor.no} link={returnFor.link} customers={customers} quotes={quotes}
          userName={userName} currentRole={currentRole} canSign={canNew !== false}
          onIssued={(no, created, linkId) => {
            if (created) onLocalAdd?.(created);
            const id = created?.id || linkId;
            if (id) setIssuedNos(m => ({ ...m, [id]: no }));
          }}
          onClose={() => setReturnFor(null)} />
      )}
      {receiptFor && (
        <CollectionReceipt items={receiptFor} userName={userName} canSign={canNew !== false}
          knownNo={receiptFor.map(c => issuedNos[c.id]).find(Boolean)}
          onIssued={(no, ids) => setIssuedNos(m => { const n = { ...m }; ids.forEach(id => { n[id] = no; }); return n; })}
          onClose={() => setReceiptFor(null)} />
      )}
      {editing && isCollection && !records.some(r => r.id === editing.id) && (
        <MultiCollectionForm
          record={editing as Collection}
          methods={methods}
          customers={customers}
          branches={branches}
          onCancel={() => setEditing(null)}
          onSave={rec => { onSave(rec); setEditing(null); }}
        />
      )}
      {editing && !isCollection && !records.some(r => r.id === editing.id) && (
        <MultiExpenseForm
          record={editing as Expense}
          methods={methods}
          categories={categories}
          regions={regions}
          onCancel={() => setEditing(null)}
          onSave={rec => { onSave(rec); setEditing(null); }}
        />
      )}
      {editing && records.some(r => r.id === editing.id) && (
        <LedgerForm
          kind={kind}
          record={editing}
          title={records.some(r => r.id === editing.id) ? `${t.one} Düzenle` : `Yeni ${t.one}`}
          partyLabel={t.party}
          methods={methods}
          categories={categories}
          regions={regions}
          customers={customers}
          branches={branches}
          onCancel={() => setEditing(null)}
          onSave={rec => { onSave(rec); setEditing(null); }}
          onReceipt={isCollection && editing.method !== IADE ? () => { const r = editing; setEditing(null); openReceipt(r); } : undefined}
          receiptNo={isCollection ? ((editing as Collection).receiptNo || issuedNos[editing.id]) : undefined}
        />
      )}
    </div>
  );
};

const inputCls = 'w-full p-2 border border-slate-200 rounded-lg';
const Field: React.FC<{ label: string; className?: string; children: React.ReactNode }> = ({ label, className = '', children }) => (
  <label className={`block ${className}`}>
    <span className="block text-xs font-bold text-slate-700 mb-1">{label}</span>
    {children}
  </label>
);

const LedgerForm: React.FC<{
  kind: Kind;
  record: LedgerRecord;
  title: string;
  partyLabel: string;
  methods: string[];
  categories: string[];
  regions: string[];
  customers: Customer[];
  branches: { bank: string; branch: string }[];
  onCancel: () => void;
  onSave: (r: LedgerRecord) => void;
  /** Tahsilat makbuzunu aç (kayıtlı tahsilatta) */
  onReceipt?: () => void;
  receiptNo?: string;
}> = ({ kind, record, title, partyLabel, methods, categories, customers, branches, onCancel, onSave, onReceipt, receiptNo }) => {
  const [form, setForm] = useState<LedgerRecord>(record);
  const isCollection = kind === 'collections';
  const col = form as Collection;
  const exp = form as Expense;
  const set = (patch: Partial<Collection & Expense>) => setForm(f => ({ ...f, ...patch } as LedgerRecord));
  const hasDue = isCollection && HAS_DUE.includes(form.method);
  const trimOrUndef = (v?: string) => (v && v.trim() ? v.trim() : undefined);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!(form.amount > 0)) return;
    const common = { description: trimOrUndef(form.description), updatedAt: new Date().toISOString() };
    onSave(isCollection
      ? {
          ...col, ...common,
          customerName: col.customerName.trim(),
          city: trimOrUndef(col.city),
          bankName: hasDue ? trimOrUndef(col.bankName) : undefined,
          bankBranch: hasDue ? trimOrUndef(col.bankBranch) : undefined,
          checkNo: hasDue ? trimOrUndef(col.checkNo) : undefined,
          accountNo: col.method === 'Çek' ? trimOrUndef(col.accountNo) : undefined,
          drawer: hasDue ? trimOrUndef(col.drawer) : undefined,
          dueDate: hasDue ? trimOrUndef(col.dueDate) : undefined,
        }
      : { ...exp, ...common, category: exp.category.trim(), region: trimOrUndef(exp.region), personal: exp.personal || undefined, personalPaidAt: exp.personal ? trimOrUndef(exp.personalPaidAt) : undefined });
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onCancel}>
      <form onSubmit={submit} onClick={e => e.stopPropagation()}
        className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-[#0B2343] to-[#006DBB] text-white flex items-center justify-between">
          <h3 className="font-black text-lg tracking-tight">{title}</h3>
          <button type="button" onClick={onCancel} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-4 space-y-3 overflow-y-auto text-sm">
          <LastEdit by={record.updatedBy} at={record.updatedAt} />
          {onReceipt && (
            <button type="button" onClick={onReceipt}
              className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-xl font-bold text-sm border ${receiptNo ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100' : 'bg-brand-50 border-brand-200 text-brand-700 hover:bg-brand-100'}`}>
              <ReceiptText className="w-4 h-4" /> {receiptNo ? `Tahsilat makbuzu · ${receiptNo}` : 'Tahsilat makbuzu ver'}
            </button>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tarih *">
              <DateInput required value={form.date} onChange={v => set({ date: v })} className={inputCls} />
            </Field>
            <Field label="Ödeme Şekli">
              <ChoiceInput value={form.method} options={opts(methods)} onChange={v => set({ method: v })} className={`${inputCls} bg-white`} title="Ödeme şekli (harf yazın)" />
            </Field>
          </div>

          {isCollection ? (
            <div className="grid grid-cols-3 gap-3">
              <Field label={`${partyLabel} *`} className="col-span-2">
                <SuggestInput<Customer>
                  required
                  placeholder="Yazın, Enter / Tab ile seçin..."
                  value={col.customerName}
                  onChange={text => {
                    const match = findCustomer(customers, text);
                    set({ customerName: text, ...(match?.city && !col.city ? { city: match.city } : {}) });
                  }}
                  onPick={c => set({ customerName: c.name, ...(c.city ? { city: c.city } : {}) })}
                  suggestions={suggest(customers, col.customerName, c => c.name)}
                  getKey={c => c.id}
                  inputClassName={inputCls}
                  renderItem={c => (
                    <span className="flex items-center justify-between gap-2 text-sm">
                      <span className="font-semibold text-slate-800 break-words leading-snug">{c.name}</span>
                      <span className="text-xs text-slate-500 shrink-0">{c.city}</span>
                    </span>
                  )}
                />
              </Field>
              <Field label="Şehir">
                <CityInput value={col.city || ''} onChange={v => set({ city: v })} className={inputCls} />
              </Field>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Field label={`${partyLabel} *`}>
                <SuggestInput<string>
                  required
                  placeholder="Yazın, Enter / Tab ile seçin..."
                  value={exp.category}
                  onChange={text => set({ category: text })}
                  onPick={c => set({ category: c })}
                  suggestions={suggest(categories, exp.category, c => c)}
                  getKey={c => c}
                  inputClassName={inputCls}
                  renderItem={c => <span className="text-sm text-slate-800">{c}</span>}
                />
              </Field>
              <Field label="Şehir">
                <CityInput value={exp.region || ''} onChange={v => set({ region: v })} className={inputCls} />
              </Field>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <Field label="Tutar *" className="col-span-2">
              <DecimalInput required placeholder="0,00"
                value={form.amount || 0} onValueChange={v => set({ amount: v })}
                className={`${inputCls} tabular-nums`} />
            </Field>
            <Field label="Para Birimi">
              <ChoiceInput value={form.currency} options={CUR_OPTS} onChange={v => set({ currency: v as Currency })} className={`${inputCls} bg-white`} title="Para birimi (t/u/e)" />
            </Field>
          </div>

          {hasDue && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 gap-3">
              <Field label="Borçlu (çeki/senedi veren; boşsa firma)" className="col-span-2">
                <input value={col.drawer || ''} onChange={e => set({ drawer: e.target.value })} placeholder={col.customerName || ''} className={`${inputCls} bg-white`} />
              </Field>
              <Field label="Vade *">
                <DateInput required value={col.dueDate || ''} onChange={v => set({ dueDate: v })} className={`${inputCls} bg-white`} />
              </Field>
              <Field label={`${form.method} No`}>
                <input value={col.checkNo || ''} onChange={e => set({ checkNo: e.target.value })} className={`${inputCls} bg-white`} />
              </Field>
              {form.method === 'Çek' && (
                <>
                  <Field label="Banka">
                    <SuggestInput<string>
                      placeholder="Yazın, Enter / Tab ile seçin..."
                      value={col.bankName || ''}
                      onChange={text => set({ bankName: text })}
                      onPick={b => set({ bankName: b })}
                      suggestions={suggest(BANKS, col.bankName || '', b => b)}
                      getKey={b => b}
                      inputClassName={`${inputCls} bg-white`}
                      renderItem={b => <span className="text-sm text-slate-800">{b}</span>}
                    />
                  </Field>
                  <Field label="Şube">
                    <SuggestInput<string>
                      placeholder="Örn: Isparta Şubesi"
                      value={col.bankBranch || ''}
                      onChange={text => set({ bankBranch: text })}
                      onPick={b => set({ bankBranch: b })}
                      suggestions={suggest(
                        [...new Set(branches
                          .filter(x => !col.bankName?.trim() || fold(x.bank) === fold(col.bankName))
                          .map(x => x.branch))],
                        col.bankBranch || '', b => b)}
                      getKey={b => b}
                      inputClassName={`${inputCls} bg-white`}
                      renderItem={b => <span className="text-sm text-slate-800">{b}</span>}
                    />
                  </Field>
                  <Field label="Hesap No" className="col-span-2">
                    <input value={col.accountNo || ''} onChange={e => set({ accountNo: e.target.value })} className={`${inputCls} bg-white`} />
                  </Field>
                </>
              )}
            </div>
          )}

          <Field label="Açıklama">
            <textarea rows={2} value={form.description || ''} onChange={e => set({ description: e.target.value })}
              placeholder={isCollection ? 'Örn: 68551 nolu teklif ödemesi' : 'Örn: Akşam yemeği, fiş yok'}
              className={inputCls} />
          </Field>
          {!isCollection && (
            <div className={`rounded-xl border p-3 space-y-2 ${exp.personal ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'}`}>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={!!exp.personal} onChange={e => set({ personal: e.target.checked, ...(e.target.checked ? {} : { personalPaidAt: undefined }) })} />
                <span><b className="text-slate-900">Şahsi harcama</b><span className="block text-xs text-slate-600">Kendi kullanımım, parasını şirkete ödüyorum. Toplamlara, raporlara ve PDF/Sheets'e girmez.</span></span>
              </label>
              {exp.personal && (
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700">
                    <input type="checkbox" checked={!!exp.personalPaidAt} onChange={e => set({ personalPaidAt: e.target.checked ? today() : undefined })} />
                    Şirkete ödendi
                  </label>
                  {exp.personalPaidAt && <DateInput value={exp.personalPaidAt} onChange={v => set({ personalPaidAt: v || undefined })} className={`${inputCls} !w-40 bg-white`} />}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold text-xs">Vazgeç</button>
          <button type="submit" className="px-5 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-bold text-xs sm:text-sm">Kaydet</button>
        </div>
      </form>
    </div>
  );
};

type Piece = Pick<Collection, 'method' | 'amount' | 'currency' | 'dueDate' | 'checkNo' | 'bankName' | 'bankBranch' | 'accountNo' | 'drawer'> & { key: string };
/** Çek no "1962548" → "1962549" (baştaki sıfırlar korunur); sayı değilse aynen kalır */
const nextNo = (v?: string) => {
  const m = v?.trim().match(/^(.*?)(\d+)$/);
  if (!m) return v;
  return m[1] + String(Number(m[2]) + 1).padStart(m[2].length, '0');
};
/** Vade bir ay sonrası (ay sonu taşmasında ayın son günü) */
const nextMonth = (d?: string) => {
  if (!d) return d;
  const [y, mo, da] = d.split('-').map(Number);
  const t = new Date(y, mo, Math.min(da, new Date(y, mo + 1, 0).getDate()));
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};
let pieceSeq = 0;
const newKey = () => `p${++pieceSeq}`;

/**
 * Yeni tahsilat: teklif kalemi girer gibi satır satır. Üstte tarih/firma, altta her satır bir parça (çek, havale...).
 * Son satırın son kutusunda Tab → yeni satır (önceki satırın kopyası: çek no +1, vade +1 ay). Her satır ayrı kayıt olur.
 */
const MultiCollectionForm: React.FC<{
  record: Collection;
  methods: string[];
  customers: Customer[];
  branches: { bank: string; branch: string }[];
  onCancel: () => void;
  onSave: (r: Collection) => void;
}> = ({ record, methods, customers, branches, onCancel, onSave }) => {
  const [head, setHead] = useState({ date: record.date, customerName: record.customerName, city: record.city || '', description: record.description || '' });
  const [rows, setRows] = useState<Piece[]>([{ key: newKey(), method: record.method, amount: record.amount, currency: record.currency }]);
  const [err, setErr] = useState('');
  const submitting = React.useRef(false);
  const focusRow = React.useRef<number | null>(null);
  const tableRef = React.useRef<HTMLDivElement>(null);
  const setRow = (i: number, patch: Partial<Piece>) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const addRow = () => setRows(rs => {
    const l = rs[rs.length - 1];
    focusRow.current = rs.length;
    return [...rs, { ...l, key: newKey(), checkNo: nextNo(l.checkNo), dueDate: nextMonth(l.dueDate) }];
  });
  // Yeni satır çizilir çizilmez (aynı tuş vuruşu içinde) odaklan: iPad gecikmeli odağı yok sayabiliyor
  React.useLayoutEffect(() => {
    if (focusRow.current === null) return;
    const el = tableRef.current?.querySelectorAll<HTMLElement>('[data-row]')[focusRow.current]?.querySelector<HTMLInputElement>('[data-amt]');
    focusRow.current = null;
    el?.focus(); el?.select?.();
  }, [rows.length]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || e.shiftKey) return;
    const t = e.target as HTMLElement;
    const rowEls = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-row]'));
    const ri = rowEls.findIndex(r => r.contains(t));
    if (ri !== rows.length - 1) return;
    const fields = Array.from(rowEls[ri].querySelectorAll<HTMLElement>('input:not(:disabled), select:not(:disabled)'));
    if (fields[fields.length - 1] !== t || !(rows[ri].amount > 0)) return;
    e.preventDefault();
    flushSync(addRow); // satır hemen çizilsin, odak aynı tuş vuruşunda geçsin
  };

  const filled = rows.filter(r => r.amount > 0);
  const totals = filled.reduce<Record<Currency, number>>((a, r) => { a[r.currency || 'TRY'] += r.amount; return a; }, { TRY: 0, USD: 0, EUR: 0 });
  const t = (v?: string) => (v && v.trim() ? v.trim() : undefined);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current) return;
    setErr('');
    if (!head.customerName.trim()) { setErr('Firma girin.'); return; }
    if (!filled.length) { setErr('En az bir satıra tutar girin.'); return; }
    if (filled.some(r => !Number.isFinite(r.amount))) { setErr('Geçersiz tutar var.'); return; }
    if (filled.some(r => HAS_DUE.includes(r.method) && !r.dueDate)) { setErr('Çek / senet satırlarında vade zorunlu.'); return; }
    const now = Date.now();
    filled.forEach((r, i) => {
      const due = HAS_DUE.includes(r.method);
      onSave({
        ...record,
        id: i === 0 ? record.id : `thl-${now}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        date: head.date, customerName: head.customerName.trim(), city: t(head.city), description: t(head.description),
        method: r.method, amount: r.amount, currency: r.currency,
        dueDate: due ? t(r.dueDate) : undefined, checkNo: due ? t(r.checkNo) : undefined,
        bankName: due && r.method === 'Çek' ? t(r.bankName) : undefined,
        bankBranch: due && r.method === 'Çek' ? t(r.bankBranch) : undefined,
        accountNo: due && r.method === 'Çek' ? t(r.accountNo) : undefined,
        drawer: due ? t(r.drawer) : undefined,
        createdAt: new Date(now + i).toISOString(), updatedAt: new Date(now + i).toISOString(),
      });
    });
  };

  const c = 'w-full px-2 py-1.5 border border-slate-200 rounded-md bg-white text-sm disabled:bg-slate-100 disabled:text-slate-300';
  const branchList = [...new Set(branches.map(b => b.branch))];
  return (
    <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onCancel}>
      <form onSubmit={submit} onClick={e => e.stopPropagation()}
        className="bg-white w-full sm:max-w-6xl rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh]">
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-[#0B2343] to-[#006DBB] text-white flex items-center justify-between">
          <h3 className="font-black text-lg tracking-tight">Yeni Tahsilat</h3>
          <button type="button" onClick={onCancel} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-3 sm:p-4 space-y-3 overflow-y-auto text-sm">
          <div className="grid grid-cols-2 sm:grid-cols-[9.5rem_1fr_10rem] gap-2">
            <Field label="Tarih *">
              <DateInput required value={head.date} onChange={v => setHead(h => ({ ...h, date: v }))} className={inputCls} />
            </Field>
            <Field label="Müşteri / Firma *" className="col-span-2 sm:col-span-1 order-first sm:order-none">
              <SuggestInput<Customer>
                required
                placeholder="Yazın, Enter / Tab ile seçin..."
                value={head.customerName}
                onChange={text => { const m = findCustomer(customers, text); setHead(h => ({ ...h, customerName: text, ...(m?.city && !h.city ? { city: m.city } : {}) })); }}
                onPick={cu => setHead(h => ({ ...h, customerName: cu.name, ...(cu.city ? { city: cu.city } : {}) }))}
                suggestions={suggest(customers, head.customerName, cu => cu.name)}
                getKey={cu => cu.id}
                inputClassName={inputCls}
                renderItem={cu => (
                  <span className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-semibold text-slate-800 break-words leading-snug">{cu.name}</span>
                    <span className="text-xs text-slate-500 shrink-0">{cu.city}</span>
                  </span>
                )}
              />
            </Field>
            <Field label="Şehir">
              <CityInput value={head.city} onChange={v => setHead(h => ({ ...h, city: v }))} className={inputCls} />
            </Field>
          </div>

          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="hidden md:grid crow px-2 py-1.5 bg-slate-100 text-[11px] font-bold text-slate-600 uppercase tracking-wide">
              <span>#</span><span>Ödeme</span><span>Borçlu</span><span>Banka</span><span>Şube</span><span>Çek / Senet No</span><span>Hesap No</span><span>Vade</span><span className="text-right">Tutar</span><span>Dvz</span><span />
            </div>
            <div ref={tableRef} className="divide-y divide-slate-200" onKeyDownCapture={onKeyDown}>
              {rows.map((r, i) => {
                const due = HAS_DUE.includes(r.method);
                const cek = r.method === 'Çek';
                return (
                  <div key={r.key} data-row className={`crow max-md:!grid max-md:!grid-cols-2 max-md:gap-2 max-md:rounded-xl max-md:border max-md:border-slate-200 max-md:my-2 max-md:p-3 px-2 py-1.5 ${i % 2 ? 'bg-slate-50/70' : 'bg-white'} focus-within:bg-brand-50/50`}>
                    <span className="text-[11px] font-bold text-slate-500 tabular-nums self-center">{i + 1}.</span>
                    <ChoiceInput value={r.method} options={opts(methods)} onChange={v => setRow(i, { method: v })} className={c} title="Ödeme şekli (harf yazın)" />
                    <input disabled={!due} placeholder={due ? 'Borçlu' : '—'} value={due ? r.drawer || '' : ''} onChange={e => setRow(i, { drawer: e.target.value })} className={c} title="Borçlu (çeki/senedi veren)" />
                    <TextSuggest disabled={!cek} options={BANKS} snap placeholder="Banka" value={cek ? r.bankName || '' : ''} onChange={v => setRow(i, { bankName: v })} className={c} title="Banka" />
                    <TextSuggest disabled={!cek} options={branchList} placeholder="Şube" value={cek ? r.bankBranch || '' : ''} onChange={v => setRow(i, { bankBranch: v })} className={c} title="Şube" />
                    <input disabled={!due} placeholder={due ? `${r.method} no` : '—'} value={due ? r.checkNo || '' : ''} onChange={e => setRow(i, { checkNo: e.target.value })} className={c} title="Çek / senet no" />
                    <input disabled={!cek} placeholder={cek ? 'Hesap no' : '—'} value={cek ? r.accountNo || '' : ''} onChange={e => setRow(i, { accountNo: e.target.value })} className={c} title="Hesap no" />
                    <DateInput disabled={!due} value={due ? r.dueDate || '' : ''} onChange={v => setRow(i, { dueDate: v })} className={c} title="Vade" />
                    <DecimalInput data-amt placeholder="Tutar" value={r.amount || 0} onValueChange={v => setRow(i, { amount: v })}
                      onFocus={e => e.target.select()} className={`${c} text-right tabular-nums`} title="Tutar" />
                    <ChoiceInput value={r.currency} options={CUR_OPTS} onChange={v => setRow(i, { currency: v as Currency })} className={`${c} !px-1`} title="Para birimi (t/u/e)" />
                    <button type="button" tabIndex={-1} disabled={rows.length === 1} onClick={() => setRows(rs => rs.filter((_, j) => j !== i))}
                      className="p-1.5 rounded-md text-slate-500 hover:text-red-600 hover:bg-red-50 disabled:opacity-30 self-center justify-self-end" title="Satırı sil">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-2 bg-slate-50 border-t border-slate-200">
              <button type="button" onClick={addRow} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-brand-700 font-bold text-xs hover:bg-brand-50">
                <Plus className="w-4 h-4" /> Satır ekle
              </button>
              <span className="text-xs text-slate-600">{filled.length} parça · <b className="text-slate-900 tabular-nums">{totalsText(totals)}</b></span>
            </div>
          </div>
          <p className="text-[11px] text-slate-500 -mt-1">Son satırın son kutusunda <b>Tab</b>'a basınca yeni satır açılır (çek no +1, vade +1 ay). Her satır ayrı tahsilat olarak kaydedilir.</p>

          <Field label="Açıklama">
            <input value={head.description} onChange={e => setHead(h => ({ ...h, description: e.target.value }))} placeholder="Örn: 68551 nolu teklif ödemesi" className={inputCls} />
          </Field>
          {err && <p className="text-xs font-bold text-red-600">{err}</p>}
        </div>
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold text-xs">Vazgeç</button>
          <button type="submit" className="px-5 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-bold text-xs sm:text-sm">Kaydet</button>
        </div>
      </form>
    </div>
  );
};

/** Cari karttan yeni tahsilat: aynı form, firma ve şehir dolu gelir */
export const NewCollection: React.FC<{
  customer: Customer; customers: Customer[]; records: Collection[]; currentRole: UserRole;
  onSave: (r: Collection) => void; onClose: () => void; onSaved: () => void;
}> = ({ customer, customers, records, currentRole, onSave, onClose, onSaved }) => {
  const [record] = useState<Collection>(() => {
    const now = new Date().toISOString();
    return {
      id: `thl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, date: today(), customerName: customer.name, city: customer.city,
      amount: 0, currency: 'TRY', method: COLLECTION_METHODS[0], description: '', createdBy: currentRole, createdAt: now, updatedAt: now,
    };
  });
  const methods = useMemo(() => withExisting(COLLECTION_METHODS, records.map(r => r.method)), [records]);
  const branches = useMemo(() => branchesOf(records), [records]);
  return <MultiCollectionForm record={record} methods={methods} customers={customers} branches={branches} onCancel={onClose} onSave={r => { onSave(r); onSaved(); }} />;
};

type ExpRow = { key: string; date: string; category: string; region: string; method: string; amount: number; currency: Currency; description: string };

/**
 * Yeni harcama: teklif kalemi girer gibi satır satır (ör. seyahatte 4-5 fiş). Son satırın son kutusunda Tab → yeni satır
 * (tarih, şehir, ödeme şekli bir öncekinden gelir). Her satır ayrı harcama kaydı olur.
 */
const MultiExpenseForm: React.FC<{
  record: Expense;
  methods: string[];
  categories: string[];
  regions: string[];
  onCancel: () => void;
  onSave: (r: Expense) => void;
}> = ({ record, methods, categories, onCancel, onSave }) => {
  const [rows, setRows] = useState<ExpRow[]>([{ key: newKey(), date: record.date, category: record.category || '', region: record.region || '', method: record.method, amount: record.amount || 0, currency: record.currency, description: record.description || '' }]);
  const [err, setErr] = useState('');
  const [personal, setPersonal] = useState(!!record.personal);
  const focusRow = React.useRef<number | null>(null);
  const tableRef = React.useRef<HTMLDivElement>(null);
  const setRow = (i: number, patch: Partial<ExpRow>) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const addRow = () => setRows(rs => {
    const l = rs[rs.length - 1];
    focusRow.current = rs.length;
    return [...rs, { key: newKey(), date: l.date, category: '', region: l.region, method: l.method, amount: 0, currency: l.currency, description: '' }];
  });
  React.useLayoutEffect(() => {
    if (focusRow.current === null) return;
    const el = tableRef.current?.querySelectorAll<HTMLElement>('[data-row]')[focusRow.current]?.querySelector<HTMLInputElement>('[data-cat]');
    focusRow.current = null;
    el?.focus();
  }, [rows.length]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || e.shiftKey) return;
    const t = e.target as HTMLElement;
    const rowEls = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-row]'));
    const ri = rowEls.findIndex(r => r.contains(t));
    if (ri !== rows.length - 1) return;
    const fields = Array.from(rowEls[ri].querySelectorAll<HTMLElement>('input:not(:disabled):not([tabindex="-1"]), select:not(:disabled)'));
    if (fields[fields.length - 1] !== t || !(rows[ri].amount > 0)) return;
    e.preventDefault();
    flushSync(addRow); // satır hemen çizilsin, odak aynı tuş vuruşunda geçsin
  };

  // Fiş fotoğrafından satır doldurma (cihazda yazı tanıma)
  const [scan, setScan] = useState('');
  const fromReceipts = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files);
    const { parseReceipt, readReceiptImage } = await import('../lib/receipt');
    let ok = 0;
    for (const file of list) {
      try {
        const d = parseReceipt(await readReceiptImage(file, st => setScan(`${file.name}: ${st}`)), methods);
        if (!d.amount) continue;
        ok++;
        setRows(rs => {
          const patch = { amount: d.amount, ...(d.date ? { date: d.date } : {}), ...(d.category ? { category: d.category } : {}), ...(d.method ? { method: d.method } : {}), ...(d.region ? { region: d.region } : {}), description: d.description || '' };
          const empty = rs.findIndex(r => !(r.amount > 0));
          if (empty >= 0) return rs.map((r, j) => (j === empty ? { ...r, ...patch } : r));
          const l = rs[rs.length - 1];
          return [...rs, { key: newKey(), date: l.date, category: '', region: l.region, method: l.method, amount: 0, currency: l.currency, description: '', ...patch }];
        });
      } catch { /* bu fiş okunamadı */ }
    }
    setScan(ok ? `${ok}/${list.length} fiş okundu — tutar, tarih ve türü kontrol edin.` : 'Fişten tutar okunamadı; daha net ve düz bir fotoğraf deneyin.');
  };

  const filled = rows.filter(r => r.amount > 0);
  const totals = filled.reduce<Record<Currency, number>>((a, r) => { a[r.currency || 'TRY'] += r.amount; return a; }, { TRY: 0, USD: 0, EUR: 0 });
  const t = (v?: string) => (v && v.trim() ? v.trim() : undefined);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!filled.length) { setErr('En az bir satıra tutar girin.'); return; }
    if (filled.some(r => !Number.isFinite(r.amount))) { setErr('Geçersiz tutar var.'); return; }
    if (filled.some(r => !r.category.trim())) { setErr('Tutar girilen her satırda kategori olmalı.'); return; }
    if (filled.some(r => !r.date)) { setErr('Her satırda tarih olmalı.'); return; }
    const now = Date.now();
    filled.forEach((r, i) => {
      onSave({
        ...record,
        id: i === 0 ? record.id : `hrc-${now}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        date: r.date, category: r.category.trim(), region: t(r.region), method: r.method,
        amount: r.amount, currency: r.currency, description: t(r.description),
        personal: personal || undefined, personalPaidAt: undefined,
        createdAt: new Date(now + i).toISOString(), updatedAt: new Date(now + i).toISOString(),
      });
    });
  };

  const c = 'w-full px-2 py-1.5 border border-slate-200 rounded-md bg-white text-sm';
  return (
    <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onCancel}>
      <form onSubmit={submit} onClick={e => e.stopPropagation()}
        className="bg-white w-full sm:max-w-6xl rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh]">
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-[#0B2343] to-[#006DBB] text-white flex items-center justify-between">
          <h3 className="font-black text-lg tracking-tight flex-1">Yeni Harcama</h3>
          <label className="mr-2 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold cursor-pointer" title="Fişin fotoğrafını çekin: tutar, tarih ve tür kendiliğinden dolar">
            <Camera className="w-4 h-4" /> Fişten oku
            <input type="file" accept="image/*" capture="environment" multiple hidden onChange={e => { fromReceipts(e.target.files); e.target.value = ''; }} />
          </label>
          <button type="button" onClick={onCancel} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-3 sm:p-4 space-y-3 overflow-y-auto text-sm">
          {scan && <p className="text-xs rounded-lg px-3 py-2 bg-sky-50 text-sky-900 border border-sky-200">{scan}</p>}
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="hidden md:grid erow px-2 py-1.5 bg-slate-100 text-[11px] font-bold text-slate-600 uppercase tracking-wide">
              <span>#</span><span>Tarih</span><span>Kategori</span><span>Şehir</span><span>Ödeme</span><span className="text-right">Tutar</span><span>Dvz</span><span>Açıklama</span><span />
            </div>
            <div ref={tableRef} className="divide-y divide-slate-200" onKeyDownCapture={onKeyDown}>
              {rows.map((r, i) => (
                <div key={r.key} data-row className={`erow max-md:!grid max-md:!grid-cols-2 max-md:gap-2 max-md:rounded-xl max-md:border max-md:border-slate-200 max-md:my-2 max-md:p-3 px-2 py-1.5 ${i % 2 ? 'bg-slate-50/70' : 'bg-white'} focus-within:bg-brand-50/50`}>
                  <span className="text-[11px] font-bold text-slate-500 tabular-nums self-center">{i + 1}.</span>
                  <DateInput value={r.date} onChange={v => setRow(i, { date: v })} className={c} title="Tarih" />
                  <TextSuggest dataAttrs={{ 'data-cat': '' }} options={categories} placeholder="Kategori" value={r.category} onChange={v => setRow(i, { category: v })} className={c} title="Kategori" />
                  <CityInput value={r.region} onChange={v => setRow(i, { region: v })} className={c} title="Şehir" />
                  <ChoiceInput value={r.method} options={opts(methods)} onChange={v => setRow(i, { method: v })} className={c} title="Ödeme şekli (harf yazın)" />
                  <DecimalInput placeholder="Tutar" value={r.amount || 0} onValueChange={v => setRow(i, { amount: v })}
                    onFocus={e => e.target.select()} className={`${c} text-right tabular-nums`} title="Tutar" />
                  <ChoiceInput value={r.currency} options={CUR_OPTS} onChange={v => setRow(i, { currency: v as Currency })} className={`${c} !px-1`} title="Para birimi (t/u/e)" />
                  <input placeholder="Açıklama" value={r.description} onChange={e => setRow(i, { description: e.target.value })} className={c} title="Açıklama" />
                  <button type="button" tabIndex={-1} disabled={rows.length === 1} onClick={() => setRows(rs => rs.filter((_, j) => j !== i))}
                    className="p-1.5 rounded-md text-slate-500 hover:text-red-600 hover:bg-red-50 disabled:opacity-30 self-center justify-self-end" title="Satırı sil">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-2 bg-slate-50 border-t border-slate-200">
              <button type="button" onClick={addRow} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-brand-700 font-bold text-xs hover:bg-brand-50">
                <Plus className="w-4 h-4" /> Satır ekle
              </button>
              <span className="text-xs text-slate-600">{filled.length} harcama · <b className="text-slate-900 tabular-nums">{totalsText(totals)}</b></span>
            </div>
          </div>
          <label className={`flex items-start gap-2 rounded-xl border p-3 cursor-pointer ${personal ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'}`}>
            <input type="checkbox" className="mt-0.5" checked={personal} onChange={e => setPersonal(e.target.checked)} />
            <span><b className="text-slate-900">Şahsi harcama</b><span className="block text-xs text-slate-600">Bu satırların hepsi kendi kullanımım; parasını şirkete ödüyorum. Toplamlara, raporlara ve PDF/Sheets'e girmez.</span></span>
          </label>
          <p className="text-[11px] text-slate-500 -mt-1">Son satırın açıklama kutusunda <b>Tab</b>'a basınca yeni satır açılır (tarih, şehir ve ödeme şekli aynen gelir). Her satır ayrı harcama olarak kaydedilir.</p>
          {err && <p className="text-xs font-bold text-red-600">{err}</p>}
        </div>
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold text-xs">Vazgeç</button>
          <button type="submit" className="px-5 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-bold text-xs sm:text-sm">Kaydet</button>
        </div>
      </form>
    </div>
  );
};
