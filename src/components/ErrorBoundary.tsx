import React from 'react';
import { hardReload } from '../lib/appUpdate';

const KEY = 'enyap-chunk-reload';
// Ekran dosyası indirilemedi (Chrome / Safari / Firefox mesajları)
const isChunkError = (e: unknown) =>
  /dynamically imported module|Importing a module script failed|error loading dynamically|module script|preload CSS/i.test(String((e as Error)?.message || e));

/** Bir ekran çökerse beyaz sayfa yerine "Yenile" gösterir; ekran dosyası bulunamadıysa bir kez kendisi yeniler */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: unknown; busy: boolean }> {
  state = { error: null as unknown, busy: false };

  static getDerivedStateFromError(error: unknown) { return { error: error || new Error('Bilinmeyen hata') }; }

  componentDidCatch(error: unknown) {
    console.error('Ekran hatası:', error);
    if (!isChunkError(error) || !navigator.onLine) return;
    try {
      if (Date.now() - Number(sessionStorage.getItem(KEY) || 0) < 60000) return;
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch { return; }
    this.reload();
  }

  reload = () => {
    this.setState({ busy: true });
    if (isChunkError(this.state.error)) hardReload(); else window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center gap-4 p-6 text-center" role="alert">
        <img src="/logo-splash.png" alt="ENYAP" className="w-48 h-auto" />
        <p className="text-[15px] text-slate-600">{this.state.busy ? 'Yenileniyor…' : 'Ekran açılamadı. Kayıtlı verileriniz duruyor.'}</p>
        {!this.state.busy && <button onClick={this.reload} className="rounded-full bg-brand-600 text-white px-6 py-2.5 text-[15px] font-semibold">Yenile</button>}
      </div>
    );
  }
}
