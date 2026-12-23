import React from 'react';

/** Bildirimle açılışta kayıt gelene kadar: ana sayfa yerine kaydın boş penceresi (aynı koyu başlık).
 *  Uygulama inerken aynısını index.html çizer; görünüm değişirse orada da değişmeli. */
export const NotifCover: React.FC<{ label: string }> = ({ label }) => (
  <div className="fixed inset-x-0 inset-y-0 z-[45] bg-white flex flex-col" role="status" aria-label={`${label} açılıyor`}>
    <div className="shrink-0 px-4 sm:px-6 py-4 pt-safe-4 bg-gradient-to-br from-[#173F73] to-[#204D84] text-white">
      <div className="text-xs text-sky-200/80">Açılıyor…</div>
      <div className="text-lg sm:text-[22px] font-black tracking-tight mt-1">{label}</div>
      <div className="h-3 w-40 rounded bg-white/15 mt-2" />
    </div>
    <div className="p-4 sm:p-6 space-y-3 animate-pulse">
      {[72, 48, 112, 64, 64].map((h, i) => <div key={i} className="rounded-xl bg-slate-100" style={{ height: h }} />)}
    </div>
  </div>
);
