// Enyap Isı Portalı service worker: uygulama kabuğunu önbelleğe alır,
// böylece portal mobilde çevrimdışıyken de açılır. Supabase istekleri önbelleğe alınmaz.
// Ad, derlemede sürümle değiştirilir (vite.config.ts versionFile); her sürümün dosyaları kendi önbelleğinde durur
const CACHE = 'enyap-shell-dev';
// WhatsApp vb. uygulamalardan "Paylaş" ile gelen PDF burada bekletilir, uygulama açılınca okunur
const SHARE_CACHE = 'enyap-share';
const SHELL = ['/icon.svg', '/logo.png', '/icon-192.png', '/icon-512.png', '/logo-splash.png'];
// Bu sürümün bütün ekran dosyaları; derlemede doldurulur (vite.config.ts versionFile). ENTRY: ana dosya
const ASSETS = [];
const ENTRY = '';

// Sunucu bulamadığı dosyanın yerine de index.html'i (200) döndürür: kod/stil diye HTML gelirse geçersizdir
const isHtml = (res) => /text\/html/i.test(res.headers.get('content-type') || '');
const goodAsset = (res) => !!res && res.ok && !isHtml(res);

async function cachedAsset(path) {
  for (const k of (await caches.keys()).filter((n) => n.startsWith('enyap-shell-')).reverse()) {
    const hit = await (await caches.open(k)).match(path);
    if (goodAsset(hit)) return hit;
  }
  return undefined;
}

// Yeni sürüm arka planda EKSİKSİZ iner; tek dosya bile eksikse kurulum iptal olur, eski sürüm çalışmaya
// devam eder ve sonraki kontrolde yeniden denenir. Değişmeyen dosyalar eski önbellekten kopyalanır (internet harcanmaz).
async function installShell() {
  const page = await fetch('/', { cache: 'reload' });
  const html = await page.text();
  if (!page.ok || (ENTRY && !html.includes(ENTRY))) throw new Error('Yayın henüz tamamlanmadı');
  const cache = await caches.open(CACHE);
  const queue = ASSETS.slice();
  const work = async () => {
    for (let path = queue.shift(); path; path = queue.shift()) {
      const res = (await cachedAsset(path)) || (await fetch(path, { cache: 'no-cache' }));
      if (!goodAsset(res)) throw new Error('Dosya eksik: ' + path);
      await cache.put(path, res);
    }
  };
  await Promise.all([1, 2, 3, 4, 5, 6].map(work));
  await Promise.all(SHELL.map((p) => cache.add(p).catch(() => undefined)));
  // Sayfa en son yazılır: dosyaları hazır olmayan sayfa hiç açılmaz
  await cache.put('/index.html', new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
}

// skipWaiting burada ÇAĞRILMAZ: açık uygulamanın altından dosyaları çekilmesin. Kullanıcı "Güncelle" deyince
// (lib/appUpdate.ts) ya da uygulama tamamen kapanıp açılınca yeni sürüme geçilir.
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const had = await caches.has(CACHE);
    try {
      await installShell();
    } catch (e) {
      if (!had) await caches.delete(CACHE); // yarım kalan indirme saklanmaz
      throw e;
    }
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') event.waitUntil(takeOver());
});

// Eski service worker bitmemiş bir işi yüzünden yerini bırakmayabilir ("Güncelle" sonrası hep eski sürüm açılıyordu).
// 1,5 sn'de geçilemezse yeni sürümün sayfası eski önbelleklere de yazılır: yenilemede yeni sürüm açılır,
// dosyalarını eski service worker da bulur (cachedAsset bütün önbelleklere bakar).
async function takeOver() {
  self.skipWaiting();
  await new Promise((ok) => setTimeout(ok, 1500));
  if (!self.registration.waiting) return;
  const page = await (await caches.open(CACHE)).match('/index.html');
  if (!page) return;
  for (const k of await caches.keys()) {
    if (k.startsWith('enyap-shell-') && k !== CACHE) await (await caches.open(k)).put('/index.html', page.clone());
  }
}

