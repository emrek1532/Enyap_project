// Uygulama güncellemesi: yayındaki sürüm /version.json'dan okunur (Cloudflare'in statik dosyası;
// Supabase'e istek gitmez). Yeni sürüm önce arka planda eksiksiz iner (public/sw.js), inince ekranda
// "Yeni sürüm hazır · Güncelle" şeridi çıkar; açık uygulama o zamana kadar eski dosyalarıyla çalışır;
// sürüm numarasına tıklanınca elle de kontrol edilir.

type State = { latest: string | null; message: string | null; busy: boolean };
let state: State = { latest: null, message: null, busy: false };
const subs = new Set<(s: State) => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach(f => f(state)); };

export const getUpdateState = () => state;
export function subscribeUpdate(f: (s: State) => void) { subs.add(f); return () => { subs.delete(f); }; }

type Release = { version: string; commit: string };
/** Numara aynı olsa da yayın (commit) farklıysa yenidir: aynı numarayla iki yayın çıkınca ilkini alan cihaz eskide kalıyordu */
const isNewer = (r: Release) => r.version !== __APP_VERSION__ || (!!r.commit && !!__APP_COMMIT__ && r.commit !== __APP_COMMIT__);

/** Yayındaki sürüm (okunamazsa null) */
async function fetchLatest(): Promise<Release | null> {
  // Yanıtsız kalan istek sonraki kontrolleri kilitlemesin
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch('/version.json?v=' + Date.now(), { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) return null;
    const j = await res.json();
    return typeof j?.version === 'string' && j.version ? { version: j.version, commit: typeof j.commit === 'string' ? j.commit : '' } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

const wait = <T,>(ms: number, v: T) => new Promise<T>(r => setTimeout(() => r(v), ms));

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  try { return await navigator.serviceWorker?.getRegistration(); } catch { return undefined; }
}

type Ready = 'ready' | 'none' | 'failed' | 'slow';
/** Yeni sürümü indirtir ve inmesini bekler. none: indirilecek bir şey yok (zaten yüklü ya da service worker yok) */
async function download(reg: ServiceWorkerRegistration, ms: number): Promise<Ready> {
  if (reg.waiting && !reg.installing) {
    // Bekleyen sürümden de yenisi çıkmış olabilir; bakılamazsa bekleyen yeter
    await Promise.race([reg.update().catch(() => undefined), wait(5000, undefined)]);
    if (!reg.installing) return 'ready';
  } else if (!reg.installing) {
    const ok = await Promise.race([reg.update().then(() => true, () => false), wait(ms, false)]);
    if (!ok) return 'failed';
  }
  const sw = reg.installing;
  if (!sw) return reg.waiting ? 'ready' : 'none';
  return Promise.race([
    new Promise<Ready>(resolve => {
      const look = () => {
        if (sw.state === 'redundant') resolve(reg.waiting ? 'ready' : 'failed');
        else if (sw.state !== 'installing') resolve('ready');
      };
      sw.addEventListener('statechange', look);
      look();
    }),
    wait<Ready>(ms, 'slow'),
  ]);
}

/** İnmiş (bekleyen) sürüme geçer ve sayfayı yeniler. ms içinde geçilemezse false (sayfa yenilenmez) */
async function activate(reg: ServiceWorkerRegistration, ms: number): Promise<boolean> {
  const changed = new Promise<boolean>(r => navigator.serviceWorker.addEventListener('controllerchange', () => r(true), { once: true }));
  reg.waiting?.postMessage('skip-waiting');
  if (!await Promise.race([changed, wait(ms, false)])) return false;
  window.location.reload();
  return true;
}

/** Bozuk/eksik önbellekte son çare: sunucuya ulaşılıyorsa uygulama dosyaları silinip baştan indirilir (veriler durur) */
export async function hardReload() {
  try {
    if (await Promise.race([fetchLatest(), wait(6000, null)])) {
      const keys = await caches.keys();
      await Promise.all(keys.filter(k => k.startsWith('enyap-shell-')).map(k => caches.delete(k)));
    }
  } catch { /* yine de yenile */ }
  window.location.reload();
}

let checking = false;
let shown = ''; // şeridi gösterilen yayın
/** Arka plan kontrolü: yeni sürüm varsa indirir, hazır olunca şeridi gösterir */
export async function checkForUpdate(): Promise<void> {
  if (!navigator.onLine || checking || state.busy) return;
  checking = true;
  try {
    const v = await fetchLatest();
    if (!v || !isNewer(v) || (state.latest && shown === v.version + v.commit)) return;
    const reg = await registration();
    const r = reg?.active ? await download(reg, 120000) : 'none';
    if (r === 'ready' || r === 'none') { shown = v.version + v.commit; set({ latest: v.version }); }
  } finally {
    checking = false;
  }
}

let failed = 0;
/** Yeni sürüme geçer; inmemişse önce indirir. İnemezse uygulama eski sürümle çalışmaya devam eder */
export async function applyUpdate() {
  set({ busy: true, message: 'Yeni sürüm yükleniyor…' });
  const reg = await registration();
  if (!reg?.active) { window.location.reload(); return; }
  const r = await download(reg, 45000);
  if (r === 'ready') {
    // Eski service worker yerini bırakmazsa da yenilenir: yeni sürümün sayfası hazırdır (sw.js takeOver)
    if (!await activate(reg, 4000)) window.location.reload();
    return;
  }
  if (r === 'none') { window.location.reload(); return; }
  if (r === 'failed' && ++failed >= 2) { await hardReload(); return; }
  set({ busy: false, latest: null, message: r === 'slow'
    ? 'Yeni sürüm arka planda iniyor, hazır olunca haber verilecek.'
    : 'Yeni sürüm henüz inemedi. Çalışmaya devam edin, birazdan tekrar deneyin.' });
}

/** Açılışta inmiş bir sürüm bekliyorsa hemen ona geçilir (henüz iş yapılmıyor). Bildirim/paylaşım ile açılışta dokunulmaz */
async function applyWaitingAtStart() {
  const KEY = 'enyap-start-update';
  // Adres hemen okunur: uygulama bildirim adresini açar açmaz temizliyor, sonra bakılırsa yenileme kaydı kapatırdı
  const opened = !!window.location.search;
  const reg = await registration();
  if (!reg?.waiting || !reg.active) { sessionStorage.removeItem(KEY); return; }
  // Aynı sürümden ikinci kez denenmez (geçiş olmazsa yenileme döngüsüne girmesin)
  if (opened || sessionStorage.getItem(KEY) === __APP_VERSION__ + __APP_COMMIT__) return;
  sessionStorage.setItem(KEY, __APP_VERSION__ + __APP_COMMIT__);
  await activate(reg, 3000); // geçiş uzarsa kullanıcı çalışırken yenilenmez
}

/** Sürüm numarasına tıklanınca: yeni sürüm varsa yükle, yoksa "Güncelsiniz" */
export async function checkNow() {
  if (state.busy) return;
  set({ busy: true, message: 'Kontrol ediliyor…' });
  const v = await fetchLatest();
  if (v && isNewer(v)) { set({ latest: v.version }); await applyUpdate(); return; }
  set({ busy: false, message: v ? `Güncelsiniz · v${__APP_VERSION__}` : 'Sürüm kontrol edilemedi (bağlantı yok?)' });
  setTimeout(() => { if (!state.busy) set({ message: null }); }, 3000);
}

export const dismissUpdateMessage = () => set({ message: null });

/** Arka planda ara ara bakar (uygulama öne gelince, 5 dakikada bir) */
export function startUpdateWatch() {
  if (!import.meta.env.PROD) return;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(); });
  window.addEventListener('focus', () => { checkForUpdate(); });
  applyWaitingAtStart().catch(() => undefined);
  setInterval(checkForUpdate, 5 * 60 * 1000);
  setTimeout(checkForUpdate, 5000);
}
