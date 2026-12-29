import React, { useEffect, useMemo, useState } from 'react';
import { FileText, History, Loader2, Trash2, Undo2 } from 'lucide-react';
import { Quote, QuoteItem } from '../types';
import { quoteNo, revOf } from '../lib/quoteRules';
import { fetchQuoteRevisions, QuoteRevision } from '../lib/db';
import { CURRENCY_LABEL, itemCurrency } from '../lib/money';
import { Rates, quoteTry } from '../lib/rates';

const chipCls = (on: boolean) => `px-2.5 py-1 rounded-full border text-[11px] font-bold ${on ? 'bg-[#173F73] border-[#173F73] text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'}`;

type Line = { key: string; name: string; qty: number; unit: string; total: number; cur: string; code: string; tl: number };
/** Kalem tutarı (kayıtta KDV dahildir) TL'ye çevrilir: farklı para birimli kalemler toplanabilsin */
const lineTl = (it: QuoteItem, code: string, r: Rates) =>
  (it.totalPrice || 0) * (code === 'USD' ? r.USD : code === 'EUR' ? r.EUR : 1);
const linesOf = (items: QuoteItem[], q: Quote, r: Rates): Line[] => {
  const m = new Map<string, Line>();
  (items || []).forEach(it => {
    const key = ((it.code || '').trim() || it.productName.trim()).toLocaleLowerCase('tr');
    const code = itemCurrency(it, q);
    const cur = CURRENCY_LABEL[code];
    const tl = lineTl(it, code, r);
    const prev = m.get(key);
    if (prev) { prev.qty += it.quantity || 0; prev.total += it.totalPrice || 0; prev.tl += tl; }
    else m.set(key, { key, name: it.productName, qty: it.quantity || 0, unit: it.unit, total: it.totalPrice || 0, cur, code, tl });
  });
  return [...m.values()];
};
const num = (v: number) => v.toLocaleString('tr-TR', { maximumFractionDigits: 2 });

/** Bir sürüm: ayrı kayıt olarak girilmiş eski teklif ("63470") ya da aynı kaydın saklanan eski hâli (R1, R2…) */
type Version = { key: string; label: string; at: string; quote: Quote; rev?: number };

/**
 * Revizyon geçmişi: teklif her değiştiğinde eski hâli saklanır; seçilen sürüm şimdiki hâlle kalem kalem karşılaştırılır,
 * her sürümün PDF'i alınabilir. `onUndo` verilirse yanlış revize geri alınır / silinir. Eski usulde ayrı numarayla girilmiş önceki sürümler (63470 → 63470-R1) de burada çıkar.
 */
