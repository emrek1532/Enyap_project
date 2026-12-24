import React, { useState } from 'react';
import { Loader2, PackageCheck } from 'lucide-react';
import type { Quote } from '../types';
import { isOrderWaiting } from '../lib/quoteRules';

const at = (iso: string) => new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Müşteri onaylı teklifin kutusu: onaylayan, siparişe alan ve "Siparişe aldım" (teklif ve talep pencerelerinde aynı) */
export const ApprovedBox: React.FC<{ q: Quote; readOnly: boolean; onMarkProcessed?: (q: Quote) => Promise<boolean> }> = ({ q, readOnly, onMarkProcessed }) => {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (q.status !== 'onaylandi') return null;
  const take = async () => {
    setBusy(true); setErr('');
    const ok = await onMarkProcessed!(q).catch(() => false);
    setBusy(false);
    if (!ok) setErr('Kaydedilemedi, tekrar deneyin.');
  };
  return (
    <div>
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 flex items-center gap-2">
        <span className="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center font-black shrink-0">✓</span>
        <span>
          {q.approvedBy ? <>Onaylayan: <b>{q.approvedBy}</b>{q.approvedAt && <> · {at(q.approvedAt)}</>}</> : <b>Onaylandı</b>}
          {q.processedAt && <><br />📦 Siparişe alan: <b>{q.processedBy || '—'}</b> · {at(q.processedAt)}</>}
          {q.approvedAt && !q.processedAt && <><br /><span className="text-amber-700 font-bold">Siparişe alınmayı bekliyor</span></>}
        </span>
        {isOrderWaiting(q) && !readOnly && onMarkProcessed && (
          <button type="button" disabled={busy} onClick={take}
            className="ml-auto shrink-0 inline-flex items-center gap-1.5 px-3 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black disabled:opacity-60">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <PackageCheck className="w-4 h-4" />} Siparişe aldım
          </button>
        )}
      </div>
      {err && <div className="mt-1 text-xs text-rose-700">{err}</div>}
    </div>
  );
};
