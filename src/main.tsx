import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {startUpdateWatch} from './lib/appUpdate';
import {installCloseAnimations} from './lib/modalClose';
import {installTabTransitions} from './lib/tabTransition';
import {installAppearAnimations} from './lib/appearAnimations';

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
