import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { forShare } from '../lib/shareName';
import { createPortal } from 'react-dom';
import { Download, Eraser, FileText, Loader2, Paperclip, Plus, Send, Signature, X } from 'lucide-react';
import { Collection, Customer, Quote, UserRole } from '../types';
import { trMoney } from '../lib/num';
import { fitText } from '../lib/fitText';
import { amountInWords, signatureDataUrl } from '../lib/receipts';
import {
  fetchReturnForm, issueReturnForm, itemsNet, openReturnFile, RETURN_CONDITIONS, RETURN_REASONS,
  ReturnForm, ReturnItem, uploadReturnFile,
} from '../lib/returns';
import { blobToDataUrl, buildPdf, COMPANY, SignaturePad, trimmedPng } from './CollectionReceipt';
import { DecimalInput } from './DecimalInput';
import { DateInput } from './DateInput';
import { SuggestInput } from './SuggestInput';

/**
 * İade malzeme formu: iade alınan firma, neden, kalemler, satış/iade fatura no'su, iade faturası dosyası,
 * teslim eden (yalnız ad) ve teslim alan imzası. "İmzala ve kaydet" → sıra no (İ.000001); cari bakiyeden
 * düşülecekse tahsilatlara "İade" satırı yazılır. Sonra A5 PDF gönderilir / indirilir.
 */