self.addEventListener('activate', (event) => {
  // Bir önceki sürümün dosyaları tutulur (başka sekmede hâlâ açık olabilir), daha eskiler silinir
  event.waitUntil(
    caches.keys().then((keys) => {
      const old = keys.filter((k) => k !== CACHE && k !== SHARE_CACHE);
      return Promise.all(old.slice(0, -1).map((k) => caches.delete(k)));
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const shareUrl = new URL(req.url);
  // Paylaş menüsünden gelen PDF: sakla, uygulamayı "yeni teklif" ile aç
  if (req.method === 'POST' && shareUrl.origin === self.location.origin && shareUrl.pathname === '/share-target') {
    event.respondWith((async () => {
      try {
        const form = await req.clone().formData();
        // Alan adı ne olursa olsun ilk dosyayı al
        let file = null;
        let text = '';
        for (const [k, v] of form.entries()) {
          if (v && typeof v !== 'string' && v.size > 0) { if (!file) file = v; }
          else if (typeof v === 'string' && (k === 'text' || k === 'title') && v.trim()) text = text ? `${text}\n${v.trim()}` : v.trim();
        }
        const isPdf = file && (/pdf/i.test(file.type || '') || /\.pdf$/i.test(file.name || ''));
        // WhatsApp yazısı / fotoğraf / Excel: müşteri talebi olarak açılır (Talepler → Talep gir)
        if ((file && !isPdf) || (!file && text)) {
          const cache = await caches.open(SHARE_CACHE);
          await cache.put('/shared-request', file
            ? new Response(file, { headers: { 'content-type': file.type || 'application/octet-stream', 'x-kind': 'file', 'x-file-name': encodeURIComponent(file.name || 'talep'), 'x-text': encodeURIComponent(text.slice(0, 2000)) } })
            : new Response(text, { headers: { 'content-type': 'text/plain; charset=utf-8', 'x-kind': 'text' } }));
          return Response.redirect('/?shared-request=1', 303);
        }
        if (file) {
          const cache = await caches.open(SHARE_CACHE);
          await cache.put('/shared-pdf', new Response(file, {
            headers: { 'content-type': file.type || 'application/pdf', 'x-file-name': encodeURIComponent(file.name || 'teklif.pdf') },
          }));
          return Response.redirect('/?shared-pdf=1', 303);
        }
      } catch (e) { /* okunamadı: sunucu denesin */ }
      // Dosya bulunamadı: sunucu da denesin (o da bulamazsa nedenini yazar)
      return fetch(req);
    })());
    return;
  }
  if (req.method !== 'GET') return;
  // Sürüm sorgusu en çok 6 sn: yanıtsız kalırsa service worker meşgul sayılır, yeni sürüme geçilemezdi
  if (shareUrl.origin === self.location.origin && shareUrl.pathname === '/version.json') {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 6000);
    event.respondWith(fetch(req.url, { cache: 'no-store', signal: ctl.signal })
      .catch(() => new Response('', { status: 504 })).finally(() => clearTimeout(t)));
    return;
  }
  // Sürüm kontrolü gibi "önbellek kullanma" denen istekler doğrudan ağa gider
  if (req.cache === 'no-store') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Uygulama ayar dosyası (manifest) her zaman sunucudan: telefon güncel paylaşım ayarını alsın
  if (url.pathname === '/manifest.webmanifest') return;

  // Sayfa açılışı: inmiş sürüm hemen açılır (ağ beklenmez, yayın sırasında yarım sürüm gelmez)
  if (req.mode === 'navigate') {
    const own = async () => (await caches.open(CACHE)).match('/index.html');
    event.respondWith((async () => {
      if (url.pathname === '/' || url.pathname === '/index.html') return (await own()) || fetch(req);
      return fetch(req).catch(async () => (await own()) || Response.error());
    })());
    return;
  }

  // Ekran dosyaları (adı içeriğe bağlı, hiç değişmez): önbellek, yoksa ağ; HTML gelirse "yok" sayılır, saklanmaz
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      const hit = await cachedAsset(url.pathname);
      if (hit) return hit;
      const res = await fetch(req);
      if (isHtml(res)) return new Response('', { status: 404 });
      if (res.ok) {
        const copy = res.clone();
        event.waitUntil(caches.open(CACHE).then((c) => c.put(url.pathname, copy)).catch(() => undefined));
      }
      return res;
    })());
    return;
  }

  // Diğer statik dosyalar (resim vb.): bu sürümün önbelleği; eski sürümden geldiyse arka planda tazelenir.
  // Tazeleme 3 sn ile sınırlı: yanıtsız kalan istek service worker'ı meşgul tutup yeni sürüme geçişi bekletiyordu
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const own = await cache.match(req);
    if (own) return own;
    const save = (res) => {
      if (res.ok && !isHtml(res)) {
        const copy = res.clone();
        event.waitUntil(cache.put(req, copy).catch(() => undefined));
      }
      return res;
    };
    const old = await caches.match(req);
    if (!old) return save(await fetch(req));
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 3000);
    event.waitUntil(fetch(req, { signal: ctl.signal }).then(save).catch(() => undefined).finally(() => clearTimeout(t)));
    return old;
  })());
});

// Önde açık olan sayfaya sorar: bu konuşma şu an ekranda mı? (cevap gelmezse hayır)
const chatOnScreen = async (thread) => {
  const wins = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((w) => w.focused);
  const ask = (w) => new Promise((ok) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => ok(e.data === true);
    setTimeout(() => ok(false), 400);
    w.postMessage({ type: 'chat-open?', thread }, [ch.port2]);
  });
  return (await Promise.all(wins.map(ask))).some(Boolean);
};

