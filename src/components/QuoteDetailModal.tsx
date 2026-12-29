/**
 * Teklif detay penceresi: teklif no'ya nereden basılırsa basılsın bu açılır
 * (Teklifler, Satın Alma, Tedarikçiler, ana sayfa kartları, müşteri kartı, talepler, bildirimler…).
 * Üstte "Resmi Teklif" ve "Düzenle / Revize"; altında durum, neden bekliyor, takip, geçerlilik, kalemler.
 * Teklifler bellekte; iskonto uyarısı için açılınca kalemlerin fiyat listesi okunur (`checkSavedQuote`, oturumda bir kez). Fiyat değişimi verilmezse yalnız bu teklif için bakılır (bekleyen tekliflerde, tek sorgu).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Printer, Trash2, Pencil, Check, PackageCheck, Loader2, RotateCcw, Send, Undo2 } from 'lucide-react';
import { Quote, QuoteStatus } from '../types';
import { trMoney } from '../lib/num';
import { quoteNo, isPassive, ACTIVE_REASONS, PENDING_REASONS, splitReason, isOrderWaiting, isReviseAsked } from '../lib/quoteRules';
import { RevisionsBox } from './QuoteExtras';
import { QuoteFiles } from './QuoteFiles';
import { SavedDiscountAlert } from './QuoteCheckCard';
import { ReviseForm, reviseApprovedHint } from './ReviseForm';
import { useAccess } from '../lib/access';
import { Cur, Totals, lineAmounts, sumLines } from '../lib/quoteTotals';
import { ChatSplit } from './JobChat';
import { markQuoteSeen } from '../lib/quoteNews';
import { isHeld, type QuoteRequest } from '../lib/requests';
import { formatTl, quoteTry, ratesOf, useRates, Rates } from '../lib/rates';
import { usePriceChanges, PriceChange } from '../lib/priceWatch';

const STATUS_LABEL: Record<QuoteStatus, string> = { gonderildi: 'Beklemede', onaylandi: 'Onaylandı', iptal: 'İptal' } as Record<QuoteStatus, string>;

export interface QuoteDetailProps {
  quote: Quote;
  /** Bellekteki teklifler (açık teklifin güncel hâli buradan okunur) */
  quotes: Quote[];
  requests?: QuoteRequest[];
  /** Başka bir pencerenin (sipariş, müşteri kartı…) üstünde açılır */
  raised?: boolean;
  readOnly?: boolean;
  rates?: Rates;
  /** Verilmezse yalnız bu teklif için bakılır */
  priceChanges?: PriceChange[];
  older?: Quote[];
  onClose: () => void;
  onUpdateQuoteStatus: (id: string, status: QuoteStatus, lostReason?: string) => void;
  onDeleteQuote: (id: string) => void;
  onPrintQuote: (q: Quote) => void;
  onEditQuote: (q: Quote) => void;
  onMarkReviewed?: (q: Quote) => void;
  /** Yönetici: düzeltme ister (talebe bağlıysa talepten yürür) */
  onRevise?: (q: Quote, note: string) => Promise<void>;
  /** Yönetici: yanlışlıkla denen "Kontrol ettim"i geri alır */
  onUndoReview?: (q: Quote) => Promise<void>;
  /** Yanlış revizeyi geri al (`back`) ya da ara revizeyi sil */
  onUndoRevision?: (q: Quote, rev: number, back: boolean) => Promise<void>;
  /** Hazırlayan: değiştirmeden yeniden kontrole gönderir */
  onResubmit?: (q: Quote) => Promise<void>;
  onMarkProcessed?: (q: Quote) => Promise<boolean>;
  /** Müşteri adına dokununca (cari kartı) */
  onOpenCustomer?: (name: string) => void;
}

