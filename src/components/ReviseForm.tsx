/** Revize notu (talepte ve doğrudan yüklenen teklifte aynı): hazır çipler + serbest yazı */
import React, { useState } from 'react';
import { Loader2, Send } from 'lucide-react';

const REVISE_CHIPS = ['Fiyat yanlış', 'Eksik ürün', 'Yanlış ürün', 'İskonto', 'Vade / ödeme', 'Adet / birim'];

/** Müşteri onaylı teklifte revize istenince ne olacağı */
export const reviseApprovedHint = (q: { processedAt?: string | null }) =>
  `Onay geri alınır${q.processedAt ? ', "siparişe alındı" işareti kalkar' : ''}, teklif Beklemede'ye döner. Düzeltilince yeniden onaylarsınız.`;

export const ReviseForm: React.FC<{ busy: string; onCancel: () => void; onSend: (note: string) => void }> = ({ busy, onCancel, onSend }) => {
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState('');
  const note = [picked.join(', '), text.trim()].filter(Boolean).join(': ');
  return (
    <div className="rounded-xl bg-white border border-rose-200 p-2.5 space-y-2">
      <div className="text-xs font-bold text-slate-700">Ne yanlış ya da eksik?</div>
      <div className="flex flex-wrap gap-1.5">
        {REVISE_CHIPS.map(c => {
          const on = picked.includes(c);
          return <button key={c} type="button" onClick={() => setPicked(p => (on ? p.filter(x => x !== c) : [...p, c]))} className={`px-2.5 py-1 rounded-full text-xs font-bold border ${on ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-slate-700 border-slate-200'}`}>{c}</button>;
        })}
      </div>
      <textarea value={text} onChange={e => setText(e.target.value)} rows={3} placeholder="Ör. 2. kalemde iskonto %10 olmalı, genleşme tankı eksik" className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-200 resize-y" />
      <div className="flex gap-2">
        <button onClick={onCancel} className="px-3 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-600">Vazgeç</button>
        <button onClick={() => onSend(note)} disabled={!note || !!busy} className="flex-1 py-2 rounded-xl bg-rose-600 text-white font-bold flex items-center justify-center gap-1.5 disabled:opacity-40">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} {busy || 'Revize iste'}</button>
      </div>
    </div>
  );
};
