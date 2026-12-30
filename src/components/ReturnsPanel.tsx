import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useKept } from '../lib/kept';
import { Loader2, PackageX, Paperclip, Plus, Search } from 'lucide-react';
import { Collection, Customer, Quote, UserRole } from '../types';
import { trMoney } from '../lib/num';
import { fetchReturnForms, RETURN_REASONS, ReturnRow } from '../lib/returns';
import { ReturnFormModal } from './ReturnFormModal';

/**
 * Finans → İade Formları: verilen iade malzeme formlarının listesi (sayfa açılınca bir kez çekilir).
 * Satıra dokununca form açılır (PDF gönder / indir); "Yeni iade formu" ile yeni form.
 */

const CUR: Record<string, string> = { TRY: 'TL', USD: 'USD', EUR: 'EUR' };
const fmtDate = (s?: string) => (s ? s.split('-').reverse().join('.') : '—');
const fold = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i');
const card = 'bg-white rounded-2xl border border-[#E8EEF5]';
const GRID = 'lg:grid-cols-[110px_100px_1.6fr_150px_70px_150px_1fr]';

export const ReturnsPanel: React.FC<{
  customers: Customer[];
  quotes: Quote[];
  userName: string;
  currentRole: UserRole;
  canEdit: boolean;
  /** Cari bakiyeden düşülen formun İade tahsilat satırı (yerel listeye) */
  onLocalAdd: (c: Collection) => void;
  newRequest?: number;
}> = ({ customers, quotes, userName, currentRole, canEdit, onLocalAdd, newRequest }) => {
  const [rows, setRows, fresh] = useKept<ReturnRow[]>('returns');
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [reason, setReason] = useState('all');
  const dq = useDeferredValue(q);
  const [open, setOpen] = useState<{ no?: string } | null>(null);

  const load = () => fetchReturnForms().then(setRows, e => setErr((e as Error)?.message || 'Yüklenemedi'));
  useEffect(() => { load(); }, []);
  useEffect(() => { if (newRequest && canEdit) setOpen({}); }, [newRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const f = fold(dq.trim());
    return (rows || []).filter(r => (reason === 'all' || r.reason === reason)
      && (!f || fold(`${r.no} ${r.customerName} ${r.reason || ''} ${r.saleInvoiceNo || ''} ${r.returnInvoiceNo || ''}`).includes(f)));
  }, [rows, dq, reason]);

  const totals = useMemo(() => {
    const t: Record<string, number> = {};
    list.forEach(r => { t[r.currency] = (t[r.currency] || 0) + r.total; });
    return Object.entries(t).filter(([, v]) => v > 0).map(([c, v]) => `${trMoney(v)} ${CUR[c] || c}`).join(' + ');
  }, [list]);

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-3xl border border-[#E8EEF5] p-2 sm:p-2.5 flex flex-wrap gap-2 items-center">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Firma, form no, fatura no…"
            className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#E3E9F1] bg-[#FAFBFD] text-sm focus:outline-none focus:ring-2 focus:ring-sky-100 focus:border-sky-200" />
        </div>
        <select value={reason} onChange={e => setReason(e.target.value)} className="h-10 px-3 rounded-xl border border-[#E3E9F1] bg-white text-sm">
          <option value="all">Tüm nedenler</option>
          {RETURN_REASONS.map(r => <option key={r}>{r}</option>)}
        </select>
        {canEdit && (
          <button type="button" onClick={() => setOpen({})} className="h-10 px-4 rounded-xl bg-[#3B82C4] hover:bg-[#2F6FAE] text-white text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap">
            <Plus className="w-5 h-5" /> Yeni iade formu
          </button>
        )}
      </div>
      {err && <div className="text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
      {(!rows || (!fresh && !list.length)) && !err ? (
        <div className="text-sm text-slate-400 inline-flex items-center gap-2 px-2"><Loader2 className="w-4 h-4 animate-spin" /> Yükleniyor…</div>
      ) : !rows ? null : list.length === 0 ? (
        <div className={`${card} p-8 text-center text-sm text-slate-500`}>
          <PackageX className="w-8 h-8 mx-auto mb-2 text-slate-300" />
          {q || reason !== 'all' ? 'Bu aramaya uyan iade formu yok.' : 'Henüz iade formu yok. "Yeni iade formu" ile başlayın.'}
        </div>
      ) : (
        <>
          <p className="text-xs text-slate-500 px-1">{fresh ? `${list.length} form` : 'Güncelleniyor…'}{fresh && totals ? ` · ${totals}` : ''}</p>
          <div className={`${card} overflow-hidden`}>
            <div className={`hidden lg:grid ${GRID} gap-3 px-5 py-3 text-[12.5px] text-slate-400 border-b border-[#EEF2F7]`}>
              <span>Form no</span><span>Tarih</span><span>Firma</span><span>Neden</span><span className="text-right">Kalem</span><span className="text-right">Tutar</span><span>Fatura</span>
            </div>
            {list.map(r => (
              <button key={r.no} type="button" onClick={() => setOpen({ no: r.no })}
                className={`w-full text-left px-4 lg:px-5 py-3 border-b border-[#F1F4F8] last:border-0 hover:bg-[#F8FAFC] grid grid-cols-[1fr_auto] ${GRID} gap-x-3 gap-y-0.5 items-center`}>
                <span className="hidden lg:block font-semibold text-[#C62828] tabular-nums">{r.no}</span>
                <span className="hidden lg:block text-[13px] text-slate-600">{fmtDate(r.date)}</span>
                <span className="min-w-0">
                  <span className="block font-semibold text-slate-800 break-words leading-snug">{r.customerName}</span>
                  <span className="lg:hidden block text-[12px] text-slate-500">
                    <span className="text-[#C62828] font-semibold">{r.no}</span> · {fmtDate(r.date)}{r.reason ? ` · ${r.reason}` : ''} · {r.itemCount} kalem
                  </span>
                </span>
                <span className="hidden lg:block text-[13px]"><span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 font-semibold">{r.reason || '—'}</span></span>
                <span className="hidden lg:block text-right text-[13px] tabular-nums text-slate-600">{r.itemCount}</span>
                <span className="text-right">
                  <span className="block text-[14px] font-bold tabular-nums text-slate-800">{r.total ? `${trMoney(r.total)} ${CUR[r.currency] || r.currency}` : '—'}</span>
                  <span className={`block text-[11px] ${r.collectionId ? 'text-emerald-600' : 'text-slate-400'}`}>{r.collectionId ? 'Cariden düşüldü' : 'Cariye işlenmedi'}</span>
                </span>
                <span className="hidden lg:flex items-center gap-1.5 text-[12px] text-slate-500 min-w-0">
                  {r.hasInvoice && <Paperclip className="w-3.5 h-3.5 shrink-0 text-[#3B82C4]" />}
                  <span className="break-words">{[r.saleInvoiceNo && `Satış ${r.saleInvoiceNo}`, r.returnInvoiceNo && `İade ${r.returnInvoiceNo}`].filter(Boolean).join(' · ') || '—'}</span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {open && (
        <ReturnFormModal no={open.no} customers={customers} quotes={quotes} userName={userName} currentRole={currentRole} canSign={canEdit}
          onIssued={(_, created) => { if (created) onLocalAdd(created); load(); }}
          onClose={() => setOpen(null)} />
      )}
    </div>
  );
};
