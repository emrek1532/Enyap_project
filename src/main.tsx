import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {startUpdateWatch} from './lib/appUpdate';
import {installCloseAnimations} from './lib/modalClose';
import {installTabTransitions} from './lib/tabTransition';
import {installAppearAnimations} from './lib/appearAnimations';
import {installModalBack} from './lib/modalBack';
import {installTouchTab} from './lib/touchTab';

// Yeni sürüm yayınlanınca eski sürümün parça dosyası bulunamazsa sayfa bir kez yenilenir (beyaz ekran kalmasın)
window.addEventListener('vite:preloadError', (e) => {
  if (sessionStorage.getItem('enyap-chunk-reload')) return;
  sessionStorage.setItem('enyap-chunk-reload', '1');
  e.preventDefault();
  window.location.reload();
});
window.setTimeout(() => sessionStorage.removeItem('enyap-chunk-reload'), 30000);

// Geri tuşu önce açık pencereyi kapatır (App'in sayfa geçmişi dinleyicisinden önce kurulmalı)
installModalBack();

// Tablet ekran klavyesinde Tab ile sıradaki kutuya geç
installTouchTab();

// Android'de ağır görsel efektler (bulanıklık) kapatılır: bkz. index.css html.is-android
if (/Android/i.test(navigator.userAgent)) document.documentElement.classList.add('is-android');
// iPhone/iPad: 16 px'ten küçük yazı kutusuna dokununca Safari sayfayı yakınlaştırıyordu. maximum-scale=1
// iOS'ta yalnız bu otomatik yakınlaştırmayı kapatır; parmakla büyütme çalışmaya devam eder (Android'e eklenmez,
// orada parmakla büyütmeyi de kapatırdı). iPad kendini Mac gösterdiği için dokunmatik nokta sayısına da bakılır.
if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) {
  const vp = document.querySelector('meta[name="viewport"]');
  if (vp && !/maximum-scale/.test(vp.getAttribute('content') || '')) vp.setAttribute('content', `${vp.getAttribute('content')}, maximum-scale=1`);
}

createRoot(document.getElementById('root')!).render(<App />);

// PWA: mobilde "Ana Ekrana Ekle" ile uygulama gibi kurulabilir ve çevrimdışı açılır
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('SW registration failed:', err));
  });
}

// Yeni sürüm kontrolü: yayınlanınca ekranda "Yeni sürüm var · Güncelle" bildirimi çıkar
startUpdateWatch();

// Pencereler kapanırken iOS gibi aşağı kayarak / küçülerek kaybolur
installCloseAnimations();
// Sekmeye dokununca içerik seçilen yöne doğru kayarak belirir
installTabTransitions();
// Liste satırları sırayla, açılır menüler büyüyerek, yeni bölümler yumuşakça belirir
installAppearAnimations();
