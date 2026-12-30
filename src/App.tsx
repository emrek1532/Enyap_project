import { useState, useEffect, useCallback, useRef, useMemo, Suspense } from 'react';
import { navTransition, navDir, keepHomeScroll, manualScroll, popTo } from './lib/navTransition';
import { KeepAlive } from './components/KeepAlive';
import { NotifCover } from './components/NotifCover';
import { page, preloadPages } from './lib/page';
import { START_LABEL, knownRequest, openedPurchase, openedQuote, openedRequest, takeStartUrl } from './lib/startRecord';
import { leaveModalEntry } from './lib/modalBack';
import type { Session } from '@supabase/supabase-js';
import { Loader2 } from 'lucide-react';
import {
  AppData,
  Customer,
  Quote,
  QuickNote,
  ActivityLog,
  UserRole,
  SyncStatus,
  QuoteStatus,
  Collection,
  Expense
} from './types';
import {
  loadLocalData,
  saveLocalData,
  loadOutbox,
  saveOutbox,
  clearLocalCache,
  saveLocalRequests,
  localDataReady
} from './lib/storage';
import { supabase, storedSession } from './lib/supabase';
import { DeviceStatus, registerDevice } from './lib/devices';
import {
  fetchAllData,
  fetchChanges,
  mergeChanges,
  removeRecord,
  applyOp,
  isPermanentError,
  subscribeToChanges,
  PendingOp,
  setQuoteReviewed,
  requestQuoteRevise, undoQuoteReviewed, undoQuoteRevision,
  resubmitQuote,
} from './lib/db';
import { findCustomer } from './lib/customers';
import { mikroPhone } from './lib/mikroPhone';
import { keepItems } from './lib/mikroNames';
import { AuthScreen } from './components/AuthScreen';
import { Header, BandTools } from './components/Header';
import type { ActiveTab } from './components/Sections';
import type { CardRange } from './components/CustomerAccount';
import { HERO_IMG, PageHeader, SECTION_META, SECTION_SUB } from './components/Sections';
import { Sidebar } from './components/Sidebar';
import { isOrderWaiting, nextRev, quoteNo, supersededMap, isReviseAsked } from './lib/quoteRules';
import { QuickToolsModal, ToolMode, toolList } from './components/QuickTools';
import { SimpleHome } from './components/SimpleHome';
import { RequestsPanel, RequestOverlay, SharedRequestInput } from './components/RequestsPanel';
import { PurchaseOrder, PoPerson, fetchPurchases, fetchPurchasesSince, fetchPurchase, fetchPurchaseAssignees, subscribePurchases, isUrgentFor, lateReasonsOf } from './lib/purchases';
import { Assignee, QuoteRequest, fetchAssignees, fetchRequest, fetchRequestByQuote, fetchRequests, fetchRequestsSince, patchRequest, subscribeRequests, addRequestFile, isHeld } from './lib/requests';
import { useLiveList } from './lib/liveList';
import { useKept } from './lib/kept';
import { ChatProvider, type ChatCounts } from './components/ChatProvider';
import { MessagesPanel } from './components/MessagesPanel';
import { BottomNav, notifApp } from './components/BottomNav';
import { NOTIFS } from './lib/homeDock';
import { NotificationsModal, type HomeNotif } from './components/HomeLauncher';
import { markNotifOpened, useInbox } from './lib/notifInbox';
import { markRequestSeen, useRequestNews } from './lib/requestNews';
import { markQuoteSeen, useQuoteNews } from './lib/quoteNews';
import { loadMarks, useSeenSync } from './lib/seenMarks';
import { isFresh, listLoaded, useFirstIds } from './lib/firstCounts';
import { joinLive, lastShown, onWake, type PushSeen } from './lib/wake';
import { findPdfQuote, readQuotePdf } from './lib/pdfQuote';
import { AccessContext, Module, Profile, allowed, can, cachedProfile, fetchMyProfile, touchSeen } from './lib/access';
import { PendingScreen } from './components/PendingScreen';
import { useRates } from './lib/rates';
import { pageStats, QuoteView, LedgerView } from './lib/pageStats';
import { companyExpenses } from './lib/constants';
import { UpdateBanner } from './components/UpdateBanner';
import { answerChatOpen, listenNotificationOpen, releasePushOwner, syncPushOwner } from './lib/push';

// Ekranlar ihtiyaç anında yüklenir (ilk açılış hızlı); açıldıktan sonra boşta hepsi önceden indirilir
const loaders = {
  quotes: () => import('./components/QuoteManager'),
  notes: () => import('./components/QuickNotesPanel'),
  print: () => import('./components/PrintableQuoteModal'),
  ledger: () => import('./components/LedgerPanel'),
  materials: () => import('./components/MaterialsPanel'),
  reports: () => import('./components/ReportsPanel'),
  newQuote: () => import('./components/NewQuoteModal'),
  customers: () => import('./components/CustomersPanel'),
  purchases: () => import('./components/PurchasesPanel'),
  receipts: () => import('./components/ReceiptsPanel'),
};
const QuoteManager = page(() => loaders.quotes().then(m => m.QuoteManager));
const QuickNotesPanel = page(() => loaders.notes().then(m => m.QuickNotesPanel));
// Dosya adından Mikro cari bakiye listesi tahmini (paylaşımda önerilen seçenek)
const MIKRO_NAME = /bakiye|mizan|cari|mikro|ekstre/i;
const PrintableQuoteModal = page(() => loaders.print().then(m => m.PrintableQuoteModal));
const LedgerPanel = page(() => loaders.ledger().then(m => m.LedgerPanel));
const MaterialsPanel = page(() => loaders.materials().then(m => m.MaterialsPanel));
const ReportsPanel = page(() => loaders.reports().then(m => m.ReportsPanel));
const NewQuoteModal = page(() => loaders.newQuote().then(m => m.NewQuoteModal));
const QuoteDetailModal = page(() => import('./components/QuoteDetailModal').then(m => m.QuoteDetailModal));
const CustomersPanel = page(() => loaders.customers().then(m => m.CustomersPanel));
const PurchasesPanel = page(() => loaders.purchases().then(m => m.PurchasesPanel));
const ReceiptsPanel = page(() => loaders.receipts().then(m => m.ReceiptsPanel));
const PoSuppliersPanel = page(() => loaders.purchases().then(m => m.PoSuppliersPanel));
const LateReasonGate = page(() => loaders.purchases().then(m => m.LateReasonGate));
const PurchaseOverlay = page(() => loaders.purchases().then(m => m.PurchaseOverlay));
const MikroQuoteCheck = page(() => import('./components/MikroQuoteCheck').then(m => m.MikroQuoteCheck));
const DayReportModal = page(() => import('./components/DayReportModal').then(m => m.DayReportModal));
const NoteOverlay = page(() => loaders.notes().then(m => m.NoteOverlay));
// Bildirimle açılışta gereken pencerenin dosyası, veri beklenirken iner
if (/[?&](open-|day-report)/.test(window.location.search)) {
  const win = { Teklif: QuoteDetailModal, Sipariş: PurchaseOverlay, Not: NoteOverlay, 'Gün sonu raporu': DayReportModal }[START_LABEL];
  win?.preload().catch(() => undefined);
}
const ReturnsPanel = page(() => import('./components/ReturnsPanel').then(m => m.ReturnsPanel));
const AdminPanel = page(() => import('./components/AdminPanel').then(m => m.AdminPanel));
// Bildirimle açılışta gereken pencere hemen indirilir
if (window.location.search) ({ Teklif: QuoteDetailModal, Sipariş: PurchaseOverlay, Not: NoteOverlay, 'Gün sonu raporu': DayReportModal } as Record<string, { preload: () => Promise<unknown> }>)[START_LABEL]?.preload().catch(() => undefined);
const PageSpinner = () => <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-brand-500" /></div>;

export default function App() {
  // Cihazdaki oturumla hemen açılır (veri sunucuda yine kilitli); sunucu arkadan doğrular, oturum bitmişse girişe döner
  const [session, setSession] = useState<Session | null>(storedSession);
  const [authReady, setAuthReady] = useState(!!session);

  // Teklif PDF'i (Gönder) için gereken kütüphaneler uygulama açıldıktan sonra arka planda indirilir
  useEffect(() => {
    // Ekran dosyaları hemen ardından (sekme değişimi beklemesiz olsun), PDF kütüphaneleri biraz sonra
    const t0 = window.setTimeout(preloadPages, 1500);
    const t = window.setTimeout(() => { import('html2canvas-pro').catch(() => {}); import('jspdf').catch(() => {}); }, 4000);
    return () => { window.clearTimeout(t0); window.clearTimeout(t); };
  }, []);

  useEffect(() => {
    // Oturum süresi dolmuşsa getSession sunucudan yenisini bekler; sunucu yavaş/erişilemezse açılış takılmasın:
    // cihazdaki oturumla açılır (veri sunucuda yine kilitli). Çıkış yapılmışsa cihazda kayıt zaten yoktur.
    const open = (s: Session | null) => { setSession(s ?? storedSession()); setAuthReady(true); };
    const t = window.setTimeout(() => { if (storedSession()) open(null); }, 4000);
    supabase.auth.getSession().then(({ data }) => data.session, () => null).then(s => { window.clearTimeout(t); open(s); });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => setSession(s ?? (event === 'INITIAL_SESSION' ? storedSession() : null)));
    return () => { window.clearTimeout(t); sub.subscription.unsubscribe(); };
  }, []);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-brand-500 animate-spin" />
      </div>
    );
  }

  if (!session) return <AuthScreen />;

  return <Gate key={session.user.id} session={session} />;
}

