import React, { useEffect, useMemo, useState } from 'react';
import { useKept } from '../lib/kept';
import { CheckCircle2, Clock3, Loader2, ReceiptText, Trash2 } from 'lucide-react';
import { Collection } from '../types';
import { listCard, SearchBox, theadCls, WideOnly, NarrowOnly } from './ListUI';
import { CollectionReceipt } from './CollectionReceipt';
import { cancelReceipt, fetchReceipts, ReceiptRow } from '../lib/receipts';
import { trMoney } from '../lib/num';

/** Finans → Makbuzlar: verilen dijital tahsilat makbuzları (kime, ne zaman, kim imzaladı). Sayfa açılınca bir kez çekilir. */

const CUR: Record<string, string> = { TRY: 'TL', USD: 'USD', EUR: 'EUR' };
const fmtDate = (s?: string) => (s ? s.slice(0, 10).split('-').reverse().join('.') : '-');
const fold = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i');

export const ReceiptsPanel: React.FC<{ collections: Collection[]; userName: string; canSign: boolean; canRemove?: boolean }> = ({ collections, userName, canSign, canRemove }) => {
  const [rows, setRows, fresh] = useKept<ReceiptRow[]>('receipts');
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<ReceiptRow | null>(null);
  const [limit, setLimit] = useState(50);
  const [showCancelled, setShowCancelled] = useState(false);
  const [askDel, setAskDel] = useState<ReceiptRow | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const [delErr, setDelErr] = useState('');
  const doDelete = async () => {
    if (!askDel || delBusy) return;
    setDelBusy(true); setDelErr('');
    try {
      await cancelReceipt(askDel.no);
      const now = new Date().toISOString();
      setRows(rs => (rs || []).map(r => (r.no === askDel.no ? { ...r, cancelledAt: now, cancelledBy: userName } : r)));
      setAskDel(null);
    } catch { setDelErr('Silinemedi; yetkinizi ve bağlantıyı kontrol edin.'); }
    finally { setDelBusy(false); }
  };

  const load = () => fetchReceipts().then(setRows, () => setErr('Makbuzlar alınamadı; bağlantıyı kontrol edin.'));
  useEffect(() => { load(); }, []);

  const byId = useMemo(() => new Map(collections.map(c => [c.id, c])), [collections]);
  const view = useMemo(() => (rows || []).map(r => {
    const items = r.collectionIds.map(id => byId.get(id)).filter((c): c is Collection => !!c);
    const total = items.reduce((t, c) => t + c.amount, 0);
    const methods = [...new Set(items.map(c => c.method))].join(', ');
    return { r, items, total, cur: CUR[items[0]?.currency || 'TRY'], date: items[0]?.date, methods };
  }), [rows, byId]);
  const filtered = useMemo(() => {
    const f = fold(q.trim());
    const base = showCancelled ? view : view.filter(v => !v.r.cancelledAt);
    return f ? base.filter(v => fold(`${v.r.no} ${v.r.customerName} ${v.r.signedBy || ''} ${v.methods}`).includes(f)) : base;
  }, [view, q, showCancelled]);
  const cancelledCount = useMemo(() => (rows || []).filter(r => r.cancelledAt).length, [rows]);

  const status = (r: ReceiptRow) => r.cancelledAt
    ? <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700">Silindi{r.cancelledBy ? ` · ${r.cancelledBy}` : ''}</span>
    : r.signedAt
    ? <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700"><CheckCircle2 className="w-3.5 h-3.5" /> İmzalı</span>
    : <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700"><Clock3 className="w-3.5 h-3.5" /> İmza yok</span>;

  const delBtn = (r: ReceiptRow) => (canRemove && !r.cancelledAt ? (
    <button type="button" title="Makbuzu sil" onClick={e => { e.stopPropagation(); setDelErr(''); setAskDel(r); }}
      className="w-8 h-8 inline-flex items-center justify-center rounded-lg bg-slate-50 text-slate-500 hover:text-rose-600 hover:bg-rose-50 border border-slate-200 shrink-0">
      <Trash2 className="w-4 h-4" />
    </button>
  ) : null);

  return (
    <div className="space-y-4">
      <div className={`${listCard} p-3 sm:p-4 flex flex-col sm:flex-row gap-2 sm:items-center`}>
        <SearchBox value={q} onChange={setQ} placeholder="Makbuz no, müşteri, tahsil eden ara…" className="flex-1" />
        {cancelledCount > 0 && (
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 px-1 whitespace-nowrap">
            <input type="checkbox" checked={showCancelled} onChange={e => setShowCancelled(e.target.checked)} /> Silinenleri göster ({cancelledCount})
          </label>
        )}
        <div className="text-xs text-slate-500 font-semibold px-1">{!rows ? '' : fresh ? `${filtered.length} makbuz` : err ? '' : 'Güncelleniyor…'}</div>
      </div>

      {(!rows || (!fresh && !filtered.length)) && !err && <div className="flex justify-center py-10 text-slate-500"><Loader2 className="w-6 h-6 animate-spin" /></div>}
      {err && <p className="text-sm text-slate-600 px-1">{err}</p>}
      {rows && fresh && !filtered.length && (
        <div className={`${listCard} p-8 text-center text-sm text-slate-500`}>
          <ReceiptText className="w-8 h-8 mx-auto mb-2 text-slate-300" />
          {rows.length ? 'Aramaya uyan makbuz yok.' : 'Henüz makbuz verilmedi. Tahsilatlar sayfasında satırdaki "Makbuz" düğmesiyle verebilirsiniz.'}
        </div>
      )}

      {rows && filtered.length > 0 && (
        <div className={`${listCard} overflow-hidden`}>
          <WideOnly from="lg">
            <table className="w-full text-left text-sm">
              <thead className={`${theadCls} text-[12px] font-bold`}>
                <tr>
                  <th className="py-3 px-3 pl-5">Makbuz No</th>
                  <th className="py-3 px-3">Tarih</th>
                  <th className="py-3 px-3">Müşteri / Firma</th>
                  <th className="py-3 px-3">Ödeme</th>
                  <th className="py-3 px-3">Tahsil Eden</th>
                  <th className="py-3 px-3 text-right">Tutar</th>
                  <th className="py-3 px-3 pr-5 w-12" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.slice(0, limit).map(v => (
                  <tr key={v.r.no} onClick={() => { if (!v.r.cancelledAt) setOpen(v.r); }} className={`hover:bg-brand-50/40 cursor-pointer align-top ${v.r.cancelledAt ? 'opacity-60' : ''}`}>
                    <td className="py-2.5 px-3 pl-5 whitespace-nowrap font-bold text-[#C62828] tabular-nums">{v.r.no}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap tabular-nums text-slate-700">{fmtDate(v.date || v.r.issuedAt)}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 break-words">{v.r.customerName}</td>
                    <td className="py-2.5 px-3 text-slate-700">{v.methods || <span className="text-slate-400">tahsilat silinmiş</span>}</td>
                    <td className="py-2.5 px-3">
                      <div className="text-slate-800">{v.r.signedBy || v.r.issuedBy || '-'}</div>
                      <div className="mt-0.5">{status(v.r)}</div>
                    </td>
                    <td className={`py-2.5 px-3 text-right font-black text-slate-900 whitespace-nowrap tabular-nums ${v.r.cancelledAt ? 'line-through' : ''}`}>{v.items.length ? `${trMoney(v.total)} ${v.cur}` : '-'}</td>
                    <td className="py-2 px-3 pr-5 text-right">{delBtn(v.r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </WideOnly>
          <NarrowOnly from="lg">
            <div className="divide-y divide-slate-100">
              {filtered.slice(0, limit).map(v => (
                <div role="button" tabIndex={0} key={v.r.no} onClick={() => { if (!v.r.cancelledAt) setOpen(v.r); }} className={`w-full text-left p-3 hover:bg-slate-50 cursor-pointer ${v.r.cancelledAt ? 'opacity-60' : ''}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#C62828] tabular-nums">{v.r.no} <span className="text-slate-500 font-semibold">· {fmtDate(v.date || v.r.issuedAt)}</span></div>
                      <div className="font-bold text-slate-900 text-sm leading-snug break-words">{v.r.customerName}</div>
                    </div>
                    <div className="font-black text-slate-900 text-sm tabular-nums whitespace-nowrap">{v.items.length ? `${trMoney(v.total)} ${v.cur}` : '-'}</div>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-600">
                    <span>{v.methods}{(v.r.signedBy || v.r.issuedBy) ? ` · ${v.r.signedBy || v.r.issuedBy}` : ''}</span>
                    <span className="flex items-center gap-2">{status(v.r)}{delBtn(v.r)}</span>
                  </div>
                </div>
              ))}
            </div>
          </NarrowOnly>
          {filtered.length > limit && (
            <div className="p-3 text-center border-t border-slate-100">
              <button onClick={() => setLimit(n => n + 50)} className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700">Daha fazla göster</button>
            </div>
          )}
        </div>
      )}

      {askDel && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4" onClick={() => !delBusy && setAskDel(null)}>
          <div onClick={e => e.stopPropagation()} className="bg-white rounded-3xl shadow-2xl w-full max-w-sm p-5 space-y-3">
            <h3 className="font-black text-lg text-slate-900">Makbuz {askDel.no} silinsin mi?</h3>
            <p className="text-sm text-slate-600 break-words">{askDel.customerName}</p>
            <p className="text-xs text-slate-500">Tahsilat kaydı silinmez, yalnız makbuz iptal olur. Numara tekrar kullanılmaz; listede "Silindi" olarak görünür. Gerekirse aynı tahsilata yeni numarayla makbuz verebilirsiniz.</p>
            {delErr && <p className="text-xs text-rose-600">{delErr}</p>}
            <div className="flex gap-2 pt-1">
              <button onClick={() => setAskDel(null)} disabled={delBusy} className="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-bold">Vazgeç</button>
              <button onClick={doDelete} disabled={delBusy} className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold inline-flex items-center justify-center gap-1.5">
                {delBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />} Sil
              </button>
            </div>
          </div>
        </div>
      )}

      {open && (() => {
        const items = open.collectionIds.map(id => byId.get(id)).filter((c): c is Collection => !!c);
        if (!items.length) return null;
        return <CollectionReceipt items={items} knownNo={open.no} userName={userName} canSign={canSign}
          onIssued={() => {}} onClose={() => { setOpen(null); load(); }} />;
      })()}
    </div>
  );
};
