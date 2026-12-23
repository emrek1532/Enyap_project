import React, { Suspense, lazy, useEffect } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { Customer, Quote } from '../types';

// Araç yalnız açılınca yüklenir (ana dosyayı küçültür)
const QuickPrice = lazy(() => import('./QuickPrice').then(m => ({ default: m.QuickPrice })));

export type ToolMode = 'search' | 'ask';

export type ToolInfo = { key: ToolMode; label: string; short: string; desc: string; icon: React.ElementType; tone: string };

/** Hızlı kısayol: Ara · Sor (birleşik). 'ask' eski kayıtlı seçimler için kalır, Ara · Sor açılır. */
export function toolList(canQuotes: boolean): ToolInfo[] {
  return [
    { key: 'search', label: 'Ara · Sor', short: 'Ara · Sor', desc: canQuotes ? 'Ürün, firma, fiyat, soru' : 'Ürün, firma, fiyat', icon: Search, tone: 'from-brand-500 to-brand-700' },
  ];
}

/**
 * Kısayol penceresi: telefonda alttan açılan sayfa, bilgisayarda ortada pencere.
 * Üstteki sekmelerle araçlar arasında geçilir; seçim cihazda hatırlanır.
 */
export const QuickToolsModal: React.FC<{
  mode: ToolMode;
  tools: ToolInfo[];
  onMode: (m: ToolMode) => void;
  onClose: () => void;
  quotes: Quote[];
  customers: Customer[];
  onOpenQuote: (q: Quote) => void;
  onOpenCustomer?: (name: string) => void;
  ai?: boolean;
}> = ({ mode, tools, onMode, onClose, quotes, customers, onOpenQuote, onOpenCustomer, ai = true }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  const active = tools.some(t => t.key === mode) ? mode : mode === 'ask' ? 'search' : tools[0]?.key;
  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[2px] flex items-end sm:items-start sm:justify-center sm:pt-[6vh]" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true"
        className="w-full sm:max-w-2xl max-h-[92vh] sm:max-h-[86vh] flex flex-col bg-slate-50 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2 px-3 pt-3 pb-2 bg-white border-b border-slate-100">
          <div className="flex-1 flex gap-1 p-1 rounded-xl bg-slate-100 overflow-x-auto">
            {tools.map(t => (
              <button key={t.key} onClick={() => onMode(t.key)}
                className={`flex-1 min-w-0 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-extrabold whitespace-nowrap transition ${active === t.key ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
                <t.icon className="w-3.5 h-3.5 shrink-0" /> <span className="sm:hidden">{t.short}</span><span className="hidden sm:inline truncate">{t.label}</span>
              </button>
            ))}
          </div>
          <button onClick={onClose} className="p-2 rounded-xl text-slate-500 hover:bg-slate-100" aria-label="Kapat"><X className="w-5 h-5" /></button>
        </div>
        <div className="overflow-y-auto p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
          <Suspense fallback={<div className="py-10 flex justify-center text-slate-400"><Loader2 className="w-6 h-6 animate-spin" /></div>}>
          {active === 'search' && <QuickPrice quotes={quotes} customers={customers} ai={ai} onOpenQuote={q => { onClose(); onOpenQuote(q); }} onOpenCustomer={onOpenCustomer && (n => { onClose(); onOpenCustomer(n); })} />}
          </Suspense>
        </div>
      </div>
    </div>
  );
};