export const QuoteDetailModal: React.FC<QuoteDetailProps> = ({
  quote, quotes, requests, raised = false, readOnly = false, rates: ratesIn, priceChanges, older,
  onClose, onUpdateQuoteStatus, onDeleteQuote, onPrintQuote, onEditQuote, onMarkReviewed, onRevise, onUndoReview, onUndoRevision, onResubmit, onMarkProcessed, onOpenCustomer,
}) => {
  // Açık teklifin güncel hâli (durum/takip değişince pencere de güncellenir)
  const q = quotes.find(x => x.id === quote.id) ?? quote;
  // Teklif açıldı (ya da açıkken revize edildi): kırmızı işaret söner
  useEffect(() => { markQuoteSeen(q); }, [q.id, q.revisedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const ownRates = useRates(quotes);
  const rates = ratesIn ?? ownRates;
  const single = useMemo(() => [q], [q.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const own = usePriceChanges(single, priceChanges === undefined);
  const changes = priceChanges ?? own.get(q.id);
  const [reasonNote, setReasonNote] = useState('');
  useEffect(() => setReasonNote(splitReason(q.lostReason).note), [q.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // İptal: önce neden yazılır, yazılmadan durum değişmez
  const [cancelOpen, setCancelOpen] = useState(false);
  useEffect(() => setCancelOpen(false), [q.id, q.status]);
  const [processing, setProcessing] = useState<string | null>(null);
  const [processErr, setProcessErr] = useState('');
  const me = useAccess();
  const linked = requests?.find(r => r.quoteId === q.id && r.status !== 'iptal' && !r.deletedAt);
  const edit = () => { onEditQuote(q); onClose(); };
  const chatItems = useMemo(() => (q.items || []).map(it => `${it.productName} · ${it.quantity} ${it.unit}`), [q.items]);

  return (
    <div className={`fixed inset-0 bg-slate-900/60 ${raised ? 'z-[55]' : 'z-50'} flex items-stretch sm:items-center justify-center sm:p-4`} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className={`bg-white w-full sm:max-w-2xl md:max-w-4xl sm:rounded-3xl h-full sm:h-auto sm:max-h-[90vh] flex flex-col overflow-hidden shadow-2xl`}>
        
        {/* Modal Header */}
        <div className="shrink-0 px-4 sm:px-6 py-4 pt-safe-4 bg-gradient-to-br from-[#173F73] to-[#204D84] text-white flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs tabular-nums font-bold bg-white/15 text-white px-2 py-0.5 rounded-md">
                {quoteNo(q)}
              </span>
              <span className="text-xs font-bold text-white">
                {formatTl(quoteTry(q, rates))} <span className="font-normal text-sky-200/80">KDV dahil</span>
              </span>
            </div>
            <button onClick={onOpenCustomer ? () => onOpenCustomer(q.customerName) : undefined} title="Müşterinin carisi"
              className="text-lg sm:text-[22px] font-black tracking-tight text-white mt-1 text-left hover:underline underline-offset-2">
              {q.customerName}
            </button>
            <p className="text-xs text-sky-200/80">
              {q.city}
            </p>
            {q.updatedAt && (
              <p className="text-[11px] text-sky-200/70 mt-0.5">
                Son değişiklik: {q.updatedBy && <b className="font-semibold text-sky-100">{q.updatedBy} · </b>}
                {new Date(q.updatedAt).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
              </p>
            )}
            {/* Resmi teklif ve düzenleme en üstte: aşağı kaydırmadan ulaşılır */}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => onPrintQuote(q)}
                className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl bg-white text-[#173F73] hover:bg-sky-50 text-xs font-black shadow-sm">
                <Printer className="w-4 h-4" /> Resmi Teklif
              </button>
              {!readOnly && (
                <button type="button" onClick={edit}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-white text-xs font-bold">
                  <Pencil className="w-4 h-4" /> Düzenle / Revize
                </button>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0 text-base font-bold"
            aria-label="Kapat"
          >
            ✕
          </button>
        </div>

        {/* Modal Content */}
        <ChatSplit job={{ quoteId: q.id, src: 'teklif' }} items={chatItems} className="p-4 sm:p-5 space-y-4 text-xs sm:text-sm">
          <SavedDiscountAlert quote={q} quotes={quotes} />
          <ReviewBox key={`${q.id}|${q.reviewPending}|${q.reviseAt}`} q={q} readOnly={readOnly} onEdit={edit} onMarkReviewed={onMarkReviewed} onRevise={onRevise && (async (x, note) => { await onRevise(x, note); if (linked) onClose(); })} onUndoReview={onUndoReview} onResubmit={onResubmit}
            linked={linked} meId={me?.id} />

          {/* Stepper / Status Controller */}
          <div className={readOnly ? 'hidden' : ''}>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              Teklif Durumu
            </label>
            <div className={`grid gap-1.5 sm:gap-2 ${isPassive(q) ? 'grid-cols-4' : 'grid-cols-3'}`}>
              {isPassive(q) && <span className="min-w-0 py-2 px-1 rounded-lg text-xs max-[400px]:text-[11px] font-bold border text-center whitespace-nowrap bg-[#173F73] text-white border-[#173F73] shadow-sm" title="Neden seçildi: bekleyenlerde sayılmaz">Pasif</span>}
              {(['gonderildi', 'onaylandi', 'iptal'] as QuoteStatus[]).map((st) => {
                const isCurrent = cancelOpen ? st === 'iptal' : q.status === st && !(st === 'gonderildi' && isPassive(q));
                const badge = { label: STATUS_LABEL[st] };
                return (
                  <button
                    key={st}
                    onClick={() => {
                      if (st === 'iptal') { setCancelOpen(true); return; }
                      setCancelOpen(false);
                      if (st === q.status && !isPassive(q)) return;
                      // Pasif teklifte "Beklemede"ye basmak nedeni kaldırır (yeniden karar bekler)
                      const clear = st === 'gonderildi' && isPassive(q);
                      onUpdateQuoteStatus(q.id, st, clear ? '' : undefined);
                    }}
                    className={`min-w-0 py-2 px-1 rounded-lg text-xs max-[400px]:text-[11px] font-bold border transition-all text-center whitespace-nowrap ${
                      isCurrent
                        ? 'bg-brand-500 text-white border-brand-600 shadow-sm'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {badge.label}
                  </button>
                );
              })}
            </div>
            {cancelOpen && (
              <CancelReason initial={q.status === 'iptal' ? q.lostReason : ''} neverOrdered={q.status === 'gonderildi'} editing={q.status === 'iptal'}
                onCancel={() => setCancelOpen(false)}
                onSave={reason => { onUpdateQuoteStatus(q.id, 'iptal', reason); setCancelOpen(false); }} />
            )}
            {q.status === 'onaylandi' && (() => {
              const live = q; // q zaten güncel hâl (quotes içinden)
              return (
                <div className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center font-black shrink-0">✓</span>
                  <span>
                    {live.approvedBy
                      ? <>Onaylayan: <b>{live.approvedBy}</b>{live.approvedAt && <> · {new Date(live.approvedAt).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</>}</>
                      : <b>Onaylandı</b>}
                    {live.processedAt && <><br />📦 Siparişe alan: <b>{live.processedBy || '—'}</b> · {new Date(live.processedAt).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</>}
                    {live.approvedAt && !live.processedAt && <><br /><span className="text-amber-700 font-bold">Siparişe alınmayı bekliyor</span></>}
                  </span>
                  {isOrderWaiting(live) && !readOnly && onMarkProcessed && (
                    <button type="button" disabled={processing === live.id}
                      onClick={async () => {
                        setProcessing(live.id); setProcessErr('');
                        const ok = await onMarkProcessed(live);
                        setProcessing(null);
                        if (!ok) setProcessErr('Kaydedilemedi, tekrar deneyin.');
                      }}
                      className="ml-auto shrink-0 inline-flex items-center gap-1.5 px-3 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black disabled:opacity-60">
                      {processing === live.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <PackageCheck className="w-4 h-4" />} Siparişe aldım
                    </button>
                  )}
                </div>
              );
            })()}
            {processErr && q.status === 'onaylandi' && <div className="mt-1 text-xs text-rose-700">{processErr}</div>}
            {q.status === 'gonderildi' && !cancelOpen && (() => {
              const cur = splitReason(q.lostReason);
              const save = (reason: string, note: string) => {
                const v = reason ? [reason, note.trim()].filter(Boolean).join(' · ') : '';
                onUpdateQuoteStatus(q.id, q.status, v);
              };
              return (
                <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                  <div className="text-[11px] font-bold text-slate-600">Neden bekliyor? <span className="font-normal text-slate-500">· "{ACTIVE_REASONS.join('", "')}" dışındaki bir neden seçilirse teklif Pasif olur, bekleyenlerde sayılmaz</span></div>
                  {isPassive(q) && <div className="rounded-lg bg-[#EEF2F7] border border-[#173F73]/15 px-2.5 py-1.5 text-[11px] font-bold text-[#173F73]">Pasif: bu teklif artık beklenmiyor. Nedeni kaldırırsanız yeniden Beklemede olur.</div>}
                  <div className="flex flex-wrap gap-1.5">
                    {PENDING_REASONS.map(r => (
                      <button key={r} onClick={() => save(cur.reason === r ? '' : r, reasonNote)}
                        className={`px-2.5 py-1 rounded-full border text-[11px] font-bold ${cur.reason === r ? 'bg-[#173F73] border-[#173F73] text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'}`}>
                        {r}
                      </button>
                    ))}
                  </div>
                  {cur.reason && (
                    <input value={reasonNote} onChange={e => setReasonNote(e.target.value)}
                      onBlur={() => reasonNote.trim() !== cur.note && save(cur.reason, reasonNote)}
                      placeholder={cur.reason === 'Rakip daha ucuz' ? 'Rakip firma ve fiyatı (ör. ABC Isı 45.000 TL)' : 'Kısa not (isteğe bağlı)'}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white" />
                  )}
                </div>
              );
            })()}
          </div>

          {q.status === 'iptal' && !cancelOpen && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 flex items-start gap-2">
              <span className="flex-1 min-w-0 break-words"><b>İptal nedeni:</b> {q.lostReason || 'girilmemiş'}</span>
              {!readOnly && <button type="button" onClick={() => setCancelOpen(true)} className="shrink-0 font-bold text-brand-700 hover:underline">{q.lostReason ? 'Düzelt' : 'Neden gir'}</button>}
            </div>
          )}

          {changes && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3">
              <div className="text-xs font-black text-rose-700 mb-1.5">Teklif verildikten sonra {changes!.length} kalemin fiyatı değişti</div>
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {changes!.map(c => (
                  <div key={c.code} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="min-w-0 break-words leading-snug text-slate-700">{c.name}</span>
                    <span className="shrink-0 tabular-nums text-slate-500">{c.old.toLocaleString('tr-TR')} → <b className="text-slate-900">{c.now.toLocaleString('tr-TR')}</b> <b className={c.pct > 0 ? 'text-rose-600' : 'text-emerald-600'}>{c.pct > 0 ? '+' : ''}%{Math.round(c.pct * 100)}</b></span>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-600 mt-2">Müşteri onaylamadan önce revize teklif göndermeyi düşünün (Düzenle / Revize Et).</p>
            </div>
          )}

          <QuoteItems q={q} />

          <RevisionsBox quote={q} rates={ratesOf(q, rates)} older={older} onPrint={onPrintQuote} onUndo={readOnly ? undefined : onUndoRevision} />

          <QuoteFiles quote={q} requests={requests} />

          {/* Notes */}
          {q.notes && (
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Notlar
              </label>
              <p className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
                {q.notes}
              </p>
            </div>
          )}

          {/* Danger zone delete */}
          <div className="flex justify-between items-center pt-2 text-xs text-slate-500">
            <span>{q.fxUsd && q.fxEur ? `${q.status === 'gonderildi' ? 'Teklif günü kuru' : 'Onay günü kuru'}: 1 USD = ${q.fxUsd.toLocaleString('tr-TR', { maximumFractionDigits: 4 })} TL · 1 EUR = ${q.fxEur.toLocaleString('tr-TR', { maximumFractionDigits: 4 })} TL (TCMB)` : rates.date ? `Kur: 1 USD = ${rates.USD.toLocaleString('tr-TR')} TL · 1 EUR = ${rates.EUR.toLocaleString('tr-TR')} TL (TCMB ${rates.date})` : ''}</span>
            <button
              hidden={readOnly}
              onClick={() => {
                if (confirm('Bu teklifi silmek istediğinize emin misiniz?')) {
                  onDeleteQuote(q.id);
                  onClose();
                }
              }}
              className="text-rose-600 hover:underline flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Teklifi Sil
            </button>
          </div>

        </ChatSplit>

      </div>
    </div>
  );
};

/** İptal nedeni (zorunlu). İptal = siparişe alınıp sonra iptal olan iş; sipariş olmamış teklifte "Neden bekliyor?" hatırlatılır */
const CancelReason: React.FC<{ initial?: string; neverOrdered: boolean; editing: boolean; onCancel: () => void; onSave: (reason: string) => void }> = ({ initial = '', neverOrdered, editing, onCancel, onSave }) => {
  const [text, setText] = useState(initial);
  const reason = text.trim();
  return (
    <div className="mt-2 rounded-xl border border-rose-200 bg-rose-50/50 p-2.5 space-y-2">
      <div className="text-xs font-bold text-slate-700">İptal nedeni <span className="text-rose-600">(zorunlu)</span></div>
      <p className="text-[11px] text-slate-600">
        İptal, siparişe alınıp sonra iptal olan iş içindir.
        {neverOrdered && <b className="text-rose-700"> Bu teklif onaylanmamış görünüyor; sipariş olmadıysa Vazgeç deyip "Neden bekliyor?"dan neden seçin.</b>}
      </p>
      <textarea value={text} onChange={e => setText(e.target.value)} rows={2} autoFocus aria-label="İptal nedeni" placeholder="Ör. Müşteri projeyi durdurdu, siparişten vazgeçti"
        className="w-full px-2.5 py-2 rounded-lg border border-slate-200 text-sm bg-white resize-y" />
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className="px-3 h-9 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600">Vazgeç</button>
        <button type="button" onClick={() => onSave(reason)} disabled={!reason} className="flex-1 h-9 rounded-xl bg-rose-600 text-white text-xs font-black disabled:opacity-40">{editing ? 'Nedeni kaydet' : 'Siparişi iptal et'}</button>
      </div>
    </div>
  );
};

/** İç kontrol (müşteri onayı değil): kontrol bekliyor → Kontrol ettim / Revize iste; revize istendi → Teklifi düzelt / Tekrar kontrole gönder */
const ReviewBox: React.FC<{
  q: Quote; readOnly: boolean; onEdit: () => void; linked?: QuoteRequest; meId?: string;
} & Pick<QuoteDetailProps, 'onMarkReviewed' | 'onRevise' | 'onUndoReview' | 'onResubmit'>> = ({ q, readOnly, onEdit, linked, meId, onMarkReviewed, onRevise, onUndoReview, onResubmit }) => {
  const isAdmin = !!useAccess()?.isAdmin;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const asked = isReviseAsked(q);
  // Talepten gelen teklif: revize buradan da istenir, istek talebe döner (talepteki düğmeyle aynı kayıt)
  const reqAsked = !!linked && linked.checkState === 'revize' && isHeld(linked);
  // Müşteri onaylı teklif: yönetici onayı elle geri almadan tek adımda revize isteyebilir (talebe bağlıysa hazırlayana döner)
  const approved = q.status === 'onaylandi';
  const reviseTo = linked ? linked.assignedTo : q.reviewBy || q.ownerId;
  const canReviseApproved = approved && isAdmin && !!onRevise && !!reviseTo && reviseTo !== meId;
  // Kontrol edilmiş (doğrudan yüklenen, ekipten gelen, müşteride bekleyen) teklif: yönetici geri alabilir ya da revize isteyebilir
  const checked = !q.reviewPending && !asked;
  const from = q.reviewBy || q.ownerId;
  const canUndo = checked && isAdmin && !!onUndoReview && !linked && q.status === 'gonderildi' && !!from && from !== meId;
  const canReviseLinked = !!linked && isAdmin && !!onRevise && q.status === 'gonderildi' && !!linked.assignedTo && linked.assignedTo !== meId;
  if (reqAsked) return (
    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2">
      <div className="text-[13px] font-bold text-rose-800">Revize istendi</div>
      {linked!.checkNote && <div className="mt-0.5 text-[13px] text-slate-800 whitespace-pre-wrap break-words"><b>Düzeltilecek:</b> {linked!.checkNote}</div>}
    </div>
  );
  if (checked && !canUndo && !canReviseApproved && !canReviseLinked) return null;
  const run = async (label: string, job: () => Promise<void>) => {
    setBusy(label); setErr('');
    try { await job(); } catch (e: any) { setErr(e?.message || 'Olmadı, tekrar deneyin.'); }
    setBusy('');
  };
  const btn = 'h-9 px-2.5 sm:px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40';
  const canRevise = linked && !approved ? canReviseLinked : canReviseApproved || (isAdmin && !!onRevise && q.status === 'gonderildi');
  return (
    <div className={`rounded-xl border px-3 py-2 space-y-2 ${asked ? 'border-rose-200 bg-rose-50' : checked ? 'border-slate-200 bg-white' : 'border-sky-200 bg-sky-50'}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
      <div className="min-w-0">
        <div className={`text-[13px] font-bold ${asked ? 'text-rose-800' : checked ? (approved || linked ? 'text-slate-700' : 'text-emerald-700') : 'text-sky-900'}`}>{asked ? 'Revize istendi' : checked ? (approved ? 'Onaydan sonra değişiklik mi var?' : linked ? (isHeld(linked) ? 'Kontrol bekliyor' : 'Değişiklik mi var?') : 'Kontrol edildi') : q.reviseNote ? 'Revize yüklendi · kontrol bekliyor' : 'Kontrol bekliyor'}</div>
        <div className="text-[11px] text-slate-600">
          {asked ? [q.reviseBy, q.reviseAt && new Date(q.reviseAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })].filter(Boolean).join(' · ')
            : isAdmin ? '' : 'Müşteriye göndermeden önce yöneticinin kontrolünü bekleyin.'}
        </div>
      </div>
      {!asking && (isAdmin ? (
        <div className="flex gap-2">
          {canRevise && !asked && <button onClick={() => setAsking(true)} className={`${btn} border border-rose-300 bg-white text-rose-700`}><RotateCcw className="w-3.5 h-3.5 max-sm:hidden" /> Revize iste</button>}
          {canUndo && <button onClick={() => run('Geri alınıyor…', () => onUndoReview!(q))} disabled={!!busy} className={`${btn} border border-slate-300 bg-white text-slate-700`}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5 max-sm:hidden" />} Geri al</button>}
          {onMarkReviewed && !checked && <button onClick={() => onMarkReviewed(q)} className={`${btn} ${asked ? 'border border-emerald-300 bg-white text-emerald-700' : 'bg-emerald-600 text-white'}`}><Check className="w-3.5 h-3.5 max-sm:hidden" /> {asked ? 'Düzeltmeden kabul et' : 'Kontrol ettim'}</button>}
        </div>
      ) : asked && !readOnly && (
        <div className="flex gap-2">
          {onResubmit && <button onClick={() => run('Gönderiliyor…', () => onResubmit(q))} disabled={!!busy} className={`${btn} border border-indigo-300 bg-white text-indigo-800`}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5 max-sm:hidden" />} {busy || 'Tekrar gönder'}</button>}
          <button onClick={onEdit} disabled={!!busy} className={`${btn} bg-brand-600 text-white`}><Pencil className="w-3.5 h-3.5 max-sm:hidden" /> Teklifi düzelt</button>
        </div>
      ))}
      </div>
      {q.reviseNote && <div className="rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-[13px] text-slate-800 whitespace-pre-wrap break-words"><b>{asked ? 'Düzeltilecek:' : 'İstenen düzeltme:'}</b> {q.reviseNote}</div>}
      {asking && approved && <p className="text-xs font-semibold text-rose-700">{reviseApprovedHint(q)}</p>}
      {asking && linked && <p className="text-[11px] text-slate-500">Talep "Revize istendi" olur, hazırlayana bildirim gider; teklif düzeltilip kontrol edilene dek Teklifler'de görünmez.</p>}
      {asking && <ReviseForm busy={busy} onCancel={() => setAsking(false)} onSend={note => run('Gönderiliyor…', () => onRevise!(q, note))} />}
      {err && <div className="text-xs font-semibold text-rose-700">{err}</div>}
    </div>
  );
};

const pct = (v: number) => `%${v.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`;

/** Kalemler ve toplamlar (KDV hariç; hesap resmi teklifle aynı). Birden çok dövizde toplamlar yan yana */
const QuoteItems: React.FC<{ q: Quote }> = ({ q }) => {
  const items = q.items || [];
  if (!items.length) return null;
  const rows = items.map(it => ({ it, a: lineAmounts(it, q) }));
  const sums = sumLines(rows.map(r => r.a));
  const curs = (['USD', 'EUR', 'TL'] as Cur[]).filter(c => sums[c].gross > 0);
  const hasDisc = curs.some(c => sums[c].discount > 0);
  const lines: [string, keyof Totals][] = [['Ara toplam', 'gross'], ...(hasDisc ? [['İskonto', 'discount'], ['Net toplam', 'net']] as [string, keyof Totals][] : []), ['KDV (%20)', 'vat'], ['Genel toplam', 'grand']];
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">Malzemeler ({items.length} kalem)</span>
        <span className="text-[11px] text-slate-500 whitespace-nowrap">Fiyatlar KDV hariç</span>
      </div>
      <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50 text-xs tabular-nums">
        {/* Telefonda tablo yerine satırlar: dar sütunlarda tutarın "TL"si alt satıra iniyordu */}
        <div className="sm:hidden divide-y divide-slate-200">
          {rows.map(({ it, a }, i) => (
            <div key={i} className="px-3 py-2">
              <div className="font-medium text-slate-900 break-words">{it.productName}</div>
              <div className="mt-0.5 flex items-baseline justify-between gap-2">
                <span className="text-slate-600">{it.quantity} {it.unit}{a.price > 0 && <> × <span className="whitespace-nowrap">{trMoney(a.price)}</span></>}{a.disc > 0 && <span className="whitespace-nowrap"> · <b className="text-slate-800">{pct(a.disc)}</b> isk.</span>}</span>
                <b className="text-slate-900 whitespace-nowrap">{a.price > 0 ? `${trMoney(a.net)} ${a.cur}` : '-'}</b>
              </div>
            </div>
          ))}
        </div>
        {/* Resmi teklifteki sütunlar, hepsi tek satırda; ad çok uzunsa tablo yana kayar */}
        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full text-left whitespace-nowrap">
            <thead className="bg-slate-100 text-slate-600 font-semibold border-b border-slate-200">
              <tr><th className="p-2">Malzeme / Ürün</th><th className="p-2 text-right">Miktar</th><th className="p-2 text-right">Birim fiyat</th><th className="p-2 text-right">İsk.</th><th className="p-2 text-right">Net birim fiyat</th><th className="p-2 text-right">Net tutar</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {rows.map(({ it, a }, i) => (
                <tr key={i} className="hover:bg-white text-slate-600 text-right">
                  <td className="p-2 text-left font-medium text-slate-900">{it.productName}</td>
                  <td className="p-2">{it.quantity} {it.unit}</td>
                  <td className="p-2">{a.price > 0 ? trMoney(a.price) : '-'}</td>
                  <td className="p-2">{a.disc > 0 ? pct(a.disc) : '-'}</td>
                  <td className="p-2">{a.price > 0 ? trMoney(a.netUnit) : '-'}</td>
                  <td className="p-2 font-bold text-slate-900">{a.price > 0 ? `${trMoney(a.net)} ${a.cur}` : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {curs.length > 0 && (
          <div className="border-t border-slate-300 bg-white px-3 py-2 sm:px-2">
            <table className={`w-full ${['', 'sm:w-72', 'sm:w-96', 'sm:w-[30rem]'][curs.length]} sm:ml-auto`}>
              <tbody>
                {lines.map(([label, k]) => (
                  <tr key={k} className={k === 'grand' ? 'border-t border-slate-200 font-bold text-slate-900' : k === 'net' ? 'font-semibold text-slate-900' : 'text-slate-600'}>
                    <td className="py-1 text-left">{label}</td>
                    {curs.map(c => <td key={c} className="py-1 pl-3 text-right whitespace-nowrap">{k === 'discount' && sums[c][k] > 0 ? '-' : ''}{trMoney(sums[c][k])} {c}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