/** Profili yükler: onaylanmamış / askıdaki kullanıcı veriye ulaşamaz */
function Gate({ session }: { session: Session }) {
  const [profile, setProfile] = useState<Profile | null | undefined>(() => {
    // Son bilinen etkin profil hemen açar, sunucu cevabı arkadan düzeltir
    const c = cachedProfile(session.user.id);
    return c?.status === 'active' ? c : undefined;
  });
  // Cihaz onayı: son bilinen onay hemen açar, sunucu cevabı arkadan düzeltir (veri sunucuda yine kilitli)
  const [device, setDevice] = useState<DeviceStatus | undefined>(() => {
    try { return localStorage.getItem(`enyap-device-status-${session.user.id}`) === 'approved' ? 'approved' : undefined; } catch { return undefined; }
  });
  const checkDevice = useCallback(() => { registerDevice(session.user.id).then(setDevice); }, [session.user.id]);
  const load = useCallback(() => { fetchMyProfile(session.user.id).then(setProfile); checkDevice(); }, [session.user.id, checkDevice]);
  // Sunucu 4 sn'de cevap vermezse cihazdaki son profil ile açılır; cevap gelince düzeltilir
  useEffect(() => {
    const t = window.setTimeout(() => setProfile(p => p === undefined ? cachedProfile(session.user.id) ?? undefined : p), 4000);
    return () => window.clearTimeout(t);
  }, [session.user.id]);
  // Onay beklerken 20 sn'de bir sorar (yalnız bu ekranda)
  useEffect(() => {
    if (device !== 'pending') return;
    const t = window.setInterval(checkDevice, 20000);
    return () => window.clearInterval(t);
  }, [device, checkDevice]);
  useEffect(() => {
    load();
    // Yönetici yetkiyi değiştirince sayfa yenilemeden uygulanır
    const ch = supabase.channel('my-profile')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${session.user.id}` }, () => load());
    return joinLive(ch);
  }, [load, session.user.id]);

  if (profile === undefined || (profile?.status === 'active' && device === undefined)) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-brand-500 animate-spin" />
      </div>
    );
  }
  if (!profile || profile.status !== 'active') {
    return (
      <PendingScreen
        status={profile?.status || 'missing'}
        email={session.user.email || ''}
        onRefresh={load}
        onSignOut={async () => { clearLocalCache(); await supabase.auth.signOut({ scope: 'local' }); }}
      />
    );
  }
  if (device !== 'approved') {
    return (
      <PendingScreen
        status={device === 'blocked' ? 'device-blocked' : 'device'}
        email={session.user.email || ''}
        onRefresh={checkDevice}
        onSignOut={async () => { clearLocalCache(); await supabase.auth.signOut({ scope: 'local' }); }}
      />
    );
  }
  return (
    <AccessContext.Provider value={profile}>
      <Portal session={session} profile={profile} />
    </AccessContext.Provider>
  );
}

// Üstteki "Menü" sırası
const MENU_ORDER: Exclude<ActiveTab, 'home'>[] = ['purchases', 'posuppliers', 'quotes', 'requests', 'messages', 'materials', 'customers', 'collections', 'receipts', 'expenses', 'returns', 'notes', 'reports', 'admin'];
const MENU_TITLE: Partial<Record<ActiveTab, string>> = { collections: 'Tahsilat', expenses: 'Harcama' };

// Kayıt türü → yetki bölümü (müşteriler ve hareketler tüm aktif kullanıcılara açık)
const ENTITY_MODULE: Record<string, Module | undefined> = {
  quotes: 'quotes', collections: 'collections', expenses: 'expenses', notes: 'notes',
};

const NOBODY: never[] = [];
/** Cihazdaki son liste eldekilere eklenir; bu arada gelen kayıt ezilmez */
const withKept = <T extends { id: string; createdAt: string }>(now: T[], kept: T[]): T[] => {
  const ids = new Set(now.map(x => x.id));
  return [...now, ...kept.filter(x => !ids.has(x.id))].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
};

/** Bildirimin açtığı kayıt: yalnız başlığı `re`ye uyanlar */
const idOfPush = (p: PushSeen, key: 'open-request' | 'open-quote' | 'open-note' | 'open-purchase', re: RegExp) => (re.test(p.title || '') ? new URLSearchParams(p.url.split('?')[1] || '').get(key) : null);

function Portal({ session, profile }: { session: Session; profile: Profile }) {
  // Çevrimdışı katalog kaldırıldı: cihazda kalan eski kopya bir kez silinir (yer açılsın)
  useEffect(() => {
    try {
      if (localStorage.getItem('enyap-offline-cleared')) return;
      indexedDB.deleteDatabase('enyap-offline');
      localStorage.setItem('enyap-offline-cleared', '1');
    } catch { /* yok */ }
  }, []);
  const tabAllowed = (tab: ActiveTab): boolean => {
    switch (tab) {
      case 'home': return true;
      case 'customers': return can(profile, 'customers');
      case 'quotes': return can(profile, 'quotes');
      case 'requests': return can(profile, 'quotes');
      case 'messages': return can(profile, 'quotes') || can(profile, 'purchases');
      case 'reports': return can(profile, 'reports');
      case 'materials': return can(profile, 'materials') || can(profile, 'suppliers');
      case 'admin': return profile.isAdmin;
      case 'posuppliers': return can(profile, 'purchases');
      case 'receipts': return can(profile, 'collections');
      case 'returns': return can(profile, 'collections');
      default: return can(profile, tab as Module);
    }
  };
  // Kullanıcının ekibi kayıt sırasında seçilir; kayıtlarda kimin eklediğini göstermek için kullanılır
  const currentRole: UserRole = session.user.user_metadata?.role === 'istanbul' ? 'istanbul' : 'isparta';
  const [activeTab, setActiveTabState] = useState<ActiveTab>('home');
  // Ana sayfadaki öneriden açılacak müşteri carisi
  const [focusCustomer, setFocusCustomer] = useState<string | null>(null);
  /** Teklifler'de müşteri adına dokununca cari kartı sayfanın üstünde açılır */
  const [overCustomer, setOverCustomer] = useState<string | null>(null);
  const [overRange, setOverRange] = useState<CardRange | undefined>();
  const [openMikro, setOpenMikro] = useState<boolean | File>(false); // File: paylaşılan Mikro bakiye dosyası
  // Ana sayfadan "Tahsilat / Harcama Ekle" ile gelince form açık başlasın
  const [ledgerStartNew, setLedgerStartNew] = useState<'collections' | 'expenses' | null>(null);
  // Hızlı kısayol penceresi (Ara · Sor)
  const [toolMode, setToolMode] = useState<ToolMode | null>(null);

  // Sayfa geçişleri tarayıcı geçmişine yazılır: telefonun geri tuşu pencereyi kapatır, sayfadan ana sayfaya döner
  useEffect(() => {
    manualScroll();
    window.history.replaceState({ tab: 'home' }, '');
    const onPop = (e: PopStateEvent) => {
      const tab = (e.state?.tab as ActiveTab) || 'home';
      const from = activeTabRef.current;
      if (tab === from) return; // ana sayfa düğmesi sayfayı önceden değiştirdi
      if (from === 'home') keepHomeScroll();
      activeTabRef.current = tab;
      const show = () => popTo(tab, () => setActiveTabState(tab));
      // Safari kaydırarak geri gidişte kendi animasyonunu yaptıysa ikinci kez oynatma
      if ((e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition) show();
      else navTransition(navDir(from, tab), show);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const activeTabRef = useRef<ActiveTab>('home');
  activeTabRef.current = activeTab;
  // Yetkiler canlı değişebilir (yönetici bölüm açınca): her zaman güncel kontrol kullanılır
  const tabAllowedRef = useRef(tabAllowed);
  tabAllowedRef.current = tabAllowed;
  const setActiveTab = useCallback((tab: ActiveTab) => {
    if (activeTabRef.current === tab || !tabAllowedRef.current(tab)) return;
    const from = activeTabRef.current;
    if (tab === 'home') { goHomeRef.current(); return; }
    if (from === 'home') keepHomeScroll();
    activeTabRef.current = tab;
    // Geçmiş hep ana sayfa → sayfa (→ pencere): sayfadan sayfaya geçiş üstüne yazılır,
    // böylece geri tuşu her sayfadan ana sayfaya döner (önceki sayfalara değil)
    leaveModalEntry(() => {
      if (window.history.state?.tab && window.history.state.tab !== 'home') window.history.replaceState({ tab }, '');
      else window.history.pushState({ tab }, '');
    });
    navTransition(navDir(from, tab), () => { setActiveTabState(tab); window.scrollTo({ top: 0 }); });
  }, []);
  const goBack = () => {
    if (window.history.state?.tab && window.history.state.tab !== 'home') window.history.back();
    else setActiveTab('home');
  };
  // Ana sayfaya dönüş: geçmişte sayfa kaydı geri alınır (ana sayfa kaydı hep altta durur)
  const goHome = () => {
    // Zaten ana sayfadaysa (aşağı kaydırılmışken logo / Ana Sayfa) en üste döner
    if (activeTabRef.current === 'home') { window.scrollTo({ top: 0 }); return; }
    activeTabRef.current = 'home';
    leaveModalEntry(() => {
      if (window.history.state?.tab && window.history.state.tab !== 'home') window.history.back();
    });
    navTransition('pop', () => { setActiveTabState('home'); window.scrollTo({ top: 0 }); });
  };
  const goHomeRef = useRef(goHome);
  goHomeRef.current = goHome;
  // Teklif listesinin durum filtresi; üstteki kutucuklar da bunu ayarlar
  const [quoteFilter, setQuoteFilter] = useState('all');
  // Ana sayfadan süzülmüş açılış (durum + tarih aralığı); teklifler sayfasından çıkınca unutulur
  const [quoteRange, setQuoteRange] = useState<{ from?: string; to?: string; by?: 'approved' } | null>(null);
  useEffect(() => { if (activeTab !== 'quotes') setQuoteRange(null); }, [activeTab]);

  // App Data State (Offline-first initialized)
  const [data, setData] = useState<AppData>(() => {
    const local = loadLocalData();
    if (local) return local;
    return {
      customers: [],
      quotes: [],
      notes: [],
      activities: [],
      lastUpdated: new Date().toISOString(),
    };
  });

  // Sync state
  const [rejected, setRejected] = useState<string[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    isSyncing: false,
    lastSyncedAt: null,
    pendingSync: loadOutbox().length > 0,
    error: null,
  });

  // Modals state
  const [isNewQuoteOpen, setIsNewQuoteOpen] = useState(false);
  const canMikro = allowed(profile, 'others') && can(profile, 'quotes') && can(profile, 'customers');
  // Cumartesi bildirimi (/?mikro-check=1) doğrudan bu pencereyi açar
  const [mikroCheck, setMikroCheck] = useState<false | 'liste' | 'ozet'>(() => (canMikro && new URLSearchParams(window.location.search).has('mikro-check') ? 'ozet' : false));
  useEffect(() => { if (new URLSearchParams(window.location.search).has('mikro-check')) window.history.replaceState(window.history.state, '', '/'); }, []);
  const [quoteCustomer, setQuoteCustomer] = useState<Customer | null>(null);
  // Sesli asistanın hazırladığı taslaklar
  const [quoteDraft, setQuoteDraft] = useState<Partial<Quote> | null>(null);
  const [printableQuote, setPrintableQuote] = useState<Quote | null>(null);
  const [editingQuote, setEditingQuote] = useState<Quote | null>(null);
  // Satın Alma'dan açılan teklif: sayfa değişmez, teklif siparişin üstünde açılır; kapatınca sipariş yerinde kalır
  const [quoteRaised, setQuoteRaised] = useState(false);
  // Teklif no'ya nereden basılırsa basılsın aynı teklif detay penceresi açılır (QuoteDetailModal);
  // bulunulan sayfanın / pencerenin üstünde açılır, kapatınca her şey yerinde kalır
  const [detailQuote, setDetailQuote] = useState<Quote | null>(null);
  const showQuote = (x: Quote | string) => { const q = typeof x === 'string' ? data.quotes.find(y => y.id === x) : x; if (q) setDetailQuote(q); };
  const openQuoteOverPanel = (id: string) => showQuote(id);
  // WhatsApp vb. uygulamadan "Paylaş" ile gelen teklif PDF'i: forma otomatik doldurulur
  const [sharedPdf, setSharedPdf] = useState<File | null>(null);
  const [shareError, setShareError] = useState('');
  const [pdfNotice, setPdfNotice] = useState('');
  // Paylaşılan PDF için "Talep mi, teklif mi?" sorusu
  const [shareAsk, setShareAsk] = useState<{ file?: File; text?: string; pdf: boolean; guess: 'quote' | 'request' | 'mikro' } | null>(null);

  // Apply a local (optimistic) change and cache it
  const mutate = useCallback((fn: (prev: AppData) => AppData) => {
    setData(prev => {
      const next = { ...fn(prev), lastUpdated: new Date().toISOString() };
      saveLocalData(next);
      return next;
    });
  }, []);

  const syncingRef = useRef(false);
  const rerunRef = useRef(false);

  // Flush offline queue to Supabase, then pull the latest shared state.
  // Kullanımı azaltmak için tüm veri günde bir (ya da elle yenilemede) indirilir; arada sadece değişen kayıtlar gelir.
  const dataRef = useRef(data);
  dataRef.current = data;
  // Cihazdaki veri (IndexedDB) okunana kadar eşitleme bekler; yoksa her açılışta tam indirme yapılırdı
  const localReady = useRef<Promise<void> | null>(null);
  localReady.current ||= localDataReady.then(d => {
    if (d && !dataRef.current.syncCursor) { dataRef.current = d; setData(d); }
  }, () => undefined);
  const fullRef = useRef(false);
  const runRef = useRef(0);
  const readingRef = useRef(0); // okumanın başladığı an (0: okuma yok, gönderme sürüyor olabilir)
  const performSync = useCallback(async (full = false): Promise<void> => {
    if (full) fullRef.current = true;
    await localReady.current;
    // Arka planda donmuş okuma, öne gelince yenisini bekletmez: sonucu atılır (gönderme sürüyorsa beklenir)
    const frozen = syncingRef.current && readingRef.current > 0 && readingRef.current < lastShown();
    if (syncingRef.current && !frozen) {
      rerunRef.current = true;
      return;
    }
    if (!navigator.onLine) {
      setSyncStatus(prev => ({ ...prev, isOnline: false, pendingSync: loadOutbox().length > 0 }));
      return;
    }

    const run = ++runRef.current;
    readingRef.current = 0;
    syncingRef.current = true;
    setSyncStatus(prev => ({ ...prev, isSyncing: true, error: null }));
    let lastError: string | null = null;
    try {
      let queue = loadOutbox();
      while (queue.length > 0) {
        try {
          await applyOp(queue[0]);
        } catch (err: any) {
          if (!isPermanentError(err)) throw err;
          console.error('Dropping operation that the database rejected:', queue[0], err);
          lastError = err.message;
          // Kullanıcıya hangi kaydın kaydedilemediği gösterilir (sessizce kaybolmasın)
          const op: any = queue[0];
          const rec = op.record || {};
          const label = { quotes: 'Teklif', collections: 'Tahsilat', expenses: 'Harcama', customers: 'Müşteri', notes: 'Not', activities: 'İşlem kaydı' }[op.entity as string] || op.entity;
          const what = rec.quoteNumber || rec.customerName || rec.name || rec.title || (rec.content ? String(rec.content).slice(0, 30) : '') || op.id || '';
          const why = err?.code === '42501' ? 'yetkiniz yok' : 'sunucu kabul etmedi';
          setRejected(r => [...r, `${label}${what ? ` (${what})` : ''}: ${op.kind === 'delete' ? 'silinemedi' : 'kaydedilemedi'} — ${why}`].slice(-5));
        }
        // New operations may have been appended meanwhile; only drop the head
        queue = loadOutbox().slice(1);
        saveOutbox(queue);
      }

      // Sondaki sayı artınca her cihaz veriyi bir kez baştan indirir. v1.71.2: eski sürüm açıkken inen tekliflerde kur
      // alanı atılmış oluyor, o teklifler bugünün kuruyla görünüyordu
      const FULL_KEY = 'enyap-last-full-sync-2';
      let lastFull = 0;
      try { lastFull = Number(localStorage.getItem(FULL_KEY)) || 0; } catch { /* yok */ }
      const cursor = dataRef.current.syncCursor;
      const startedAt = Date.now();
      readingRef.current = startedAt;
      const needFull = fullRef.current || !cursor || Date.now() - lastFull > 24 * 3600 * 1000;
      if (needFull) {
        const fresh = await fetchAllData();
        if (run !== runRef.current) return;
        fullRef.current = false; // yarıda kalan tam indirme unutulmasın diye ancak bitince
        if (loadOutbox().length === 0) {
          setData(fresh);
          saveLocalData(fresh);
          try { localStorage.setItem(FULL_KEY, String(Date.now())); } catch { /* yok */ }
        } else {
          rerunRef.current = true;
        }
      } else {
        const ch = await fetchChanges(cursor!);
        if (run !== runRef.current) return;
        if (loadOutbox().length === 0) {
          setData(prev => {
            const next = mergeChanges(prev, ch);
            saveLocalData(next);
            return next;
          });
        } else {
          rerunRef.current = true;
        }
      }
      if (loadOutbox().length === 0) listLoaded('data', startedAt);
      setSyncStatus({
        isOnline: true,
        isSyncing: false,
        lastSyncedAt: new Date(),
        pendingSync: loadOutbox().length > 0,
        error: lastError,
      });
    } catch (err: any) {
      if (run !== runRef.current) return;
      console.warn('Sync failed:', err);
      setSyncStatus(prev => ({
        ...prev,
        isSyncing: false,
        pendingSync: loadOutbox().length > 0,
        error: err?.message || 'Senkronizasyon hatası',
      }));
    } finally {
      if (run === runRef.current) { syncingRef.current = false; readingRef.current = 0; }
      if (run === runRef.current && rerunRef.current) {
        rerunRef.current = false;
        setTimeout(() => performSync(), 0);
      }
    }
  }, []);

  // "Herkesin tekliflerini görür" kapalıysa cihazdaki eski veri (başkalarının teklifleri, son hareketler) atılır, tam indirme yapılır
  const scoped = !allowed(profile, 'others');
  useEffect(() => {
    const KEY = 'enyap-scope';
    const want = scoped ? `own:${profile.id}` : 'all';
    let had: string | null = null;
    try { had = localStorage.getItem(KEY); } catch { /* yok */ }
    if (had === want) return;
    try { localStorage.setItem(KEY, want); } catch { /* yok */ }
    if (!scoped) { if (had) performSync(true); return; }
    setData(prev => {
      const next = { ...prev, quotes: prev.quotes.filter(q => q.ownerId === profile.id || q.sharedWith?.includes(profile.id)), activities: [], syncCursor: undefined };
      saveLocalData(next);
      return next;
    });
    performSync(true);
  }, [scoped, profile.id, performSync]);

  // Queue changes for Supabase and push them right away
  const persist = useCallback((all: PendingOp[]) => {
    const ops = all.filter(op => {
      if (op.kind === 'delete' && !allowed(profile, 'remove')) return false;
      const m = ENTITY_MODULE[op.entity]; return !m || can(profile, m, 'edit');
    });
    if (ops.length < all.length) {
      setShareError(all.some(op => op.kind === 'delete') && !allowed(profile, 'remove') ? 'Kayıt silme yetkiniz yok.' : 'Bu bölümde düzenleme yetkiniz yok.');
      performSync();
      if (!ops.length) return;
    }
    saveOutbox([...loadOutbox(), ...ops]);
    setSyncStatus(prev => ({ ...prev, pendingSync: true }));
    performSync();
  }, [performSync, profile]);

  const logActivity = (action: string, description: string, badgeColor: string): ActivityLog => ({
    id: 'act-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
    action,
    description,
    author: currentRole,
    timestamp: new Date().toISOString(),
    badgeColor,
  });

  // Initial load + live updates from other devices
  useEffect(() => {
    performSync();

    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeToChanges(e => {
      // Silinen kayıt: indirme yapmadan eldeki veriden çıkar
      if (e.type === 'DELETE' && e.id) {
        setData(prev => { const next = removeRecord(prev, e.table, e.id!); saveLocalData(next); return next; });
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => performSync(), 1500);
    }, () => performSync());
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [performSync]);

  // Online / Offline listeners
  useEffect(() => {
    const handleOnline = () => {
      setSyncStatus(prev => ({ ...prev, isOnline: true }));
      if (document.visibilityState !== 'visible') performSync(); // öndeyken onWake eşitler
    };

    const handleOffline = () => {
      setSyncStatus(prev => ({ ...prev, isOnline: false }));
    };

    const handleVisible = () => {
      if (document.visibilityState === 'visible') touchSeen();
    };
    // Öne gelince; arka plandayken yalnız teklif/not bildirimi düşünce (veri açılmadan insin)
    const offWake = onWake(url => { if (url === undefined || /open-(quote|note)=/.test(url)) performSync(); });

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisible);

    // Canlı bildirim kaçarsa diye 5 dakikada bir (sadece değişenleri) kontrol et
    const interval = setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') { performSync(); touchSeen(); }
    }, 5 * 60000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisible);
      offWake();
      clearInterval(interval);
    };
  }, [performSync]);

  // Teklif/siparişte geçen firma listede yoksa müşteri olarak ekle
  const newCustomerFor = (name: string, city: string, contact?: string, phone?: string, faxRaw?: string): Customer | null => {
    const fax = faxRaw ? mikroPhone(faxRaw) : '';
    const known = name.trim() ? findCustomer(data.customers, name) : null;
    // Kayıtlı müşteride faks boşsa Mikro PDF'indeki yazılır (dolu olana dokunulmaz)
    if (known) return fax && !known.fax ? { ...known, fax, updatedAt: new Date().toISOString() } : null;
    if (!name.trim()) return null;
    const now = new Date().toISOString();
    return {
      id: 'cus-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      name: name.trim(),
      city: city || '',
      contactPerson: contact || '',
      phone: phone || '',
      fax,
      createdAt: now,
      updatedAt: now,
    };
  };

  const addCustomerLocally = (customer: Customer | null) => {
    if (!customer) return;
    mutate(d => ({ ...d, customers: [...(d.customers || []).filter(c => c.id !== customer.id), customer] }));
  };

  // Customers
  const handleSaveCustomer = (customer: Customer) => {
    // Firma adı değiştiyse teklif ve tahsilatlardaki eski ad da güncellenir (kayıtlar ada göre bağlı, kopmasın)
    const fold = (x: string) => x.trim().toLocaleLowerCase('tr');
    const old = (data.customers || []).find(c => c.id === customer.id);
    const renamed = !!old && !!old.name.trim() && old.name.trim() !== customer.name.trim();
    const now = new Date().toISOString();
    const quoteOps = renamed ? data.quotes.filter(q => fold(q.customerName) === fold(old!.name)).map(q => ({ ...q, customerName: customer.name.trim(), updatedAt: now })) : [];
    const colOps = renamed ? (data.collections || []).filter(c => fold(c.customerName) === fold(old!.name)).map(c => ({ ...c, customerName: customer.name.trim() })) : [];
    const qById = new Map(quoteOps.map(q => [q.id, q])), cById = new Map(colOps.map(c => [c.id, c]));
    mutate(d => {
      const list = d.customers || [];
      const exists = list.some(c => c.id === customer.id);
      return {
        ...d,
        customers: exists ? list.map(c => (c.id === customer.id ? customer : c)) : [...list, customer],
        quotes: renamed ? d.quotes.map(q => qById.get(q.id) || q) : d.quotes,
        collections: renamed ? (d.collections || []).map(c => cById.get(c.id) || c) : d.collections,
      };
    });
    persist([
      { kind: 'upsert', entity: 'customers', record: customer },
      ...quoteOps.map(q => ({ kind: 'upsert', entity: 'quotes', record: q } as PendingOp)),
      ...colOps.map(c => ({ kind: 'upsert', entity: 'collections', record: c } as PendingOp)),
    ]);
  };

  const handleDeleteCustomer = (id: string) => {
    mutate(d => ({ ...d, customers: (d.customers || []).filter(c => c.id !== id) }));
    persist([{ kind: 'delete', entity: 'customers', id }]);
  };

  // Save new quote
  const openPushRef = useRef<(url: string) => void>(() => undefined);
  // Sayfa bildirim adresiyle mi açıldı (adres birazdan temizlenir)
  const [startUrl] = useState(takeStartUrl);
  useEffect(() => {
    // Bildirimle açılış: talep, sipariş ve not ana sayfanın üstünde pencerede açılır (teklif, mesaj, rapor aşağıda)
    if (!startUrl) return;
    if (!/[?&]open-(request|purchase|note)=/.test(startUrl)) { markNotifOpened(startUrl); return; }
    window.history.replaceState(window.history.state, '', '/');
    openPushRef.current(startUrl);
  }, [startUrl]);

  const startedFromNotif = !!startUrl;
  // Bildirimle açılış: kayıt ekrana gelene kadar ana sayfa hiç çizilmez, yerinde NotifCover durur (en çok 6 sn)
  const [opening, setOpening] = useState(startedFromNotif);
  const [homeReady, setHomeReady] = useState(!startedFromNotif);
  useEffect(() => {
    if (!opening) return;
    const until = performance.now() + 6000;
    let raf = requestAnimationFrame(function look() {
      const win = document.querySelector<HTMLElement>('.fixed.inset-0');
      // İlk pencere animasyonsuz: boş pencerenin yerine geçer (kapanışta modalClose bu ayarı kaldırır)
      if (win) [win, ...win.children].forEach(el => { (el as HTMLElement).style.animation = 'none'; });
      if (win || activeTabRef.current !== 'home' || performance.now() > until) setOpening(false);
      else raf = requestAnimationFrame(look);
    });
    return () => cancelAnimationFrame(raf);
  }, [opening]);
  // Ana sayfa kaydın arkasında, kayıt göründükten sonra kurulur
  useEffect(() => {
    if (opening || homeReady) return;
    const t = window.setTimeout(() => setHomeReady(true), document.querySelector('.fixed.inset-0') ? 500 : 0);
    return () => window.clearTimeout(t);
  }, [opening, homeReady]);
  // Bildirime dokunulduysa (/?open-quote=ID) o teklifi aç
  const [openQuoteId, setOpenQuoteId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('open-quote'));
  useEffect(() => {
    if (!openQuoteId) return;
    const q = data.quotes.find(x => x.id === openQuoteId);
    if (!q) return;
    window.history.replaceState(window.history.state, '', '/');
    // Kontrol bekleyen teklif: detayı açılır (kontrol et → Yazdır / PDF ile gönder)
    showQuote(q);
    setOpenQuoteId(null);
  }, [openQuoteId, data.quotes]);
  // Bildirimle açılan teklif eşitleme beklenmeden gelir; cihazdaki kopyası eskiyse (revize) yenisi gösterilir
  const startQuote = useRef(openQuoteId);
  useEffect(() => {
    const id = startQuote.current;
    startQuote.current = null;
    if (!id) return;
    openedQuote(id).then(q => {
      if (!q) return;
      if (quotesRef.current.some(x => x.id === id)) { setDetailQuote(d => (d?.id === id ? q : d)); return; }
      window.history.replaceState(window.history.state, '', '/');
      setOpenQuoteId(o => (o === id ? null : o));
      setDetailQuote(q);
    }).catch(() => undefined);
  }, []);

  // Paylaş menüsünden açıldıysa (/?shared-pdf=1) PDF'i al: teklif no sistemde varsa o teklifi, yoksa yeni teklifi aç
  const quotesRef = useRef(data.quotes);
  quotesRef.current = data.quotes;
  useEffect(() => {
    const flag = new URLSearchParams(window.location.search).get('shared-pdf');
    if (flag === null) return;
    const why = new URLSearchParams(window.location.search).get('why');
    window.history.replaceState(window.history.state, '', '/');
    if (flag !== '1') {
      // Tanı: paylaşım neden alınamadı (Claude kayıtlardan bakıp düzeltir)
      supabase.from('activities').insert({
        id: `diag-share-${Date.now()}`, action: 'Paylaşım alınamadı (tanı)',
        description: `${why || 'neden yok (eski service worker?)'}\n${navigator.userAgent}`.slice(0, 2000),
        author: currentRole, timestamp: new Date().toISOString(), badge_color: 'slate',
      }).then(() => undefined, () => undefined);
      // Telefon yalnızca dosya adını gönderdiyse: yeni teklifi açıp PDF'i elle seçtir
      const name = /title=txt\(([^)]*\.pdf)/i.exec(why || '')?.[1];
      if (name) {
        setPdfNotice(`Telefonunuz WhatsApp'tan dosyanın kendisini göndermedi, sadece adını gönderdi. Yukarıdaki "PDF'ten Doldur" düğmesine basın, açılan pencerede Son kullanılanlar veya "WhatsApp Documents" klasöründen "${name}" dosyasını seçin.`);
        setIsNewQuoteOpen(true);
        return;
      }
      setShareError(`Paylaşılan dosya alınamadı.${why ? ` (${why})` : ''}`);
      return;
    }
    (async () => {
      try {
        const cache = await caches.open('enyap-share');
        const res = await cache.match('/shared-pdf');
        if (!res) { setShareError('Paylaşılan dosya bulunamadı.'); return; }
        await cache.delete('/shared-pdf');
        const name = decodeURIComponent(res.headers.get('x-file-name') || 'teklif.pdf');
        const file = new File([await res.blob()], name, { type: 'application/pdf' });
        const pdf = await readQuotePdf(file, { ai: false }).catch(() => null);
        const existing = pdf ? findPdfQuote(pdf, quotesRef.current) : undefined;
        // Sistemdeki bir teklifin PDF'i: soru sormadan o teklif açılır (revize)
        if (existing) { setSharedPdf(file); setEditingQuote(existing); return; }
        // Değilse sor: müşteri talebi mi, teklif mi? Kalemleri okunabilen PDF'te "Teklif" önerilir
        setShareAsk({ file, pdf: true, guess: pdf?.items?.length || pdf?.own ? 'quote' : MIKRO_NAME.test(name) ? 'mikro' : 'request' });
      } catch {
        setShareError('Paylaşılan PDF açılamadı.');
      }
    })();
  }, []);

  // PDF ile revize edilen teklifi göster: Teklifler sayfası, teklif detayı ve PDF önizlemesi
  const [focusQuote, setFocusQuote] = useState<{ id: string; n: number; back?: 'home' } | null>(null);
  // Teklifler sayfasından çıkınca odak temizlenir; yoksa sekmeye her girişte aynı teklif yeniden açılır
  useEffect(() => { if (activeTab !== 'quotes') setFocusQuote(null); }, [activeTab]);
  const showSavedQuote = (q: Quote) => {
    setQuoteFilter('all');
    setActiveTab('quotes');
    setFocusQuote({ id: q.id, n: Date.now() });
    if (q.items?.length) setPrintableQuote({ ...q, quoteNumber: quoteNo(q) });
  };

  // ---- Talepler: liste açılışta tek sorguyla, sonra canlı güncelleme ----
  const canReq = can(profile, 'quotes');
  // Son listeler cihazda durur, açılışta hemen görünür; yetkisi değişen kişi eski listeyi görmez
  const listOwner = `${profile.id}|${profile.isAdmin}|${allowed(profile, 'others')}`;
  const [requests, setRequests] = useState<QuoteRequest[]>([]);
  // Kişi adları da cihazdaki son hâliyle başlar (açılışta adların yeri boş kalmasın)
  const [keptAssignees, setAssignees] = useKept<Assignee[]>('assignees');
  const assignees = keptAssignees || NOBODY;
  const [openRequestId, setOpenRequestId] = useState<string | null>(null);
  const [sharedReq, setSharedReq] = useState<SharedRequestInput | null>(null);
  const [reqReady, setReqReady] = useState(false);
  const linkReqRef = useRef<string | null>(null);
  const upsertReq = useCallback((r: QuoteRequest) => setRequests(list => [...(r.deletedAt ? [] : [r]), ...list.filter(x => x.id !== r.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt))), []);
  const refreshRequests = useLiveList(canReq, { all: fetchRequests, since: fetchRequestsSince, one: fetchRequest, subscribe: subscribeRequests, setAll: setRequests, upsert: upsertReq, done: at => { setReqReady(true); listLoaded('requests', at); },
    kept: { name: 'requests', owner: listOwner, rows: requests, seed: l => setRequests(o => withKept(o, l)) } });
  useEffect(() => { if (requests.length > 1) saveLocalRequests(profile.id, requests); }, [requests, profile.id]);
  useEffect(() => {
    if (canReq) fetchAssignees().then(setAssignees).catch(() => undefined);
  }, [canReq]);
  // Bildirimden açılan talep: Talepler sayfası (listede yoksa tek kayıt getirilir)
  useEffect(() => {
    if (!openRequestId || !canReq) return;
    window.history.replaceState(window.history.state, '', '/');
    setActiveTab('requests');
    fetchRequest(openRequestId).then(r => r && upsertReq(r)).catch(() => undefined);
  }, [openRequestId, canReq, upsertReq, setActiveTab]);
  // ---- Satın Alma: açılışta tek sorgu (açıklar + son 90 gün), sonra canlı güncelleme ----
  const canPo = can(profile, 'purchases');
  const [purchases, setPurchases] = useState<PurchaseOrder[]>([]);
  const [poReady, setPoReady] = useState(false);
  const [keptPeople, setPoPeople] = useKept<PoPerson[]>('po-people');
  const poPeople = keptPeople || NOBODY;
  const [openPurchaseId, setOpenPurchaseId] = useState<string | null>(null);
  const upsertPo = useCallback((p: PurchaseOrder) => setPurchases(list => [...(p.deletedAt ? [] : [p]), ...list.filter(x => x.id !== p.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt))), []);
  const refreshPurchases = useLiveList(canPo, { all: fetchPurchases, since: fetchPurchasesSince, one: fetchPurchase, subscribe: subscribePurchases, setAll: setPurchases, upsert: upsertPo, done: at => { setPoReady(true); listLoaded('purchases', at); },
    kept: { name: 'purchases', owner: listOwner, rows: purchases, seed: l => setPurchases(o => withKept(o, l)) } });
  useEffect(() => {
    if (canPo) fetchPurchaseAssignees().then(setPoPeople).catch(() => undefined);
  }, [canPo]);
  // Bildirimden açılan sipariş (listede yoksa tek kayıt getirilir)
  useEffect(() => {
    if (!openPurchaseId || !canPo) return;
    window.history.replaceState(window.history.state, '', '/');
    setActiveTab('purchases');
    fetchPurchase(openPurchaseId).then(r => r && upsertPo(r)).catch(() => undefined);
  }, [openPurchaseId, canPo, upsertPo, setActiveTab]);
  // Teklifler'de "Talep" rozeti: teklife bağlı talep sayfanın üstünde pencerede açılır (bellekte yoksa tek kayıt getirilir)
  // Bildirimle açılışta cihazdaki son hâl ilk çizimde gelir
  const [overReq, setOverReq] = useState<QuoteRequest | null>(() => (startUrl && canReq ? knownRequest(new URLSearchParams(startUrl.split('?')[1]).get('open-request') || '') : null));
  const openRequestOf = (quoteId: string) => {
    const r = requests.find(x => x.quoteId === quoteId && !x.deletedAt);
    if (r) { setOverReq(r); return; }
    fetchRequestByQuote(quoteId).then(x => { if (x) { upsertReq(x); setOverReq(x); } }).catch(() => undefined);
  };
  const overReqLive = overReq ? requests.find(x => x.id === overReq.id) || overReq : null;
  // ---- İş üzerinden soru-cevap: talep, teklif ve sipariş pencerelerindeki konuşma + Mesajlar sayfası ----
  // Mesajlar ChatProvider'da durur; burada yalnız rozet sayıları
  const [chatCounts, setChatCounts] = useState<ChatCounts>({ waiting: 0, badge: 0, ready: false });
  // Bildirimden (/?open-chat=konuşma): Mesajlar sayfası o konuşma öne gelmiş açılır
  const [openChatId, setOpenChatId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('open-chat'));
  useEffect(() => {
    if (!openChatId) return;
    if (new URLSearchParams(window.location.search).has('open-chat')) window.history.replaceState(window.history.state, '', '/');
    setActiveTab('messages');
    setOpenChatId(null);
  }, [openChatId]); // eslint-disable-line react-hooks/exhaustive-deps
  const openDraftFromRequest = (draft: Partial<Quote>, req: QuoteRequest) => {
    linkReqRef.current = req.id;
    setQuoteDraft(draft);
    setIsNewQuoteOpen(true);
  };
  // Paylaş menüsünden (WhatsApp) gelen yazı / fotoğraf / Excel: Talep gir formu dolu açılır
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('shared-request') === null) return;
    window.history.replaceState(window.history.state, '', '/');
    (async () => {
      try {
        const cache = await caches.open('enyap-share');
        const res = await cache.match('/shared-request');
        if (!res) { setShareError('Paylaşılan talep bulunamadı.'); return; }
        await cache.delete('/shared-request');
        const kind = res.headers.get('x-kind');
        const name = decodeURIComponent(res.headers.get('x-file-name') || 'talep');
        // Yazı / fotoğraf / Excel: "Talep mi, teklif mi?" diye sorulur
        if (kind === 'text') setShareAsk({ text: await res.text(), pdf: false, guess: 'request' });
        else setShareAsk({ file: new File([await res.blob()], name, { type: res.headers.get('content-type') || '' }), text: decodeURIComponent(res.headers.get('x-text') || '') || undefined, pdf: false, guess: MIKRO_NAME.test(name) && /\.xlsx?$/i.test(name) ? 'mikro' : 'request' });
      } catch {
        setShareError('Paylaşılan talep açılamadı.');
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSaveQuote = (toSave: Quote, opts?: { fax?: string }) => {
    // Mevcut teklifin üstüne yazıldıysa revizyon sayısı hemen artar (veritabanı da aynısını yapar)
    const prevQ = data.quotes.find(q => q.id === toSave.id);
    const saved = { ...toSave, items: keepItems(prevQ?.items, toSave.items) };
    const newQuote = prevQ ? { ...saved, rev: nextRev(prevQ, saved) } : saved;
    // Talepten hazırlandıysa talep "Teklif yüklendi" olur ve teklife bağlanır.
    // Yönetici olmayan hazırladıysa teklif önce onaya gider (talep "Onay bekliyor"; teklif onaylanana dek Teklifler'de görünmez)
    let held = false;
    // Talebe bağlama bitmeden teklif sunucuya yazılmaz: sunucu talepten gelen teklifi "Kontrol bekliyor" yapmasın
    // (talepten gelen teklif talepteki "Onayla" ile kontrol edilir; çift kontrol olmasın). En çok 5 sn beklenir.
    let linked: Promise<unknown> = Promise.resolve();
    if (linkReqRef.current) {
      const rid = linkReqRef.current;
      linkReqRef.current = null;
      held = !profile.isAdmin;
      const req = requests.find(r => r.id === rid);
      if (held && req) upsertReq({ ...req, status: 'hazirlaniyor', quoteId: newQuote.id, checkState: 'bekliyor', checkNote: null });
      const patch = patchRequest(rid, held ? { status: 'hazirlaniyor', quoteId: newQuote.id, checkState: 'bekliyor', checkNote: null } : { status: 'yuklendi', quoteId: newQuote.id })
        .then(r => { markRequestSeen(r, profile.id, profile.isAdmin); upsertReq(r); }).catch(() => undefined);
      linked = Promise.race([patch, new Promise(r => setTimeout(r, 5000))]);
      if (held) setOpenRequestId(rid);
    }
    const activity = logActivity(
      'Yeni Teklif Talebi Açıldı',
      `${newQuote.customerName} için ${newQuote.quoteNumber} nolu talep oluşturuldu.`,
      'sky'
    );
    const customer = newCustomerFor(newQuote.customerName, newQuote.city, newQuote.customerContact, newQuote.customerPhone, opts?.fax);
    addCustomerLocally(customer);
    mutate(d => ({
      ...d,
      quotes: [newQuote, ...d.quotes.filter(q => q.id !== newQuote.id)],
      activities: [activity, ...(d.activities || [])],
    }));
    const ops: PendingOp[] = [
      ...(customer ? [{ kind: 'upsert', entity: 'customers', record: customer } as PendingOp] : []),
      { kind: 'upsert', entity: 'quotes', record: newQuote },
      { kind: 'upsert', entity: 'activities', record: activity },
    ];
    linked.then(() => persist(ops));
    // Onaya giden teklif: Talepler'de kalınır, talep detayı açılır
    if (held) { setActiveTab('requests'); return; }
    // Kaydettikten sonra Teklifler sayfasına geç: yeni teklif en üstte görünsün
    // Cari karttan girildiyse kart yerinde kalır, teklif kartın listesinde görünür
    if (!(quoteCustomer && (overCustomer || activeTab === 'customers'))) {
      setQuoteFilter('all');
      setActiveTab('quotes');
    }
    // Teklif çıktısı hemen açılır: buradan PDF'i WhatsApp ile gönderebilir ya da yazdırabilirsiniz
    if (newQuote.items?.length) setPrintableQuote({ ...newQuote, quoteNumber: quoteNo(newQuote) });
  };

  // Excel teklif (müşteriye WhatsApp'tan Excel gönderildi): dosya talebe eklenir, teklif no'suz teklif açılır
  const handleExcelQuote = async (req: QuoteRequest, file: File, amount: number, currency: 'TRY' | 'USD' | 'EUR') => {
    upsertReq(await addRequestFile(req, file));
    const now = new Date();
    const q: Quote = {
      id: 'qt-' + Date.now(),
      // Teklif no verilmez ("-": numarasız teklifler gibi; Sheets eşitlemesine girmez)
      quoteNumber: '-',
      customerName: req.customerName,
      customerPhone: '',
      city: (data.customers || []).find(c => c.name === req.customerName)?.city || '',
      requestChannel: 'whatsapp',
      status: 'gonderildi',
      items: [],
      totalAmount: amount,
      currency,
      amountTry: currency === 'TRY' ? amount : 0,
      amountUsd: currency === 'USD' ? amount : 0,
      amountEur: currency === 'EUR' ? amount : 0,
      validUntil: new Date(now.getTime() + 5 * 86400000).toISOString().slice(0, 10),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      createdBy: currentRole,
      assignedTo: 'istanbul',
      notes: [`Excel teklif: ${file.name} (dosya talepte)`, req.note ? `Talep notu: ${req.note}` : ''].filter(Boolean).join('\n'),
    };
    linkReqRef.current = req.id;
    handleSaveQuote(q);
  };

  // Mevcut teklifi düzenle / revize et
  const handleUpdateQuote = (edited: Quote, opts?: { fromPdf: boolean; fax?: string }) => {
    // Düzenleme açıkken başka cihazdan durum değiştiyse (onay/iptal) eski durum geri yazılmaz
    const latest = data.quotes.find(q => q.id === edited.id);
    edited = { ...edited, items: keepItems(latest?.items, edited.items) };
    const merged = latest && editingQuote && edited.status === editingQuote.status && latest.status !== editingQuote.status
      ? { ...edited, status: latest.status, lostReason: latest.lostReason }
      : edited;
    const updated: Quote = latest ? { ...merged, rev: nextRev(latest, merged) } : merged;
    // İstenen revize düzeltildi: yeniden kontrole düşer (sunucu da aynısını yazar)
    if (latest && !profile.isAdmin && isReviseAsked(latest) && JSON.stringify([latest.items, latest.totalAmount, latest.paymentTerm, latest.customerName, latest.quoteNumber, latest.city, latest.notes || '']) !== JSON.stringify([updated.items, updated.totalAmount, updated.paymentTerm, updated.customerName, updated.quoteNumber, updated.city, updated.notes || ''])) updated.reviewPending = true;
    const activity = logActivity(
      'Teklif Revize Edildi',
      `${updated.customerName} için ${updated.quoteNumber} nolu teklif güncellendi.`,
      'amber'
    );
    const customer = newCustomerFor(updated.customerName, updated.city, updated.customerContact, updated.customerPhone, opts?.fax);
    addCustomerLocally(customer);
    mutate(d => ({
      ...d,
      quotes: d.quotes.map(q => (q.id === updated.id ? updated : q)),
      activities: [activity, ...(d.activities || [])],
    }));
    persist([
      ...(customer ? [{ kind: 'upsert', entity: 'customers', record: customer } as PendingOp] : []),
      { kind: 'upsert', entity: 'quotes', record: updated },
      { kind: 'upsert', entity: 'activities', record: activity },
    ]);
    // Revize istenen teklif düzeltildi: talep yeniden onaya gider (teklif onaylanana dek Teklifler'de görünmez; talep açılır)
    const revReq = !profile.isAdmin && requests.find(r => r.quoteId === updated.id && r.checkState === 'revize');
    if (revReq) {
      upsertReq({ ...revReq, checkState: 'bekliyor' });
      patchRequest(revReq.id, { checkState: 'bekliyor' }).then(upsertReq).catch(() => undefined);
      setActiveTab('requests');
      setOpenRequestId(revReq.id);
    } else if (opts?.fromPdf) showSavedQuote(updated);
    markReviewed(updated);
  };

  // Update Quote Status
  // "Siparişe aldım": sunucu kim/ne zaman yazar, yöneticiye bildirim gider
  const markProcessed = async (quote: Quote): Promise<boolean> => {
    const { data: ok, error } = await supabase.rpc('mark_quote_processed', { p_id: quote.id });
    if (error) return false;
    const by = ok ? (profile.fullName || session.user.email || '') : (quote.processedBy || '');
    mutate(d => ({ ...d, quotes: d.quotes.map(q => q.id === quote.id ? { ...q, processedAt: new Date().toISOString(), processedBy: by } : q) }));
    return true;
  };

  const handleUpdateQuoteStatus = (id: string, status: QuoteStatus, lostReason?: string) => {
    const target = data.quotes.find(q => q.id === id);
    if (!target) return;
    // İptal = siparişe alınıp sonra iptal; nedensiz iptal edilmez
    if (status === 'iptal' && !lostReason?.trim()) return;
    // lostReason bekleyende "neden bekliyor", iptalde "iptal nedeni": durum değişince eskisi taşınmaz (yoksa iptalden dönen teklif Pasif olurdu)
    const now = new Date().toISOString();
    // Onaylayan/zaman sunucuda yazılır; ekranda hemen görünsün diye burada da doldurulur
    const approval = status === 'onaylandi' && target.status !== 'onaylandi'
      ? { approvedAt: now, approvedBy: profile.fullName || session.user.email || null, fxUsd: null, fxEur: null }
      : status === 'gonderildi' ? { approvedAt: null, approvedBy: null, fxUsd: null, fxEur: null } : {};
    if (status === 'onaylandi' && target.status !== 'onaylandi' || status === 'gonderildi') Object.assign(approval, { processedAt: null, processedBy: null });
    const updated: Quote = { ...target, ...approval, status, lostReason: lostReason !== undefined ? (lostReason || undefined) : status === target.status ? target.lostReason : undefined, updatedAt: now };
    const activity = logActivity(
      'Teklif Durumu Değişti',
      `${target.customerName} teklifi "${status}" durumuna alındı.${status === 'iptal' ? ` Neden: ${lostReason}` : ''}`,
      'indigo'
    );
    mutate(d => ({
      ...d,
      quotes: d.quotes.map(q => (q.id === id ? updated : q)),
      activities: [activity, ...(d.activities || [])],
    }));
    persist([
      { kind: 'upsert', entity: 'quotes', record: updated },
      { kind: 'upsert', entity: 'activities', record: activity },
    ]);
  };

  const patchReview = (id: string, p: Partial<Quote>) => mutate(d => ({ ...d, quotes: d.quotes.map(x => (x.id === id ? { ...x, ...p } : x)) }));
  // Yönetici "Revize iste": talebe bağlı teklif talepten, doğrudan yüklenen teklif kaydedene geri döner.
  // Müşteri onaylı teklifte sunucu aynı işlemde onayı da geri alır (quote_revise)
  const reviseQuote = async (q: Quote, note: string) => {
    const req = requests.find(r => r.quoteId === q.id && r.status !== 'iptal' && !r.deletedAt) ?? await fetchRequestByQuote(q.id);
    const approved = q.status === 'onaylandi';
    const back: Partial<Quote> = approved ? { status: 'gonderildi', lostReason: undefined, approvedAt: null, approvedBy: null, fxUsd: null, fxEur: null, processedAt: null, processedBy: null } : {};
    if (req && req.status !== 'iptal' && !req.deletedAt) {
      if (approved) {
        await requestQuoteRevise(q.id, note);
        // Önce talep (teklif Teklifler'den çekilir), sonra teklifin durumu
        const fresh = await fetchRequest(req.id).catch(() => null);
        upsertReq(fresh || { ...req, status: 'hazirlaniyor', checkState: 'revize', checkNote: note });
        patchReview(q.id, back);
        return;
      }
      upsertReq(await patchRequest(req.id, { status: 'hazirlaniyor', checkState: 'revize', checkNote: note }));
      return;
    }
    await requestQuoteRevise(q.id, note);
    patchReview(q.id, { ...back, reviewPending: false, reviewBy: q.reviewBy || q.ownerId || null, reviseNote: note, reviseBy: profile.fullName || session.user.email || null, reviseAt: new Date().toISOString() });
  };
  // Yanlışlıkla "Kontrol ettim": yeniden "Kontrol bekliyor" olur
  const undoReview = async (q: Quote) => {
    const req = requests.find(r => r.quoteId === q.id && r.status !== 'iptal' && !r.deletedAt) ?? await fetchRequestByQuote(q.id);
    if (req && req.status !== 'iptal' && !req.deletedAt) throw new Error('Bu teklif bir talebe bağlı; talepten "Revize iste" deyin.');
    await undoQuoteReviewed(q.id);
    patchReview(q.id, { reviewPending: true });
  };
  // Yanlış revize: teklif eski hâline döner ya da ara revize kaldırılır (sunucu yapar, sonuç yerine yazılır)
  const undoRevision = async (q: Quote, rev: number, back: boolean) => {
    if (loadOutbox().some(op => op.kind === 'upsert' && op.entity === 'quotes' && op.record.id === q.id)) {
      performSync();
      throw new Error('Son değişiklik henüz kaydediliyor; internet bağlantısını kontrol edip birazdan tekrar deneyin.');
    }
    const fresh = await undoQuoteRevision(q, rev, back);
    mutate(d => ({ ...d, quotes: d.quotes.map(x => (x.id === fresh.id ? fresh : x)) }));
  };
  const resubmit = async (q: Quote) => {
    await resubmitQuote(q.id);
    patchReview(q.id, { reviewPending: true, reviewBy: profile.id });
  };

  // Yönetici, ekibin yüklediği teklifi kontrol etti (Kontrol ettim / PDF gönderdi / revize etti): "Kontrol bekliyor" kalkar
  const markReviewed = (q: Quote) => {
    if (!profile.isAdmin || !(q.reviewPending || q.reviseNote)) return;
    patchReview(q.id, { reviewPending: false, reviseNote: null, reviseBy: null, reviseAt: null });
    setQuoteReviewed(q.id).catch(err => console.warn('Kontrol işareti kaldırılamadı', err));
  };

  // Delete Quote
  const handleDeleteQuote = (id: string) => {
    mutate(d => ({ ...d, quotes: d.quotes.filter(q => q.id !== id) }));
    persist([{ kind: 'delete', entity: 'quotes', id }]);
  };

  // Quick Notes handlers
  const handleSaveNote = (note: QuickNote) => {
    const saved: QuickNote = { ...note, updatedAt: new Date().toISOString() };
    mutate(d => {
      const exists = d.notes.some(n => n.id === saved.id);
      return {
        ...d,
        notes: exists ? d.notes.map(n => (n.id === saved.id ? saved : n)) : [saved, ...d.notes],
      };
    });
    persist([{ kind: 'upsert', entity: 'notes', record: saved }]);
  };

  const handleDeleteNote = (id: string) => {
    mutate(d => ({ ...d, notes: d.notes.filter(n => n.id !== id) }));
    persist([{ kind: 'delete', entity: 'notes', id }]);
  };

  // Tahsilat / harcama kayıtları
  const handleSaveCollection = (record: Collection) => {
    mutate(d => {
      const list = d.collections || [];
      const exists = list.some(c => c.id === record.id);
      return { ...d, collections: exists ? list.map(c => (c.id === record.id ? record : c)) : [record, ...list] };
    });
    persist([{ kind: 'upsert', entity: 'collections', record }]);
  };

  // İade formuyla sunucuda açılan İade satırı yalnız yerel listeye eklenir
  const addLocalCollection = (c: Collection) => mutate(d => ({ ...d, collections: [c, ...(d.collections || []).filter(x => x.id !== c.id)] }));

  const handleDeleteCollection = (id: string) => {
    mutate(d => ({ ...d, collections: (d.collections || []).filter(c => c.id !== id) }));
    persist([{ kind: 'delete', entity: 'collections', id }]);
  };

  const handleSaveExpense = (record: Expense) => {
    mutate(d => {
      const list = d.expenses || [];
      const exists = list.some(e => e.id === record.id);
      return { ...d, expenses: exists ? list.map(e => (e.id === record.id ? record : e)) : [record, ...list] };
    });
    persist([{ kind: 'upsert', entity: 'expenses', record }]);
  };

  const handleDeleteExpense = (id: string) => {
    mutate(d => ({ ...d, expenses: (d.expenses || []).filter(e => e.id !== id) }));
    persist([{ kind: 'delete', entity: 'expenses', id }]);
  };

  const handleSignOut = async () => {
    if (loadOutbox().length > 0 &&
      !confirm('Henüz buluta gönderilmemiş değişiklikler var. Çıkış yaparsanız bu değişiklikler kaybolur. Devam edilsin mi?')) {
      return;
    }
    clearLocalCache();
    await releasePushOwner();
    await supabase.auth.signOut({ scope: 'local' });
  };


  // Ayrı kayıt olarak girilmiş eski revizyonlar ("63470" → "63470-R1"): listelerde, bekleyenlerde ve raporlarda sayılmaz
  const superseded = useMemo(() => supersededMap(data.quotes), [data.quotes]);
  // Onay bekleyen / revize istenen talep teklifleri onaylanana dek Teklifler'de ve özetlerde görünmez
  // Talepler inene kadar cihazdaki son bilinenler de gizli kalır (açılışta bir an görünüp kaybolmasın)
  const hasHeld = useCallback((id: string) => requests.some(r => r.quoteId === id), [requests]);
  const heldIds = useFirstIds(profile.id, 'held', 'requests', reqReady, requests.filter(r => r.quoteId && isHeld(r)).map(r => r.quoteId!), hasHeld);
  const heldKey = heldIds.join('|');
  const heldQuotes = useMemo(() => new Set(heldKey ? heldKey.split('|') : []), [heldKey]);
  const liveQuotes = useMemo(() => (superseded.size || heldQuotes.size ? data.quotes.filter(q => !superseded.has(q.id) && !heldQuotes.has(q.id)) : data.quotes), [data.quotes, superseded, heldQuotes]);
  // Bekleyen işler: bana atanan açık talepler, (yöneticiyse) kontrol bekleyen teklifler → menüde ve uygulama simgesinde sayı
  // Talepler rozeti: bana atanan açık talepler + bakılmamış yeni talep / gelen teklif / istenen revize (her talep bir kez)
  useSeenSync(profile.id);
  const reqNews = useRequestNews(requests, profile.id, profile.isAdmin);
  // Bakılmamış revize: talebe bağlıysa Talepler'de, değilse Teklifler'de sayılır
  const quoteNews = useQuoteNews(data.quotes, profile.id, profile.isAdmin);
  // Sayılar açılışta son bilinen hâliyle hemen yanar, listeler inince gerçeği yerine geçer (lib/firstCounts.ts)
  const hasReq = (id: string, at?: number) => isFresh(requests.find(r => r.id === id)?.updatedAt, at);
  // Kapalıyken/arka planda düşen bildirimin sayısı liste inmeden yanar; bilgi bildirimleri (iptal, hazırlanıyor…) sayılmaz
  const requestOfPush = (p: PushSeen) => {
    const q = profile.isAdmin && idOfPush(p, 'open-quote', /Revize yüklendi|Teklif yüklendi/);
    return q ? requests.find(r => r.quoteId === q)?.id : idOfPush(p, 'open-request', /Yeni müşteri talebi|bekliyor|Bekleyen talep|Revize/);
  };
  const reqCounted = reqReady && !!loadMarks(profile.id);
  const myOpenRequests = useFirstIds(profile.id, 'requests', 'requests', reqCounted, requests.filter(r => reqNews.has(r.id) || (r.status !== 'iptal' && !!r.quoteId && quoteNews.has(r.quoteId)) || (r.assignedTo === profile.id && (r.status === 'yeni' || r.status === 'hazirlaniyor'))).map(r => r.id), hasReq, requestOfPush).length;
  // Talebin teklifi teklif penceresinden açıldıysa (ör. bildirimden) talebe de bakılmış sayılır
  const seenByQuote = detailQuote ? requests.find(r => r.quoteId === detailQuote.id) : undefined;
  useEffect(() => { if (seenByQuote) markRequestSeen(seenByQuote, profile.id, profile.isAdmin); }, [seenByQuote, profile.id, profile.isAdmin]);
  // Düzenleme ya da resmi teklif penceresinden bakıldıysa da söner (detay penceresi kendisi söndürür)
  const viewedId = editingQuote?.id || printableQuote?.id;
  const viewed = viewedId ? data.quotes.find(q => q.id === viewedId) : undefined;
  useEffect(() => { markQuoteSeen(viewed); }, [viewed?.id, viewed?.revisedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const linkedIds = new Set(requests.map(r => r.quoteId));
  const localIn = data.quotes.length > 0 || !!syncStatus.lastSyncedAt;
  // Revizenin talebe bağlı olup olmadığı talepler inince belli olur; o ana kadar burada sayılmaz (sayı bir an yanıp Talepler'e geçiyordu)
  const reqKnown = !canReq || reqReady;
  const hasReview = (id: string, at?: number) => (at || !quoteNews.has(id)) && isFresh(data.quotes.find(q => q.id === id)?.updatedAt, at);
  const reviewOfPush = (p: PushSeen) => { const q = idOfPush(p, 'open-quote', /Kontrol bekleyen|Revize (yüklendi|istendi)/); return q && reqKnown && !linkedIds.has(q) ? q : null; };
  const reviewCount = useFirstIds(profile.id, 'review', 'data', localIn && reqKnown, liveQuotes.filter(q => (profile.isAdmin ? q.reviewPending || (reqKnown && quoteNews.has(q.id) && !linkedIds.has(q.id)) : q.reviewBy === profile.id && isReviseAsked(q))).map(q => q.id), hasReview, reviewOfPush).length;
  const hasNote = (id: string, at?: number) => isFresh(data.notes.find(n => n.id === id)?.updatedAt, at);
  const myOpenTasks = useFirstIds(profile.id, 'tasks', 'data', localIn, data.notes.filter(n => !n.done && n.assignedTo === profile.id).map(n => n.id), hasNote, p => idOfPush(p, 'open-note', /Yeni görev/)).length;
  // Sipariş bekleyen: onaylanmış, henüz "Siparişe aldım" denmemiş (ekipte menü/simge sayısına eklenir)
  const takesOrders = !profile.isAdmin && can(profile, 'quotes', 'edit');
  const hasQuote = (id: string, at?: number) => isFresh(data.quotes.find(q => q.id === id)?.updatedAt, at);
  const orderWaiting = useFirstIds(profile.id, 'orders', 'data', localIn, takesOrders ? liveQuotes.filter(isOrderWaiting).map(q => q.id) : [], hasQuote, p => (takesOrders ? idOfPush(p, 'open-quote', /işleme al/) : null)).length;
  // Satın alma: takibi bende olan, termini bugün ya da geçmiş açık siparişler
  const hasPo = (id: string, at?: number) => isFresh(purchases.find(p => p.id === id)?.updatedAt, at);
  const myUrgentPo = useFirstIds(profile.id, 'purchases', 'purchases', poReady, purchases.filter(p => isUrgentFor(p, profile.id)).map(p => p.id), hasPo, p => idOfPush(p, 'open-purchase', /Gecikme sebebi/)).length;
  const navBadge: Partial<Record<ActiveTab, number>> = { requests: myOpenRequests, quotes: reviewCount + orderWaiting, notes: myOpenTasks, purchases: myUrgentPo, messages: chatCounts.badge };
  const navSections = MENU_ORDER.filter(tabAllowed).map(id => ({ id, ...SECTION_META[id], title: MENU_TITLE[id] || SECTION_META[id].title, badge: navBadge[id] || 0 }));
  // Bildirim kutusu: gönderilen bildirimlerin kaydı; dokununca bildirimdeki adres uygulama içinde açılır
  const inbox = useInbox(profile.id);
  const [notifOpen, setNotifOpen] = useState(false);
  const openNotif = (n: HomeNotif) => {
    const p = new URLSearchParams((n.url || '').split('?')[1] || '');
    const ch = p.get('open-chat');
    if (ch) { setNotifOpen(false); setOpenChatId(ch); return; }
    if (p.has('mikro-check')) { if (canMikro) setMikroCheck('ozet'); return; }
    const q = p.get('open-quote'), r = p.get('open-request'), nt = p.get('open-note'), po = p.get('open-purchase');
    // Gün sonu raporu (eski bildirimlerde adres yok: başlıktan ve bildirim gününden)
    const dr = p.get('day-report') || (/Bugün ekip/.test(n.title) ? new Date(n.at).toLocaleDateString('sv-SE') : null);
    if (dr && profile.isAdmin) { setDayReport(dr); return; }
    // Bildirim kutusu açık kalır; ilgili kayıt üstünde geniş pencerede açılır, kapatınca bildirimlere dönülür
    if (q) setOpenQuoteId(q);
    else if (r) {
      const x = requests.find(y => y.id === r);
      if (x) setOverReq(x);
      // Uygulama kapalıyken bildirimle açılış: cihazdaki son hâli hemen, güncel hâli gelince yerine geçer
      const shown = x ? null : knownRequest(r);
      if (shown) setOverReq(shown);
      // Bellekteki talep eski olabilir (bildirim ondan yeni): her zaman güncel hali okunur; teklifi cihazda yoksa indirilir
      openedRequest(r).then(y => {
        // Sunucuda artık yoksa cihazdaki eski hâli de kapanır
        if (!y) { if (!x) setOverReq(o => (o?.id === r ? null : o)); return; }
        upsertReq(y);
        // Bu arada kapatıldıysa yeniden açılmaz
        if (!x) setOverReq(o => (o ? (o.id !== r ? o : y) : shown ? null : y));
        if (y.quoteId && !data.quotes.some(z => z.id === y.quoteId)) performSync();
      }).catch(() => undefined);
    } else if (po && canPo) {
      if (purchases.some(y => y.id === po)) {
        setNotifPo(po);
        // Cihazdaki son hâli gösteriliyor: liste inmeden güncel hâli de istenir
        if (!poReady) openedPurchase(po).then(y => { if (y) upsertPo(y); }).catch(() => undefined);
      }
      else openedPurchase(po).then(y => { if (y) { upsertPo(y); setNotifPo(po); } }).catch(() => undefined);
    } else if (nt) setNotifNote(nt);
  };
  // Kutu açılınca liste de bildirimlerle aynı ana getirilir
  const openNotifs = () => { inbox.refresh(); refreshRequests(); refreshPurchases(); setNotifOpen(true); };
  // Telefondaki simgeler: bölümler + Bildirimler (sayfa değil, pencere açar)
  const phoneApps = [...navSections, notifApp(inbox.unread)];
  const openApp = (id: string) => (id === NOTIFS ? openNotifs() : setActiveTab(id as ActiveTab));
  const [notifPo, setNotifPo] = useState<string | null>(null);
  // Gün sonu raporundaki kayda dokununca: raporun üstünde açılır (sayfa değişmez)
  const openDayRecord = (e: 'quotes' | 'quote_requests' | 'purchase_orders', id: string) => {
    if (e === 'quotes') showQuote(id);
    else if (e === 'quote_requests') openNotif({ id: '', title: '', at: '', read: true, kind: 'request', url: `/?open-request=${id}` });
    else openNotif({ id: '', title: '', at: '', read: true, kind: 'po', url: `/?open-purchase=${id}` });
  };
  // Gün sonu raporu: bildirimden (/?day-report=YYYY-MM-DD) ya da bildirim kutusundan açılır (yalnız yönetici)
  const [dayReport, setDayReport] = useState<string | null>(() => profile.isAdmin ? new URLSearchParams(window.location.search).get('day-report') : null);
  useEffect(() => { if (new URLSearchParams(window.location.search).has('day-report')) window.history.replaceState(window.history.state, '', '/'); }, []);
  const [notifNote, setNotifNote] = useState<string | null>(null);
  const notifPoLive = notifPo ? purchases.find(x => x.id === notifPo) || null : null;
  // Sayılar inmeden simgedeki sayıya dokunulmaz (açılışta silinip geri geliyordu)
  const countsReady = (!canReq || reqCounted) && (!canPo || poReady) && (!tabAllowed('messages') || chatCounts.ready) && localIn;
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    const total = myOpenRequests + reviewCount + myOpenTasks + orderWaiting + myUrgentPo + chatCounts.waiting;
    if (!nav.setAppBadge || !countsReady) return;
    (total > 0 ? nav.setAppBadge(total) : nav.clearAppBadge?.())?.catch(() => undefined);
  }, [countsReady, myOpenRequests, reviewCount, myOpenTasks, orderWaiting, myUrgentPo, chatCounts.waiting]);
  const userEmail = session.user.email || '';
  // Bu cihazın bildirim kaydı başka hesapta kalmışsa giriş yapan kişiye geçir
  useEffect(answerChatOpen, []);
  // Uygulama açıkken telefonun bildirimine dokunulursa kayıt bulunulan sayfanın üstünde açılır
  openPushRef.current = url => {
    markNotifOpened(url);
    const p = new URLSearchParams(url.split('?')[1] || '');
    const q = p.get('open-quote'), nt = p.get('open-note');
    // Kayıt bildirimden yeni olabilir: cihazda yoksa değişenler indirilir, gelince açılır
    if ((q && !data.quotes.some(x => x.id === q)) || (nt && !data.notes.some(x => x.id === nt))) performSync();
    openNotif({ id: '', title: '', at: new Date().toISOString(), read: true, kind: 'other', url });
  };
  useEffect(() => listenNotificationOpen(url => openPushRef.current(url), startedFromNotif), [startedFromNotif]);
  useEffect(() => { syncPushOwner(userEmail).catch(() => {}); }, [userEmail]);
  const userName = profile.fullName || userEmail.split('@')[0] || 'Kullanıcı';
  const roleLabel = profile.isAdmin ? 'Yönetici' : 'Kullanıcı';
  // Cari kartı bulunulan sayfanın üstünde açar (kapanınca sayfa yerinde kalır); kayıtlı müşteri değilse Müşteriler'e gider
  const openCustomerOver = (name: string, range?: CardRange) => {
    const c = findCustomer(data.customers, name);
    if (c) { setOverRange(range); setOverCustomer(c.name); } else { setFocusCustomer(name); setActiveTab('customers'); }
  };
  const toolAllow = { quote: can(profile, 'quotes', 'edit'), collection: can(profile, 'collections', 'edit'), expense: can(profile, 'expenses', 'edit') };
  const tools = toolList(tabAllowed('quotes'));
  const canRemove = allowed(profile, 'remove');
  const canCustomers = can(profile, 'customers', 'edit');
  const noRemove = () => setShareError('Kayıt silme yetkiniz yok. Yöneticinizden isteyin.');
  const openTool = (m: ToolMode) => { setToolMode(m); try { localStorage.setItem('home-assistant', m); } catch { /* */ } };

  // Klavye kısayolları (bilgisayarda): N = yeni teklif, / = ara. Yazı yazılırken ya da pencere açıkken çalışmaz.
  const shortcutRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  shortcutRef.current = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (isNewQuoteOpen || editingQuote || printableQuote || toolMode || document.querySelector('.fixed.inset-0')) return;
    if ((e.key === 'n' || e.key === 'N') && can(profile, 'quotes', 'edit')) { e.preventDefault(); setIsNewQuoteOpen(true); }
    else if (e.key === '/') { e.preventDefault(); openTool('search'); }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => shortcutRef.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  // Sayfa başlığı bandındaki özet rakamlar (cihazdaki veriden)
  const olderVersions = useMemo(() => {
    const m = new Map<string, Quote[]>();
    data.quotes.forEach(q => { const live = superseded.get(q.id); if (live) m.set(live.id, [...(m.get(live.id) || []), q]); });
    return m;
  }, [data.quotes, superseded]);
  const liveData = useMemo(() => ({ ...data, quotes: liveQuotes }), [data, liveQuotes]);
  // PDF'te ekrandaki numara ("69349-R2") yazılır
  const printQuote = (q: Quote) => setPrintableQuote({ ...q, quoteNumber: quoteNo(q) });
  const rates = useRates(data.quotes);
  const [quoteView, setQuoteView] = useState<QuoteView | null>(null);
  const [ledgerView, setLedgerView] = useState<LedgerView | null>(null);
  // Şahsi harcamalar ana sayfaya ve rapora girmez
  const companyExp = useMemo(() => companyExpenses(data.expenses || []), [data.expenses]);
  const headStats = useMemo(() => activeTab === 'home' ? [] : pageStats(activeTab, liveData, rates, undefined, activeTab === 'quotes' ? quoteView : null, ledgerView), [activeTab, liveData, rates, quoteView, ledgerView]);
  // "Yeni …" düğmeleri bandın altında değil, her listenin arama kutusunun yanında (NewButton)

  return (
    <ChatProvider meId={profile.id} name={userName.split(' ')[0]} enabled={tabAllowed('messages')} isAdmin={profile.isAdmin} openId={openChatId} onCounts={setChatCounts}>
    <div className="min-h-screen bg-gradient-to-br from-[#eef4fb] via-[#F1F6FC] to-[#eaf1fa] text-slate-900 flex flex-col pb-[calc(96px+env(safe-area-inset-bottom,0px))] md:pb-8 md:pl-60">

      <Sidebar
        sections={navSections}
        active={activeTab}
        onOpen={id => setActiveTab(id as ActiveTab)}
        onHome={goHome}
        onNotifs={openNotifs}
        unread={inbox.unread}
        tools={<BandTools syncStatus={syncStatus} onSync={() => performSync(true)} onSignOut={handleSignOut} userEmail={userEmail} />}
        userName={userName}
        userEmail={userEmail}
        roleLabel={roleLabel}
      />

      <UpdateBanner />

      {/* Bilgisayar/tablette üst çubuk yok: ara, eşitle, bildirim, kılavuz, çıkış sol menünün altında; sürüm koyu bantta */}
      <div className="vt-header sticky top-0 z-30 md:hidden">
      <Header
        syncStatus={syncStatus}
        onTriggerSync={() => performSync(true)}
        onHome={goHome}
        userName={userName}
        userEmail={userEmail}
        roleLabel={roleLabel}
        onSearch={() => openTool('search')}
      />
      </div>

      {/* Main App Content Area */}
      <main className="vt-page max-w-7xl w-full mx-auto px-3 sm:px-6 pt-4 sm:pt-6 flex-1 min-w-0">
        {rejected.length > 0 && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 text-red-800 text-sm p-3 flex gap-3 items-start">
            <div className="flex-1 min-w-0">
              <div className="font-semibold mb-1">Bazı değişiklikler sunucuya kaydedilemedi</div>
              <ul className="list-disc pl-5 space-y-0.5 break-words">{rejected.map((r, i) => <li key={i}>{r}</li>)}</ul>
            </div>
            <button onClick={() => setRejected([])} className="text-red-700 font-semibold text-xs px-2 py-1 rounded hover:bg-red-100">Kapat</button>
          </div>
        )}

        {/* Ana sayfa: bir kez kurulur, başka sayfadayken gizlenir (silinmez) ve yeniden çizilmez (KeepAlive);
            dönüşte sıfırdan kurulmadığı için hemen gelir, seçili dönem korunur */}
        {opening && <NotifCover label={START_LABEL} />}
        {homeReady && (
          <div className={activeTab === 'home' ? undefined : 'hidden'}>
          <KeepAlive active={activeTab === 'home'}>
          <SimpleHome
              quotes={liveQuotes}
              customers={data.customers || []}
              collections={data.collections || []}
              expenses={companyExp}
              sections={MENU_ORDER.filter(tabAllowed)}
              onOpen={setActiveTab}
              onOpenQuotes={v => { setQuoteFilter(v.status); setQuoteRange(v.from || v.to ? { from: v.from, to: v.to, by: v.by } : null); setActiveTab('quotes'); }}
              onOpenQuote={showQuote}
              onOpenQuoteOver={showQuote}
              onShowQuote={showQuote}
              canAdd={{ quote: can(profile, 'quotes', 'edit'), collection: can(profile, 'collections', 'edit'), expense: can(profile, 'expenses', 'edit') }}
              onNewRequest={() => { setSharedReq({}); setActiveTab('requests'); }}
              onNewCollection={() => { setLedgerStartNew('collections'); setActiveTab('collections'); }}
              onNewExpense={() => { setLedgerStartNew('expenses'); setActiveTab('expenses'); }}
              onOpenCustomer={name => { setFocusCustomer(name); setActiveTab('customers'); }}
              showBalances={can(profile, 'collections') && allowed(profile, 'balances')}
              userName={userName}
              tools={tools}
              onOpenTool={openTool}
              reviewQuotes={liveQuotes.filter(q => (profile.isAdmin ? q.reviewPending : q.reviewBy === profile.id && isReviseAsked(q)))}
              myRequests={requests.filter(r => r.assignedTo === profile.id && (r.status === 'yeni' || r.status === 'hazirlaniyor'))}
              onOpenRequest={id => setOpenRequestId(id)}
              purchases={canPo ? purchases : undefined}
              meId={profile.id}
              onOpenPurchase={id => setOpenPurchaseId(id)}
              onSetStatus={can(profile, 'quotes', 'edit') ? handleUpdateQuoteStatus : undefined}
              syncStatus={syncStatus}
              onSync={() => performSync(true)}
              onSignOut={handleSignOut}
              userEmail={userEmail}
              launcher={{ apps: phoneApps, onOpenApp: openApp, notifs: inbox.items, onOpenNotifs: openNotifs,
                draft: { notes: data.notes, meId: profile.id, requests, purchases: canPo ? purchases : [], reqReady: reqKnown, poReady: !canPo || poReady, onDayReport: profile.isAdmin ? () => setDayReport(new Date().toLocaleDateString('sv-SE')) : undefined } }}
            />
          </KeepAlive>
          </div>
        )}

        {/* Bölüm başlığı: geri / ana sayfa */}
        {/* Malzemeler başlığını kendisi çizer (Excel düğmesi ve sunucudan sayılan kutular) */}
        {activeTab !== 'home' && activeTab !== 'materials' && (
          <PageHeader
            title={SECTION_META[activeTab].title}
            subtitle={SECTION_SUB[activeTab]}
            icon={SECTION_META[activeTab].icon}
            tone={SECTION_META[activeTab].tone}
            onBack={goBack}
            onHome={goHome}
            stats={headStats}
            statsLine
            statsRow={activeTab === 'collections' || activeTab === 'expenses' || activeTab === 'quotes'}
            hero={HERO_IMG[activeTab]}
          />
        )}
        

        <Suspense fallback={<PageSpinner />}>
        {activeTab === 'requests' && (
          <RequestsPanel
            canDelete={profile.isAdmin}
            isAdmin={profile.isAdmin}
            onEditQuote={id => { const q = data.quotes.find(x => x.id === id); if (q) { setQuoteRaised(true); setEditingQuote(q); } }}
            onApproved={id => { const q = data.quotes.find(x => x.id === id); if (q) markReviewed(q); }}
            onReviseApproved={profile.isAdmin ? reviseQuote : undefined}
            requests={requests}
            ready={reqReady}
            poReady={!canPo || poReady}
            customers={data.customers || []}
            quotes={data.quotes}
            purchases={purchases}
            meId={profile.id}
            assignees={assignees}
            canEdit={can(profile, 'quotes', 'edit')}
            onSaved={r => upsertReq(r)}
            onDraft={openDraftFromRequest}
            onExcelQuote={handleExcelQuote}
            onOpenQuote={showQuote}
            openId={openRequestId}
            onOpenedId={() => setOpenRequestId(null)}
            shared={sharedReq}
            onSharedUsed={() => setSharedReq(null)}
          />
        )}

        {activeTab === 'purchases' && (
          <PurchasesPanel
            orders={purchases}
            ready={poReady}
            customers={data.customers || []}
            quotes={data.quotes}
            meId={profile.id}
            people={poPeople}
            canEdit={can(profile, 'purchases', 'edit')}
            canDelete={profile.isAdmin}
            onSaved={upsertPo}
            onOpenQuote={openQuoteOverPanel}
            openId={openPurchaseId}
            onOpenedId={() => setOpenPurchaseId(null)}
          />
        )}

        {activeTab === 'receipts' && (
          <ReceiptsPanel collections={data.collections || []} userName={userName} canSign={can(profile, 'collections', 'edit')} canRemove={canRemove && can(profile, 'collections', 'edit')} />
        )}

        {activeTab === 'posuppliers' && (
          <PoSuppliersPanel
            orders={purchases}
            ready={poReady}
            canEdit={can(profile, 'purchases', 'edit')}
            onOpenOrder={id => { setActiveTab('purchases'); setOpenPurchaseId(id); }}
            quotes={data.quotes}
            meId={profile.id}
            people={poPeople}
            canDelete={profile.isAdmin}
            onSaved={upsertPo}
            onOpenQuote={openQuoteOverPanel}
          />
        )}

        {/* Tab 1: Teklifler (Kanban & List) */}
        {activeTab === 'quotes' && (
          <QuoteManager
            quotes={liveQuotes}
            revised={quoteNews}
            requests={requests}
            onOpenRequestOf={canReq ? openRequestOf : undefined}
            onOpenCustomer={name => { const c = tabAllowed('customers') ? findCustomer(data.customers, name) : undefined; if (c) { setOverRange(undefined); setOverCustomer(c.name); } return !!c; }}
            currentRole={currentRole}
            onOpenNewQuote={() => setIsNewQuoteOpen(true)}
            canNew={toolAllow.quote}
            onMikroCheck={canMikro ? () => setMikroCheck('liste') : undefined}
            onUpdateQuoteStatus={handleUpdateQuoteStatus}
            onDeleteQuote={canRemove ? handleDeleteQuote : noRemove}
            onPrintQuote={printQuote}
            olderVersions={olderVersions}
            onEditQuote={setEditingQuote}
            onMarkReviewed={markReviewed}
            onRevise={reviseQuote}
            onUndoReview={undoReview}
            onUndoRevision={undoRevision}
            onResubmit={resubmit}
            onMarkProcessed={markProcessed}
            readOnly={!can(profile, 'quotes', 'edit')}
            statusFilter={quoteFilter}
            onStatusFilterChange={setQuoteFilter}
            focusQuote={focusQuote}
            onFocusBack={goHome}
            initialRange={quoteRange}
            onViewChange={setQuoteView}
          />
        )}

        {/* Müşteriler */}
        {activeTab === 'customers' && (
          <CustomersPanel
            customers={data.customers || []}
            collections={data.collections || []}
            showCollections={can(profile, 'collections') && allowed(profile, 'balances')}
            canEdit={canCustomers}
            canRemove={canRemove}
            onOpenQuote={can(profile, 'quotes') ? showQuote : undefined}
            onSaveCollection={can(profile, 'collections', 'edit') ? handleSaveCollection : undefined}
            currentRole={currentRole}
            quotes={liveQuotes}
            onSaveCustomer={handleSaveCustomer}
            onDeleteCustomer={handleDeleteCustomer}
            focusName={focusCustomer}
            onFocusHandled={() => setFocusCustomer(null)}
            openMikro={openMikro}
            onMikroHandled={() => setOpenMikro(false)}
            onCreateQuoteForCustomer={toolAllow.quote ? c => { setQuoteCustomer(c); setIsNewQuoteOpen(true); } : undefined}
          />
        )}

        {activeTab === 'messages' && (
          <MessagesPanel requests={requests} quotes={data.quotes} customers={data.customers || []} purchases={purchases}
            meId={profile.id} isAdmin={profile.isAdmin} canEdit={can(profile, 'quotes', 'edit')}
            onOpenRequest={r => setOverReq(r)} onOpenQuote={showQuote} onOpenPurchase={setNotifPo}
            onOpenCustomer={tabAllowed('customers') ? name => { setFocusCustomer(name); setActiveTab('customers'); } : undefined}
            onRevise={async (r, note) => {
              const q = data.quotes.find(x => x.id === r.quoteId);
              if (q?.status === 'onaylandi') return reviseQuote(q, note);
              upsertReq(await patchRequest(r.id, { status: 'hazirlaniyor', checkState: 'revize', checkNote: note }));
            }}
            onApprove={async r => { upsertReq(await patchRequest(r.id, { status: 'yuklendi', checkState: 'onaylandi' })); const q = data.quotes.find(x => x.id === r.quoteId); if (q) markReviewed(q); }}
            onFixQuote={id => { const q = data.quotes.find(x => x.id === id); if (q) { setQuoteRaised(true); setEditingQuote(q); } }} />
        )}

        {/* Tab 4: Notlar */}
        {activeTab === 'notes' && (
          <QuickNotesPanel
            notes={data.notes}
            currentRole={currentRole}
            onSaveNote={handleSaveNote}
            onDeleteNote={canRemove ? handleDeleteNote : noRemove}
            meId={profile.id}
          />
        )}

        {/* Yapılan Tahsilatlar */}
        {activeTab === 'collections' && (
          <LedgerPanel
            kind="collections"
            records={data.collections || []}
            customers={data.customers || []}
            currentRole={currentRole}
            onSave={(r) => handleSaveCollection(r as Collection)}
            onDelete={canRemove ? handleDeleteCollection : noRemove}
            startNew={ledgerStartNew === 'collections'}
            canNew={toolAllow.collection}
            onStartNewHandled={() => setLedgerStartNew(null)}
            onViewChange={setLedgerView}
            userName={userName}
            quotes={liveQuotes}
            onLocalAdd={addLocalCollection}
          />
        )}

        {/* Yapılan Harcamalar */}
        {activeTab === 'returns' && (
          <ReturnsPanel
            customers={data.customers || []}
            quotes={liveQuotes}
            userName={userName}
            currentRole={currentRole}
            canEdit={toolAllow.collection}
            onLocalAdd={addLocalCollection}
          />
        )}

        {activeTab === 'expenses' && (
          <LedgerPanel
            kind="expenses"
            records={data.expenses || []}
            currentRole={currentRole}
            onSave={(r) => handleSaveExpense(r as Expense)}
            onDelete={canRemove ? handleDeleteExpense : noRemove}
            startNew={ledgerStartNew === 'expenses'}
            canNew={toolAllow.expense}
            onStartNewHandled={() => setLedgerStartNew(null)}
            onViewChange={setLedgerView}
          />
        )}

        {/* Malzemeler (fiyat kataloğu) */}
        {activeTab === 'materials' && <MaterialsPanel onBack={goBack} canAdd={can(profile, 'materials')} quotes={liveQuotes} onOpenQuote={can(profile, 'quotes') ? showQuote : undefined}
          purchases={canPo && poReady ? purchases : undefined} onOpenPurchase={setNotifPo} />}

        {activeTab === 'admin' && profile.isAdmin && <AdminPanel meId={profile.id} quotes={data.quotes} onOpenQuote={setOpenQuoteId} />}

        {/* Rapor */}
        {activeTab === 'reports' && (
          <ReportsPanel
            quotes={liveQuotes}
            collections={data.collections || []}
            expenses={companyExp}
            customers={data.customers || []}
            onOpenQuote={showQuote}
            onOpenCustomer={tabAllowed('customers') ? openCustomerOver : undefined}
          />
        )}

        </Suspense>
      </main>

      <BottomNav
        sections={phoneApps}
        primary={['quotes', 'customers', 'requests', 'messages'].filter(id => tabAllowed(id as ActiveTab))}
        active={activeTab}
        onOpen={openApp}
        onHome={goHome}
      />

      {notifOpen && <NotificationsModal items={inbox.items} ctx={{ meId: profile.id, isAdmin: profile.isAdmin, requests, quotes: data.quotes, purchases, notes: data.notes }} ready={reqKnown && (!canPo || poReady)} onRead={inbox.read} onOpen={openNotif} onClose={() => setNotifOpen(false)} />}
      {dayReport && <Suspense fallback={null}><DayReportModal day={dayReport} onClose={() => setDayReport(null)} onOpenRecord={openDayRecord} /></Suspense>}
      {toolMode && (
        <QuickToolsModal
          mode={toolMode}
          tools={tools}
          onMode={openTool}
          onClose={() => setToolMode(null)}
          quotes={liveQuotes}
          customers={data.customers || []}
          onOpenQuote={showQuote}
          onOpenCustomer={name => { setFocusCustomer(name); setActiveTab('customers'); }}
          ai={allowed(profile, 'ai')}
        />
      )}

      <Suspense fallback={null}>
      {/* MODALS */}
      {/* Mikro teklif listesiyle eksik kontrolü (teklif formu bunun üstünde açılır) */}
      {mikroCheck && (
        <MikroQuoteCheck key={mikroCheck} brief={mikroCheck === 'ozet'} meId={profile.id} quotes={data.quotes} customers={data.customers || []} onOpenQuote={showQuote} onClose={() => setMikroCheck(false)}
          onNewQuote={toolAllow.quote ? c => { setQuoteCustomer(c); setIsNewQuoteOpen(true); } : undefined} />
      )}
      {/* 1. New Quote Modal */}
      {isNewQuoteOpen && (
        <NewQuoteModal
          currentRole={currentRole}
          customers={data.customers || []}
          quotes={data.quotes}
          initialCustomer={quoteCustomer}
          raised={!!overCustomer}
          draft={quoteDraft}
          initialPdf={sharedPdf}
          pdfNotice={pdfNotice}
          onSaveQuote={handleSaveQuote}
          requireCheck={!!linkReqRef.current && !allowed(profile, 'reqAi')}
          onOpenExisting={(q, file) => {
            setIsNewQuoteOpen(false);
            setPdfNotice('');
            setQuoteCustomer(null);
            setQuoteDraft(null);
            setSharedPdf(file);
            setEditingQuote(q);
          }}
          onClose={() => {
            setIsNewQuoteOpen(false);
            setSharedPdf(null);
            setPdfNotice('');
            setQuoteCustomer(null);
            setQuoteDraft(null);
            linkReqRef.current = null;
          }}
        />
      )}

      {shareAsk && (() => {
        const sa = shareAsk;
        const asRequest = () => { setSharedReq({ file: sa.file, text: sa.text }); setActiveTab('requests'); setShareAsk(null); };
        // Teklif yalnız PDF'te ("PDF'ten doldur"); yazı/fotoğraf/Excel talep olarak girilir
        const asQuote = () => { setSharedPdf(sa.file || null); setIsNewQuoteOpen(true); setShareAsk(null); };
        const quoteOk = sa.pdf;
        // Mikro cari bakiye listesi (Excel / PDF): Müşteriler'de "Mikro bakiyesi" penceresi bu dosyayla açılır
        const mikroOk = !!sa.file && /\.(pdf|xlsx?)$/i.test(sa.file.name) && canCustomers
          && can(profile, 'collections', 'edit') && allowed(profile, 'balances');
        const asMikro = () => { setOpenMikro(sa.file!); setActiveTab('customers'); setShareAsk(null); };
        const kindName = sa.pdf ? 'PDF' : !sa.file ? 'yazı' : /^image\//.test(sa.file.type) ? 'fotoğraf' : 'dosya';
        const opts = [
          ...(canReq ? [{ k: 'request' as const, icon: '📥', title: 'Müşteri talebi', desc: 'Talepler\'e kaydet, birine ata; o hazırlasın', go: asRequest }] : []),
          ...(quoteOk ? [{ k: 'quote' as const, icon: '📄', title: 'Teklif hazırla', desc: 'PDF\'ten doldurup yeni teklif aç', go: asQuote }] : []),
          ...(mikroOk ? [{ k: 'mikro' as const, icon: '💰', title: 'Mikro cari bakiyeleri', desc: 'Mikro\'dan alınan bakiye listesini carilere işle', go: asMikro }] : []),
        ].sort((a, b) => (a.k === sa.guess ? -1 : b.k === sa.guess ? 1 : 0));
        if (!opts.length) return null;
        const preview = sa.file ? sa.file.name : (sa.text || '').slice(0, 120);
        return (
          <div className="fixed inset-0 z-[80] bg-black/40 flex items-end sm:items-center justify-center p-4" onClick={() => setShareAsk(null)}>
            <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3" onClick={e => e.stopPropagation()}>
              <div>
                <div className="text-base font-bold text-slate-800 dark:text-slate-100">Paylaşılan {kindName} ne için?</div>
                <div className="text-xs text-slate-500 line-clamp-2 break-words">{preview}</div>
              </div>
              {opts.map((o, i) => (
                <button key={o.k} onClick={o.go}
                  className={`w-full text-left rounded-xl border px-4 py-3 flex items-center gap-3 ${i === 0 && opts.length > 1 ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40' : 'border-slate-200 dark:border-slate-700'}`}>
                  <span className="text-2xl">{o.icon}</span>
                  <span className="flex-1">
                    <span className="block font-semibold text-slate-800 dark:text-slate-100">{o.title}{i === 0 && opts.length > 1 && <span className="ml-2 text-[10px] font-bold text-blue-600 uppercase">önerilen</span>}</span>
                    <span className="block text-xs text-slate-500">{o.desc}</span>
                  </span>
                </button>
              ))}
              <button onClick={() => setShareAsk(null)} className="w-full text-sm text-slate-500 py-1">Vazgeç</button>
            </div>
          </div>
        );
      })()}

      {shareError && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[70] bg-rose-600 text-white text-sm font-semibold px-4 py-2.5 rounded-xl shadow-lg flex items-center gap-3">
          {shareError}
          <button onClick={() => setShareError('')} className="font-black" aria-label="Kapat">✕</button>
        </div>
      )}

      {/* Teklif detay penceresi: her yerden aynı (Teklifler sayfası kendi içinde de aynısını açar) */}
      {overReqLive && (
        <RequestOverlay
          req={overReqLive}
          quotes={data.quotes}
          purchases={purchases}
          customers={data.customers || []}
          meId={profile.id}
          assignees={assignees}
          canEdit={can(profile, 'quotes', 'edit')}
          canDelete={profile.isAdmin}
          isAdmin={profile.isAdmin}
          onEditQuote={id => { const q = data.quotes.find(x => x.id === id); if (q) { setQuoteRaised(true); setEditingQuote(q); } }}
          onApproved={id => { const q = data.quotes.find(x => x.id === id); if (q) markReviewed(q); }}
          onReviseApproved={profile.isAdmin ? reviseQuote : undefined}
          onSaved={r => { upsertReq(r); if (r.deletedAt) setOverReq(null); }}
          onDraft={openDraftFromRequest}
          onExcelQuote={handleExcelQuote}
          onOpenQuote={showQuote}
          onClose={() => setOverReq(null)}
          wide
        />
      )}
      {/* Bildirimden açılan sipariş / not (bildirim kutusunun üstünde) */}
      {notifPoLive && (
        <PurchaseOverlay o={notifPoLive} orders={purchases} quotes={data.quotes} meId={profile.id} people={poPeople}
          canEdit={can(profile, 'purchases', 'edit')} canDelete={profile.isAdmin} onSaved={upsertPo} onOpenQuote={openQuoteOverPanel} onClose={() => setNotifPo(null)} />
      )}
      {notifNote && (
        <NoteOverlay notes={data.notes} currentRole={currentRole} onSaveNote={handleSaveNote} onDeleteNote={canRemove ? handleDeleteNote : noRemove}
          highlightId={notifNote} meId={profile.id} onClose={() => setNotifNote(null)} />
      )}
      {/* Cari kartı, Teklifler ve Rapor'un üstünde (kapanınca liste yerinde kalır) */}
      {overCustomer && (
        <Suspense fallback={null}>
          <CustomersPanel key={overCustomer} focusName={overCustomer} cardRange={overRange} onCardClose={() => setOverCustomer(null)}
            customers={data.customers || []} quotes={liveQuotes} collections={data.collections || []}
            showCollections={can(profile, 'collections') && allowed(profile, 'balances')} canEdit={canCustomers} canRemove={canRemove}
            currentRole={currentRole} onOpenQuote={showQuote} onSaveCustomer={handleSaveCustomer} onDeleteCustomer={handleDeleteCustomer}
            onSaveCollection={toolAllow.collection ? handleSaveCollection : undefined}
            onCreateQuoteForCustomer={toolAllow.quote ? c => { setQuoteCustomer(c); setIsNewQuoteOpen(true); } : undefined} />
        </Suspense>
      )}

      {detailQuote && (
        <QuoteDetailModal
          key={detailQuote.id}
          quote={detailQuote}
          quotes={liveQuotes}
          requests={requests}
          raised
          readOnly={!can(profile, 'quotes', 'edit')}
          older={olderVersions.get(detailQuote.id)}
          onClose={() => setDetailQuote(null)}
          onUpdateQuoteStatus={handleUpdateQuoteStatus}
          onDeleteQuote={canRemove ? handleDeleteQuote : noRemove}
          onPrintQuote={printQuote}
          onEditQuote={q => { setQuoteRaised(true); setEditingQuote(q); }}
          onMarkReviewed={markReviewed}
          onRevise={reviseQuote}
            onUndoReview={undoReview}
            onUndoRevision={undoRevision}
          onResubmit={resubmit}
          onMarkProcessed={markProcessed}
          onOpenCustomer={name => { setDetailQuote(null); if (activeTab === 'reports') { openCustomerOver(name); return; } setOverCustomer(null); setFocusCustomer(name); setActiveTab('customers'); }}
        />
      )}

      {/* Teklif düzenleme / revize */}
      {editingQuote && (
        <NewQuoteModal
          key={editingQuote.id}
          currentRole={currentRole}
          customers={data.customers || []}
          editQuote={editingQuote}
          raised={quoteRaised}
          quotes={data.quotes}
          initialPdf={sharedPdf}
          onSaveQuote={handleUpdateQuote}
          onPrint={() => printQuote(data.quotes.find(x => x.id === editingQuote.id) || editingQuote)}
          onClose={() => { setEditingQuote(null); setQuoteRaised(false); setSharedPdf(null); }}
        />
      )}

      {/* 3. Official Printable Quote Modal */}
      {printableQuote && (
        <PrintableQuoteModal
          quote={printableQuote}
          customer={(data.customers || []).find(c => c.name.trim().toLocaleLowerCase('tr') === printableQuote.customerName.trim().toLocaleLowerCase('tr'))}
          onClose={() => setPrintableQuote(null)}
          onSent={() => markReviewed(printableQuote)}
        />
      )}
      </Suspense>

      {/* Geciken siparişin sebebi yazılmadan uygulama kullanılamaz (yönetici hariç) */}
      {!profile.isAdmin && poReady && can(profile, 'purchases', 'edit') && lateReasonsOf(purchases, profile.id).length > 0 && (
        <Suspense fallback={null}><LateReasonGate orders={purchases} meId={profile.id} meName={profile.fullName} onSaved={upsertPo} /></Suspense>
      )}
    </div>
    </ChatProvider>
  );
}