// Düşen bildirimler yazılır (son 30): uygulama kapalıyken gelenler açılışta ağ beklemeden sayılır (lib/firstCounts.ts)
let logging = Promise.resolve();
const logPush = (d) => (logging = logging.then(async () => {
  const c = await caches.open(SHARE_CACHE);
  const hit = await c.match('/pushes');
  const old = hit ? await hit.json().catch(() => []) : [];
  await c.put('/pushes', new Response(JSON.stringify([...old, { url: d.url || '/', title: d.title || '', body: d.body || '', tag: d.tag || '', at: Date.now() }].slice(-30))));
}).catch(() => undefined));

// Bildirim (teklif hatırlatma): sunucudan gelir, uygulama kapalıyken de gösterilir
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { title: 'Enyap', body: event.data ? event.data.text() : '' }; }
  // Uygulama simgesindeki sayı (bekleyen talep + kontrol bekleyen teklif); uygulama kapalıyken de güncellenir
  const setBadge = typeof d.badge === 'number' && self.navigator && 'setAppBadge' in self.navigator
    ? (d.badge > 0 ? self.navigator.setAppBadge(d.badge) : self.navigator.clearAppBadge()).catch(() => undefined)
    : Promise.resolve();
  // Arka plandaki uygulama veriyi şimdiden yenilesin: açılınca kırmızı işaretler hazır olur (lib/wake.ts)
  const log = logPush(d);
  const tell = self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((l) => l.forEach((w) => w.postMessage({ type: 'push', url: d.url || '/' }))).catch(() => undefined);
  // Sohbette çift tik: mesaj bu telefona ulaştı
  const msg = /[?&]m=([0-9a-f-]{36})/.exec(d.url || '');
  const ack = msg ? fetch('/api/chat/delivered', { signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: msg[1] }) }).catch(() => undefined) : undefined;
  // Aynı tag'li ikinci bildirim, renotify olmadan öncekinin yerine sessizce yazılır (ses ve pencere çıkmaz).
  // Konuşma zaten ekrandaysa sessiz kalır. renotify tag'siz, silent titreşimle birlikte hata verir.
  const show = (async () => {
    const thread = new URL(d.url || '/', self.location.origin).searchParams.get('open-chat');
    const quiet = !!thread && await chatOnScreen(thread).catch(() => false);
    await self.registration.showNotification(d.title || 'Enyap', {
      body: d.body || '', tag: d.tag, data: { url: d.url || '/', at: Date.now() },
      icon: '/icon-192.png', badge: '/icon-192.png',
      ...(quiet ? { silent: true } : { renotify: !!d.tag, vibrate: [120, 60, 120] }),
    });
  })();
  event.waitUntil(Promise.all([setBadge, log, tell, ack, show]));
});

// Süre sınırı: arka planda dondurulmuş sayfa hiç cevap vermeyebilir
const within = (p, ms) => Promise.race([p, new Promise((ok, no) => setTimeout(() => no(new Error('timeout')), ms))]);

// Açık sayfaya "bu adresi aç" der; sayfa aldığını bildirirse true (sayfa yenilenmez, yarım iş kaybolmaz)
const askOpen = (w, url) => within(new Promise((ok) => {
  const ch = new MessageChannel();
  ch.port1.onmessage = () => ok(true);
  w.postMessage({ type: 'open-url', url }, [ch.port2]);
}), 4000).catch(() => false);

// Bildirime dokunma. ÖNCE uygulama öne gelir, sonra kayıt açılır: eskiden önce navigate() bekleniyordu; sayfa
// yenilenince eldeki pencere geçersiz kalıyor, focus() hata veriyor ve uygulama hiç öne gelmiyordu.
// Telefon öne getirme iznini dokunuştan sonra kısa süre ve bir kez verir; focus()'tan önce uzun iş ekleme.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil((async () => {
    // Öne gelemezse: kullanıcı uygulamayı elle açınca da kayıt açılsın (lib/push.ts takePendingOpen)
    const saved = caches.open(SHARE_CACHE)
      .then((c) => c.put('/open-url', new Response(JSON.stringify({ url, at: Date.now() })))).catch(() => undefined);
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find((x) => x.visibilityState === 'visible') || wins[0];
    // Kayıt, uygulama öne gelirken açılmaya başlasın: adres focus() beklenmeden yollanır
    const asked = w && askOpen(w, url);
    const front = !!w && await within(w.focus(), 3000).then(() => true, () => false);
    // openWindow cevabı süresiz beklenmez: bitmeyen olay service worker'ı meşgul tutar, yeni sürüme geçilemez
    if (!front) await within(self.clients.openWindow(url), 5000).catch(() => undefined);
    else if (!(await asked)) await within(w.navigate(url), 10000).catch(() => undefined);
    await saved;
  })());
});