const W = 760;
const H = 535;
const CUR: Record<string, string> = { TRY: 'TL', USD: 'USD', EUR: 'EUR' };
const fmtDate = (s?: string) => (s ? s.split('-').reverse().join('.') : '');
const fold = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').trim();
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const ReturnSheet = React.forwardRef<HTMLDivElement, { f: ReturnForm; signature?: string; receiver: string }>(({ f, signature, receiver }, ref) => {
  const cur = CUR[f.currency] || 'TL';
  const net = itemsNet(f.items);
  const hasPrices = net > 0;
  const vat = hasPrices ? Math.max(0, f.total - net) : 0;
  const rows = Math.max(4, f.items.length);
  const line = '#1d2b3a';
  const cell: React.CSSProperties = { border: `1px solid ${line}`, padding: '3px 6px', height: 24 };
  // Sütun genişlikleri sabit; sığmayan yazı sütunun sonunda "…" ile kesilir (makbuzdaki gibi)
  const fit = (t: string | undefined, w: number, size = 11, bold = false) => fitText(t || '', w - 15, `${bold ? '700 ' : ''}${size}px Arial, Helvetica, sans-serif`);
  const head: React.CSSProperties = { ...cell, fontSize: 10, fontWeight: 600, textAlign: 'center', letterSpacing: 0.2 };
  const num: React.CSSProperties = { ...cell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
  const info: [string, string | undefined][] = [['İADE NEDENİ', f.reason], ['SATIŞ FATURA NO', f.saleInvoiceNo], ['İADE FATURA NO', f.returnInvoiceNo]];
  return (
    <div ref={ref} style={{ width: W, minHeight: H, background: '#fff', color: '#111', fontFamily: 'Arial, Helvetica, sans-serif', padding: '22px 26px', boxSizing: 'border-box' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
        <div>
          <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: 0.3 }}>MALZEME İADE FORMU</div>
          <div style={{ marginTop: 4, display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span style={{ fontSize: 11 }}>Sıra No.</span>
            <span style={{ fontSize: 24, color: '#C62828', fontWeight: 600, letterSpacing: 1 }}>{f.no || '—'}</span>
          </div>
          <div style={{ fontSize: 12, marginTop: 4 }}>Tarih: <b>{fmtDate(f.date)}</b></div>
          <table style={{ borderCollapse: 'collapse', marginTop: 8, width: 330, fontSize: 12, tableLayout: 'fixed', whiteSpace: 'nowrap' }}>
            <colgroup><col style={{ width: 130 }} /><col /></colgroup>
            <tbody>
              {info.map(([l, v]) => (
                <tr key={l}>
                  <td style={{ ...cell, fontSize: 11 }}>{l}</td>
                  <td style={{ ...cell, fontWeight: l === 'İADE NEDENİ' ? 700 : 400 }}>{fit(v, 200, 12, l === 'İADE NEDENİ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ marginLeft: 'auto', width: 'fit-content', fontSize: 10.5, lineHeight: 1.45 }}>
          <img src="/logo.png" alt="ENYAP" style={{ height: 38, display: 'block' }} />
          <div style={{ fontWeight: 800, fontSize: 11.5, margin: '4px 0 3px' }}>ISI SİSTEMLERİ PAZARLAMA LTD. ŞTİ.</div>
          {COMPANY.slice(0, 6).map(t => <div key={t} style={{ whiteSpace: 'pre' }}>{t}</div>)}
        </div>
      </div>

      <div style={{ ...cell, marginTop: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, height: 'auto', minHeight: 28, fontSize: 12 }}>
        <span><span style={{ fontSize: 11 }}>Sayın </span><b style={{ fontSize: 13 }}>{f.customerName}</b></span>
        <span style={{ fontSize: 11, whiteSpace: 'nowrap' }}>'den iade alınmıştır</span>
      </div>
      {f.note && <div style={{ fontSize: 10.5, marginTop: 3, color: '#444' }}>Açıklama: {f.note}</div>}

      <table style={{ borderCollapse: 'collapse', width: '100%', marginTop: 8, fontSize: 11, tableLayout: 'fixed', whiteSpace: 'nowrap' }}>
        <colgroup>{[24, undefined, 92, 56, 76, 86, 104].map((w, i) => <col key={i} style={w ? { width: w } : undefined} />)}</colgroup>
        <thead>
          <tr>{['#', 'MALZEME', 'KOD', 'ADET', 'DURUM', 'BİRİM FİYAT', 'TUTAR'].map(h => <th key={h} style={head}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => {
            const it = f.items[i];
            return (
              <tr key={i}>
                <td style={{ ...cell, textAlign: 'center' }}>{it ? i + 1 : ''}</td>
                <td style={cell}>{fit(it?.name, 270)}</td>
                <td style={{ ...cell, fontSize: 10 }}>{fit(it?.code, 92, 10)}</td>
                <td style={{ ...cell, textAlign: 'center' }}>{it ? fit(`${it.qty}${it.unit && it.unit !== 'Adet' ? ` ${it.unit}` : ''}`, 56) : ''}</td>
                <td style={{ ...cell, fontSize: 10 }}>{fit(it?.condition, 76, 10)}</td>
                <td style={num}>{it?.price ? trMoney(it.price) : ''}</td>
                <td style={num}>{it?.price ? `${trMoney(it.qty * it.price)} ${cur}` : ''}</td>
              </tr>
            );
          })}
          {hasPrices && (
            <tr>
              <td colSpan={5} style={{ border: 'none' }} />
              <td style={{ ...cell, fontSize: 10 }}>KDV %{f.vatRate}</td>
              <td style={num}>{trMoney(vat)} {cur}</td>
            </tr>
          )}
          <tr>
            <td colSpan={5} style={{ border: 'none' }} />
            <td style={{ ...cell, fontSize: 10, fontWeight: 700 }}>TOPLAM</td>
            <td style={{ ...num, fontWeight: 700 }}>{f.total ? `${trMoney(f.total)} ${cur}` : ''}</td>
          </tr>
        </tbody>
      </table>

      {f.total > 0 && (
        <div style={{ ...cell, marginTop: 10, height: 'auto', minHeight: 30, display: 'flex', alignItems: 'center', fontSize: 12 }}>
          <span style={{ fontSize: 11, marginRight: 6 }}>Yalnız</span><b>#{amountInWords(f.total, f.currency)}#</b>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10 }}>
        <div style={{ width: 200, textAlign: 'center' }}>
          <div style={{ height: 56 }} />
          <div style={{ borderTop: `1px solid ${line}`, paddingTop: 2, fontSize: 11 }}>Teslim Eden (Firma)</div>
          <div style={{ fontSize: 11, fontWeight: 700 }}>{f.deliveredBy || ''}</div>
        </div>
        <div style={{ width: 200, textAlign: 'center' }}>
          <div style={{ height: 56, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
            {signature && <img src={signature} alt="İmza" style={{ maxHeight: 56, maxWidth: 190 }} />}
          </div>
          <div style={{ borderTop: `1px solid ${line}`, paddingTop: 2, fontSize: 11 }}>Teslim Alan</div>
          <div style={{ fontSize: 11, fontWeight: 700 }}>{receiver}</div>
        </div>
      </div>
    </div>
  );
});

const inputCls = 'w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-sm';
const Box: React.FC<{ title: string; right?: React.ReactNode; children: React.ReactNode }> = ({ title, right, children }) => (
  <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2">
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs font-bold text-slate-500">{title}</span>{right}
    </div>
    {children}
  </div>
);

export const ReturnFormModal: React.FC<{
  /** Var olan form (no) ya da bağlanacak İade tahsilat satırı */
  no?: string;
  link?: Collection;
  customers: Customer[];
  quotes: Quote[];
  userName: string;
  currentRole: UserRole;
  canSign: boolean;
  /** Kaydedildi: no; cari bakiyeden düşüldüyse yeni İade satırı; bağlandıysa satır id'si */
  onIssued: (no: string, created?: Collection, linkId?: string) => void;
  onClose: () => void;
}> = ({ no: startNo, link, customers, quotes, userName, currentRole, canSign, onIssued, onClose }) => {
  const [no, setNo] = useState(startNo);
  const [f, setF] = useState<ReturnForm>(() => ({
    date: link?.date || today(), customerName: link?.customerName || '', deliveredBy: '', reason: RETURN_REASONS[0], note: '',
    items: [], vatRate: 20, total: link?.amount || 0, currency: link?.currency || 'TRY',
  }));
  const [deduct, setDeduct] = useState(!link);
  const [invoice, setInvoice] = useState<File | null>(null);
  const [sig, setSig] = useState<string>();
  const [loading, setLoading] = useState(!!startNo);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [empty, setEmpty] = useState(true);
  const [pickQuote, setPickQuote] = useState(false);
  const padRef = useRef<HTMLCanvasElement | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [sheetH, setSheetH] = useState(H);
  const saved = !!no;
  const set = (p: Partial<ReturnForm>) => setF(x => ({ ...x, ...p }));

  useLayoutEffect(() => { const h = sheetRef.current?.offsetHeight; if (h && h !== sheetH) setSheetH(h); });
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const fit = () => setScale(Math.min(1, el.clientWidth / W));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!startNo) return;
    let live = true;
    (async () => {
      try {
        const r = await fetchReturnForm(startNo);
        if (!live) return;
        if (!r) { setMsg('Form bulunamadı.'); return; }
        setF(r);
        if (r.signaturePath) { const d = await signatureDataUrl(r.signaturePath); if (live) setSig(d); }
      } catch { if (live) setMsg('Form bilgisi alınamadı.'); }
      finally { if (live) setLoading(false); }
    })();
    return () => { live = false; };
  }, [startNo]);

  // Kalemlerde fiyat varsa toplam kalemlerden (KDV dahil) hesaplanır; yoksa elle girilir
  const net = itemsNet(f.items);
  useEffect(() => {
    if (saved || net <= 0) return;
    const t = Math.round(net * (1 + f.vatRate / 100) * 100) / 100;
    setF(x => (x.total === t ? x : { ...x, total: t }));
  }, [net, f.vatRate, saved]);

  // Firmanın onaylı teklifleri (Tekliften çek)
  const custQuotes = useMemo(() => {
    const k = fold(f.customerName);
    if (!k) return [];
    return quotes.filter(q => q.status === 'onaylandi' && fold(q.customerName) === k && q.items?.length)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 15);
  }, [quotes, f.customerName]);

  const custSuggest = useMemo(() => {
    const q = fold(f.customerName);
    if (!q || saved) return [];
    const toks = q.split(/\s+/);
    if (customers.some(c => fold(c.name) === q)) return [];
    return customers.filter(c => toks.every(t => fold(c.name).includes(t))).slice(0, 8);
  }, [customers, f.customerName, saved]);

  const setItem = (i: number, p: Partial<ReturnItem>) => set({ items: f.items.map((it, j) => (j === i ? { ...it, ...p } : it)) });
  const addItem = () => set({ items: [...f.items, { name: '', qty: 1, price: 0, condition: RETURN_CONDITIONS[0], unit: 'Adet' }] });
  const fromQuote = (q: Quote) => {
    const add: ReturnItem[] = q.items.map(it => ({
      name: it.productName, code: it.code, qty: it.quantity, unit: it.unit,
      price: Math.round(it.unitPrice * (1 - (it.discount || 0) / 100) * 100) / 100, condition: RETURN_CONDITIONS[0],
    }));
    set({ items: [...f.items.filter(i => i.name.trim()), ...add], vatRate: q.items[0]?.vatRate ?? f.vatRate, currency: q.currency || f.currency });
    setPickQuote(false);
  };

  const cleanItems = f.items.filter(i => i.name.trim());
  const problem = !f.customerName.trim() ? 'Firma yazın.'
    : !cleanItems.length ? 'En az bir malzeme ekleyin.'
    : deduct && !(f.total > 0) ? 'Cari bakiyeden düşmek için tutar girin.'
    : empty ? 'Teslim alan imzası gerekli.' : '';

  const save = async () => {
    if (!padRef.current || problem || busy) return;
    setBusy(true); setMsg('');
    try {
      const png = await trimmedPng(padRef.current);
      const signaturePath = await uploadReturnFile('sig', png, 'imza.png');
      let invoicePath: string | undefined, invoiceName: string | undefined;
      if (invoice) { invoicePath = await uploadReturnFile('inv', invoice, invoice.name); invoiceName = invoice.name; }
      const form: ReturnForm = { ...f, customerName: f.customerName.trim(), items: cleanItems, signaturePath, invoicePath, invoiceName };
      const now = new Date().toISOString();
      const created: Collection | undefined = !link && deduct ? {
        id: `thl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, date: form.date, customerName: form.customerName,
        amount: form.total, currency: form.currency, method: 'İade',
        description: ['İade formu', form.reason, form.returnInvoiceNo && `İade fat. ${form.returnInvoiceNo}`].filter(Boolean).join(' · '),
        createdBy: currentRole, createdAt: now, updatedAt: now, updatedBy: userName,
      } : undefined;
      const n = await issueReturnForm(form, created ? {
        id: created.id, date: created.date, customer_name: created.customerName, amount: created.amount,
        currency: created.currency, description: created.description, created_by: created.createdBy,
      } : null, link?.id);
      if (created) created.receiptNo = n;
      setF({ ...form, no: n, signedBy: userName, signedAt: now });
      setSig(await blobToDataUrl(png));
      setNo(n);
      onIssued(n, created, link?.id);
    } catch { setMsg('Kaydedilemedi; bağlantıyı kontrol edip tekrar deneyin.'); }
    finally { setBusy(false); }
  };

  const clearPad = () => {
    const cv = padRef.current; if (!cv) return;
    cv.getContext('2d')!.clearRect(0, 0, cv.width, cv.height); setEmpty(true);
  };

  const send = async (download: boolean) => {
    if (!sheetRef.current || busy) return;
    setBusy(true); setMsg('');
    try {
      const safe = f.customerName.replace(/[\\/:*?"<>|]/g, '').slice(0, 60);
      const file = await buildPdf(sheetRef.current, `Iade Formu ${no} - ${safe}`);
      if (!download && navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [forShare(file)] }); return; } catch (e) { if ((e as Error)?.name === 'AbortError') return; }
      }
      const url = URL.createObjectURL(file);
      const a = document.createElement('a'); a.href = url; a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setMsg(`PDF indirildi (${file.name}).`);
    } catch { setMsg('PDF hazırlanamadı, tekrar deneyin.'); }
    finally { setBusy(false); }
  };

  const openInvoice = async () => {
    if (!f.invoicePath) return;
    try { await openReturnFile(f.invoicePath); } catch { setMsg('Dosya açılamadı.'); }
  };

  const receiver = f.signedBy || userName;
  const cur = CUR[f.currency] || 'TL';

  return createPortal(
    <div className="fixed inset-0 z-[60] bg-slate-900/70 flex items-stretch sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-[#F1F6FC] w-full sm:max-w-3xl sm:rounded-3xl shadow-2xl flex flex-col h-full sm:h-auto sm:max-h-[94vh] overflow-hidden">
        <div className="flex items-center gap-2 px-4 sm:px-6 py-4 bg-gradient-to-br from-[#0b2a4c] to-[#15457a] text-white pt-safe-4">
          <div className="min-w-0 flex-1">
            <h3 className="font-black text-lg tracking-tight">İade Malzeme Formu{no ? ` · ${no}` : ''}</h3>
            <p className="text-xs text-sky-200/80">
              {loading ? 'Yükleniyor…' : saved ? `Teslim alan ${receiver}${f.signedAt ? ` · ${new Date(f.signedAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}` : 'İmzalayınca sıra no verilir'}
            </p>
          </div>
          <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0" aria-label="Kapat"><X className="w-5 h-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {!saved && !loading && (
            <>
              <Box title="İade alınan firma">
                <SuggestInput<Customer>
                  placeholder="Firma adı yazın…"
                  value={f.customerName}
                  onChange={v => set({ customerName: v })}
                  onPick={c => set({ customerName: c.name })}
                  suggestions={custSuggest}
                  getKey={c => c.id}
                  inputClassName={inputCls}
                  disabled={!!link}
                  renderItem={c => <span className="text-sm font-semibold text-slate-800 break-words leading-snug">{c.name}</span>}
                />
                <div className="grid grid-cols-2 gap-2">
                  <label className="block"><span className="text-[11px] text-slate-500">Tarih</span>
                    <DateInput value={f.date} onChange={v => set({ date: v })} className={inputCls} />
                  </label>
                  <label className="block"><span className="text-[11px] text-slate-500">Teslim eden (firma)</span>
                    <input value={f.deliveredBy || ''} onChange={e => set({ deliveredBy: e.target.value })} placeholder="Ad soyad" className={inputCls} />
                  </label>
                </div>
              </Box>

              <Box title="İade nedeni">
                <div className="flex flex-wrap gap-1.5">
                  {RETURN_REASONS.map(r => (
                    <button key={r} type="button" onClick={() => set({ reason: r })}
                      className={`px-2.5 py-1.5 rounded-full text-xs font-bold ${f.reason === r ? 'bg-[#3B82C4] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>{r}</button>
                  ))}
                </div>
                <input value={f.note || ''} onChange={e => set({ note: e.target.value })} placeholder="Not (isteğe bağlı)…" className={inputCls} />
              </Box>

              <Box title="İade edilen malzemeler" right={custQuotes.length > 0 && (
                <button type="button" onClick={() => setPickQuote(v => !v)} className="text-xs font-bold text-[#3B82C4]">Tekliften çek</button>
              )}>
                {pickQuote && (
                  <div className="rounded-xl border border-sky-200 bg-sky-50 p-2 space-y-1">
                    <p className="text-[11px] text-slate-500">Onaylı teklif seçin; kalemleri eklenir (gereksizleri × ile çıkarın).</p>
                    {custQuotes.map(q => (
                      <button key={q.id} type="button" onClick={() => fromQuote(q)}
                        className="w-full text-left px-2 py-1.5 rounded-lg bg-white hover:bg-sky-100 text-sm flex justify-between gap-2">
                        <span className="font-semibold">{q.quoteNumber || 'Teklif'} <span className="text-xs text-slate-500 font-normal">· {q.items.length} kalem</span></span>
                        <span className="text-xs text-slate-500 shrink-0">{fmtDate(q.createdAt?.slice(0, 10))}</span>
                      </button>
                    ))}
                  </div>
                )}
                {f.items.map((it, i) => (
                  <div key={i} className="border border-slate-200 rounded-xl p-2 space-y-1.5">
                    <div className="flex gap-1.5">
                      <input value={it.name} onChange={e => setItem(i, { name: e.target.value })} placeholder="Malzeme adı" className={`${inputCls} font-semibold`} />
                      <button type="button" onClick={() => set({ items: f.items.filter((_, j) => j !== i) })} className="px-2 text-slate-400 hover:text-red-600" aria-label="Çıkar"><X className="w-4 h-4" /></button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      <label className="block"><span className="text-[10px] text-slate-500">Kod</span>
                        <input value={it.code || ''} onChange={e => setItem(i, { code: e.target.value })} className={inputCls} /></label>
                      <label className="block"><span className="text-[10px] text-slate-500">Adet</span>
                        <DecimalInput value={it.qty} onValueChange={v => setItem(i, { qty: v })} className={inputCls} /></label>
                      <label className="block"><span className="text-[10px] text-slate-500">Birim fiyat (KDV hariç)</span>
                        <DecimalInput value={it.price} onValueChange={v => setItem(i, { price: v })} className={inputCls} /></label>
                      <label className="block"><span className="text-[10px] text-slate-500">Durum</span>
                        <select value={it.condition} onChange={e => setItem(i, { condition: e.target.value })} className={inputCls}>
                          {RETURN_CONDITIONS.map(c => <option key={c}>{c}</option>)}
                        </select></label>
                    </div>
                  </div>
                ))}
                <button type="button" onClick={addItem} className="inline-flex items-center gap-1 text-xs font-bold text-[#3B82C4]"><Plus className="w-4 h-4" /> Kalem ekle</button>
                <div className="flex flex-wrap items-end justify-end gap-2 pt-1">
                  {net > 0 && (
                    <label className="block w-20"><span className="text-[10px] text-slate-500">KDV %</span>
                      <DecimalInput value={f.vatRate} onValueChange={v => set({ vatRate: v })} className={inputCls} /></label>
                  )}
                  <label className="block w-40"><span className="text-[10px] text-slate-500">Toplam (KDV dahil)</span>
                    <DecimalInput value={f.total} onValueChange={v => set({ total: v })} disabled={net > 0} className={`${inputCls} text-right font-bold disabled:bg-slate-50`} /></label>
                  <select value={f.currency} onChange={e => set({ currency: e.target.value as ReturnForm['currency'] })} className="w-20 px-2 py-2 border border-slate-200 rounded-xl bg-white text-sm">
                    {Object.keys(CUR).map(c => <option key={c} value={c}>{CUR[c]}</option>)}
                  </select>
                </div>
              </Box>

              <Box title="Fatura">
                <div className="grid grid-cols-2 gap-2">
                  <label className="block"><span className="text-[11px] text-slate-500">Bizden alınan fatura no</span>
                    <input value={f.saleInvoiceNo || ''} onChange={e => set({ saleInvoiceNo: e.target.value })} className={inputCls} /></label>
                  <label className="block"><span className="text-[11px] text-slate-500">İade faturası no</span>
                    <input value={f.returnInvoiceNo || ''} onChange={e => set({ returnInvoiceNo: e.target.value })} className={inputCls} /></label>
                </div>
                <label className="flex items-center justify-between gap-2 border-2 border-dashed border-slate-300 rounded-xl px-3 py-2 text-xs cursor-pointer hover:bg-slate-50">
                  <span className="inline-flex items-center gap-1.5 min-w-0"><Paperclip className="w-4 h-4 shrink-0" /><span className="break-all">{invoice ? invoice.name : 'İade faturası ekle (PDF / fotoğraf)'}</span></span>
                  <span className="text-slate-400 shrink-0">{invoice ? 'Değiştir' : 'Seç'}</span>
                  <input type="file" accept="application/pdf,image/*" className="hidden" onChange={e => setInvoice(e.target.files?.[0] || null)} />
                </label>
                {link ? (
                  <p className="text-[11px] text-slate-500">Bu form {fmtDate(link.date)} tarihli {trMoney(link.amount)} {CUR[link.currency]} İade kaydına bağlanacak.</p>
                ) : (
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={deduct} onChange={e => setDeduct(e.target.checked)} />
                    Cari bakiyeden düş (tahsilatlara "İade" olarak işle)
                  </label>
                )}
              </Box>
            </>
          )}

          <div ref={boxRef} className="w-full">
            {!saved && !loading && <p className="text-[11px] font-bold text-slate-500 px-1 mb-1">Önizleme</p>}
            <div style={{ width: W * scale, height: sheetH * scale, margin: '0 auto' }} className="shadow-md rounded overflow-hidden bg-white">
              <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: W }}>
                <ReturnSheet ref={sheetRef} f={{ ...f, no, items: saved ? f.items : cleanItems }} signature={sig} receiver={receiver} />
              </div>
            </div>
          </div>

          {saved && f.invoicePath && (
            <button type="button" onClick={openInvoice} className="w-full flex items-center gap-2 bg-white rounded-2xl border border-slate-200 p-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              <FileText className="w-4 h-4 text-[#3B82C4]" /> İade faturası <span className="text-xs text-slate-500 font-normal break-all">{f.invoiceName}</span>
            </button>
          )}

          {!saved && !loading && canSign && (
            <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-800">Teslim alan imzası · {userName}</span>
                <button type="button" onClick={clearPad} className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-slate-800"><Eraser className="w-4 h-4" /> Temizle</button>
              </div>
              <SignaturePad padRef={padRef} onChange={setEmpty} />
              <p className="text-[11px] text-slate-500">Parmağınızla ya da fareyle imzalayın.</p>
            </div>
          )}
          {!saved && !loading && !canSign && <p className="text-xs text-slate-500 px-1">İade formu kaydetme yetkiniz yok.</p>}
        </div>

        {(msg || (!saved && problem && !loading)) && (
          <p className="px-3 pt-2 bg-white text-xs text-slate-600">{msg || problem}</p>
        )}
        <div className="flex gap-2 p-3 bg-white border-t border-slate-200 pb-safe">
          {!saved ? (
            canSign && (
              <button onClick={save} disabled={!!problem || busy || loading}
                className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-sm font-bold">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Signature className="w-4 h-4" />} İmzala ve kaydet
                {f.total > 0 && <span className="font-normal opacity-80">· {trMoney(f.total)} {cur}</span>}
              </button>
            )
          ) : (
            <>
              <button onClick={() => send(true)} disabled={busy || loading}
                className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50">
                <Download className="w-4 h-4" /> İndir
              </button>
              <button onClick={() => send(false)} disabled={busy || loading}
                className="flex-[2] flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Gönder
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