export const RevisionsBox: React.FC<{ quote: Quote; rates: Rates; older?: Quote[]; onPrint?: (q: Quote) => void; onUndo?: (q: Quote, rev: number, back: boolean) => Promise<void> }> = ({ quote, rates, older = [], onPrint, onUndo }) => {
  const [open, setOpen] = useState(false);
  const [revs, setRevs] = useState<QuoteRevision[] | null>(null);
  const [err, setErr] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [undoErr, setUndoErr] = useState('');
  useEffect(() => { setOpen(false); setRevs(null); setPick(null); setErr(''); setUndoErr(''); }, [quote.id]);
  useEffect(() => {
    if (!open || revs) return;
    const demo = (globalThis as { __enyapDemoRevisions?: Record<string, QuoteRevision[]> }).__enyapDemoRevisions; // yalnız deneme sayfası
    (demo ? Promise.resolve(demo[quote.id] || []) : fetchQuoteRevisions(quote.id))
      .then(r => setRevs(r))
      .catch(() => setErr('Revizyonlar okunamadı (internet bağlantısını kontrol edin).'));
  }, [open, revs, quote.id]);
  // Teklif bu ekranda değişirse (ör. başka cihazdan) listeyi yeniden oku
  useEffect(() => { if (open) setRevs(null); }, [quote.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const versions = useMemo<Version[]>(() => {
    const day = (s: string) => new Date(s).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' });
    const recs = [...older].sort((a, b) => revOf(a.quoteNumber) - revOf(b.quoteNumber) || (a.createdAt || '').localeCompare(b.createdAt || ''))
      .map(o => ({ key: `q-${o.id}`, label: quoteNo(o), at: day(o.createdAt), quote: o }));
    const snaps = (revs || []).map(r => ({
      key: `r-${r.rev}`, rev: r.rev, label: quoteNo({ quoteNumber: quote.quoteNumber, rev: r.rev - 1 }), at: day(r.at),
      quote: { ...quote, items: r.items, totalAmount: r.totalAmount, currency: r.currency, validUntil: r.validUntil || quote.validUntil, amountTry: 0, amountUsd: 0, amountEur: 0, totalUsd: 0, rev: r.rev - 1 },
    }));
    return [...recs, ...snaps];
  }, [older, revs, quote]);
  const sel = versions.find(v => v.key === pick) || versions[versions.length - 1];

  const cmp = useMemo(() => {
    if (!sel) return null;
    const old = sel.quote;
    const a = linesOf(old.items || [], old, rates), b = linesOf(quote.items || [], quote, rates);
    const bm = new Map(b.map(l => [l.key, l]));
    const rows = a.map(l => ({ name: l.name, old: l, now: bm.get(l.key) }));
    const am = new Set(a.map(l => l.key));
    b.filter(l => !am.has(l.key)).forEach(l => rows.push({ name: l.name, old: undefined as unknown as Line, now: l }));
    // Toplamlar: her kalem TL'ye çevrilip (KDV dahil) toplanır; kalemsiz sürümde kayıtlı tutar kullanılır
    const sum = (l: Line[]) => l.reduce((t, x) => t + x.tl, 0);
    const conv = (q: Quote) => quoteTry(q, rates);
    const oldTl = a.length ? sum(a) : conv(old);
    const nowTl = b.length ? sum(b) : conv(quote);
    const mixed = [...a, ...b].some(l => l.code !== 'TRY');
    return { rows, oldTl, nowTl, mixed };
  }, [sel, quote, rates]);

  const nowLabel = quoteNo(quote);
  const labelOf = (rev: number) => quoteNo({ quoteNumber: quote.quoteNumber, rev });
  const undo = async (rev: number, back: boolean) => {
    const approved = quote.status === 'onaylandi' ? '\n\nDikkat: bu teklif müşteri onaylı, onaylanan tutar da eski hâline döner.' : '';
    if (!confirm(back
      ? `Teklif ${labelOf(rev - 1)} hâline dönecek (kalemler, tutar, vade). ${(quote.rev || 0) > rev ? 'Ondan sonraki revizeler' : `${nowLabel} revizesi`} silinecek.${approved}\n\nDevam edilsin mi?`
      : `${labelOf(rev - 1)} geçmişten silinecek. Şimdiki kalemler ve tutar değişmez, teklifin numarası ${nowLabel} yerine ${labelOf((quote.rev || 0) - 1)} olur.\n\nDevam edilsin mi?`)) return;
    setBusy(true); setUndoErr('');
    try { await onUndo!(quote, rev, back); setPick(null); setRevs(null); }
    catch (e: any) { setUndoErr(navigator.onLine ? e?.message || 'Geri alınamadı, tekrar deneyin.' : 'İnternet yok; bağlanınca tekrar deneyin.'); }
    setBusy(false);
  };
  const btn = 'h-7 px-2.5 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40';
  return (
    <div className="rounded-xl border border-slate-200">
      <button type="button" onClick={() => setOpen(o => !o)} className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left">
        <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700"><History className="w-4 h-4 text-brand-500" />Revizyon geçmişi{older.length ? <span className="text-slate-500 font-normal">· {older.length} eski kayıt</span> : null}</span>
        <span className="text-[11px] font-bold text-brand-600">{open ? 'Gizle' : 'Göster'}</span>
      </button>
      {onUndo && !!quote.rev && (
        <div className="px-3 pb-2.5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">Son revize yanlışsa {labelOf(quote.rev - 1)} hâline dönebilirsiniz.</span>
          <button type="button" disabled={busy} onClick={() => undo(quote.rev!, true)} className={btn}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5 text-amber-600" />}Son revizeyi geri al
          </button>
        </div>
      )}
      {undoErr && <p className="px-3 pb-2.5 text-xs font-semibold text-rose-600">{undoErr}</p>}
      {open && (
        <div className="px-3 pb-3 space-y-2">
          {!revs && !err && <div className="py-3 flex items-center gap-2 text-xs text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Okunuyor…</div>}
          {err && <p className="text-xs text-rose-600">{err}</p>}
          {revs && versions.length === 0 && <p className="text-xs text-slate-500">Henüz revizyon yok. Teklif düzenlenip kalemleri ya da tutarı değişince eski hâli burada saklanır ve numara {quote.quoteNumber}-R1, -R2… diye ilerler.</p>}
          {revs && versions.length > 0 && sel && (<>
            <div className="flex flex-wrap gap-1.5">
              {versions.map(v => (
                <button key={v.key} type="button" onClick={() => setPick(v.key)} className={chipCls(sel.key === v.key)}>
                  {v.label} · {v.at}
                </button>
              ))}
              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">{nowLabel} · şimdiki</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500"><b className="text-slate-700">{sel.label}</b> ile <b className="text-slate-700">{nowLabel}</b> karşılaştırılıyor</span>
              {(onPrint || onUndo) && (
                <span className="flex flex-wrap gap-1.5">
                  {onPrint && <button type="button" onClick={() => onPrint(sel.quote)} className={btn}><FileText className="w-3.5 h-3.5 text-rose-600" />{sel.label} PDF</button>}
                  {onUndo && !!sel.rev && <button type="button" disabled={busy} onClick={() => undo(sel.rev!, true)} className={btn}><Undo2 className="w-3.5 h-3.5 text-amber-600" />Bu hâle dön</button>}
                  {onUndo && !!sel.rev && sel.rev > 1 && <button type="button" disabled={busy} onClick={() => undo(sel.rev!, false)} className={btn}><Trash2 className="w-3.5 h-3.5 text-rose-600" />{sel.label} sil</button>}
                </span>
              )}
            </div>
            {cmp && (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-[11px] tabular-nums">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr><th className="p-2 text-left font-bold">Kalem</th><th className="p-2 text-right font-bold">{sel.label}</th><th className="p-2 text-right font-bold">{nowLabel}</th><th className="p-2 text-right font-bold">Fark</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cmp.rows.map((r, i) => {
                      // Aynı para biriminde fark o birimde; birim değiştiyse TL karşılığıyla
                      const same = !!(r.old && r.now && r.old.code === r.now.code);
                      const d = same ? r.now!.total - r.old.total : (r.now?.tl ?? 0) - (r.old?.tl ?? 0);
                      const dCur = same ? r.now!.cur : 'TL';
                      const amt = (v: number, c: string) => <>{num(v)}<span className="block text-[11px] font-normal text-slate-500">{c}</span></>;
                      return (
                        <tr key={i} className="align-top">
                          <td className="p-2 text-slate-800 break-words">{r.name}{r.old && r.now && r.old.qty !== r.now.qty && <span className="block text-[11px] text-slate-500">miktar {num(r.old.qty)} → {num(r.now.qty)} {r.now.unit}</span>}</td>
                          <td className="p-2 text-right text-slate-600 whitespace-nowrap">{r.old ? amt(r.old.total, r.old.cur) : '—'}</td>
                          <td className="p-2 text-right text-slate-900 whitespace-nowrap">{r.now ? amt(r.now.total, r.now.cur) : '—'}</td>
                          <td className={`p-2 text-right font-bold whitespace-nowrap ${!r.old ? 'text-amber-700' : !r.now ? 'text-slate-500' : d > 0 ? 'text-rose-600' : d < 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                            {!r.old ? 'yeni' : !r.now ? 'çıktı' : Math.abs(d) < 0.005 ? '—' : <>{d > 0 ? '+' : '−'}{num(Math.abs(d))}<span className="block text-[11px] font-normal text-slate-500">{dCur}</span></>}
                          </td>
                        </tr>
                      );
                    })}
                    {cmp.rows.length === 0 && <tr><td colSpan={4} className="p-3 text-center text-slate-500">Bu sürümlerde kalem yok; yalnız toplamlar karşılaştırılıyor.</td></tr>}
                    <tr className="bg-slate-50 font-black align-top">
                      <td className="p-2">Toplam<span className="block text-[11px] font-normal text-slate-500">TL, KDV dahil</span></td>
                      <td className="p-2 text-right whitespace-nowrap">{num(Math.round(cmp.oldTl))}<span className="block text-[11px] font-normal text-slate-500">TL</span></td>
                      <td className="p-2 text-right whitespace-nowrap">{num(Math.round(cmp.nowTl))}<span className="block text-[11px] font-normal text-slate-500">TL</span></td>
                      <td className={`p-2 text-right whitespace-nowrap ${cmp.nowTl - cmp.oldTl > 0.5 ? 'text-rose-600' : cmp.nowTl - cmp.oldTl < -0.5 ? 'text-emerald-600' : ''}`}>
                        {Math.abs(cmp.nowTl - cmp.oldTl) < 0.5 ? '—' : <>{cmp.nowTl > cmp.oldTl ? '+' : '−'}{num(Math.round(Math.abs(cmp.nowTl - cmp.oldTl)))}<span className="block text-[11px] font-normal text-slate-500">TL</span></>}
                      </td>
                    </tr>
                  </tbody>
                </table>
                {cmp.mixed && rates.date && <p className="px-2 py-1.5 text-[11px] text-slate-500 border-t border-slate-100">USD/EUR kalemler TCMB kuruyla çevrildi ({rates.date}: 1 USD = {num(rates.USD)} TL · 1 EUR = {num(rates.EUR)} TL).</p>}
              </div>
            )}
          </>)}
        </div>
      )}
    </div>
  );
};
