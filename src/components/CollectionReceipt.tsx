import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Eraser, Loader2, Send, Signature, X } from 'lucide-react';
import { Collection } from '../types';
import { trMoney } from '../lib/num';
import { amountInWords, fetchReceipt, issueReceipt, ReceiptMeta, saveSignature, signatureDataUrl } from '../lib/receipts';

/**
 * Dijital tahsilat makbuzu: kâğıt makbuzun (Enyap "Tahsilat Makbuzu") düzeni.
 * Aynı firmadan aynı gün alınan parçalar tek makbuzda. "İmzala ve kaydet" → sıra no verilir, imza saklanır;
 * sonra PDF olarak gönderilir / indirilir.
 */

const W = 760; // makbuz çizim genişliği (px); A5 yatay oranında
const H = 535;

export const COMPANY = [
  'İ.O.S.B. Sefaköy San. Sit. 4. Blok',
  'No: 21  Başakşehir / İSTANBUL',
  'Tel.  : (0.212) 510 25 36 - 37',
  '         : (0.212) 665 25 38 - 39',
  'Faks : (0.212) 510 25 39',
  'İkitelli V.D. : 336 056 1867',
  'Ticaret Sicil No: 830097-0',
  'Mersis No: 0336056186700016',
  'E-mail: info@enyapisi.com',
  'Web: www.enyapisi.com',
];

const fmtDate = (s?: string) => (s ? s.split('-').reverse().join('.') : '');
const CUR: Record<string, string> = { TRY: 'TL', USD: 'USD', EUR: 'EUR' };

type Kind = 'nakit' | 'kart' | 'havale' | 'cek' | 'senet';
const kindOf = (m: string): Kind =>
  m === 'Nakit' ? 'nakit' : m === 'Çek' ? 'cek' : m === 'Senet' ? 'senet' : m.startsWith('Kredi Kart') ? 'kart' : 'havale';
const KIND_LABEL: Record<Kind, string> = { nakit: 'NAKİT', kart: 'KREDİ KARTI', havale: 'HAVALE / EFT', cek: 'ÇEK', senet: 'SENET' };
const KIND_ORDER: Kind[] = ['nakit', 'kart', 'havale', 'cek', 'senet'];
/** Dökümlerde borçlu: firmanın kısa adı ("Murat Doğal Gaz Sıhhi Tes.İnş…" → "Murat Doğal Gaz"); şirket türü/iş kolu kelimesinde durur, en çok 3 kelime */
const STOP = new Set(['sıhhi', 'tesisat', 'tes', 'tesisatı', 'inş', 'inşaat', 'taah', 'taahhüt', 'müh', 'mühendislik', 'san', 'sanayi', 'tic', 'ticaret',
  've', 'ltd', 'şti', 'a.ş', 'aş', 'limited', 'şirketi', 'anonim', 'malzemeleri', 'malzeme', 'malz', 'mak', 'makina', 'makine', 'paz', 'pazarlama',
  'ith', 'ihr', 'ithalat', 'ihracat', 'sistemleri', 'yapı.', 'ltd.şti', 'san.ve', 'tic.ltd.şti']);
export function shortFirm(name: string): string {
  const words = name.trim().split(/\s+/);
  const out: string[] = [];
  for (const w of words) {
    const lw = w.toLocaleLowerCase('tr');
    const core = lw.replace(/[.,]+$/, '');
    if (out.length && (STOP.has(lw) || STOP.has(core) || /\.\S/.test(lw) || (lw.endsWith('.') && core.length <= 5))) break;
    out.push(w.replace(/[.,]+$/, ''));
    if (/\.\S/.test(w)) { out[0] = out[0].split('.')[0]; break; }
    if (out.length === 3) break;
  }
  return out.join(' ') || name;
}

/** Tek ödeme şeklinde "Sayın … 'den" satırının sonu */
const KIND_PHRASE: Record<Kind, string> = {
  nakit: "'den nakit olarak tahsil edilmiştir.",
  kart: "'den kredi kartı ile tahsil edilmiştir.",
  havale: "'den havale / EFT ile tahsil edilmiştir.",
  cek: "'den aşağıdaki çek(ler) tahsil edilmiştir.",
  senet: "'den aşağıdaki senet(ler) tahsil edilmiştir.",
};

/**
 * Makbuz içeriği ödeme şekline göre değişir (numara tek):
 * nakit / kart / havale → yalnız tutar (birden çok parça ya da açıklama varsa kısa döküm),
 * çek → çek dökümü, senet → senet dökümü; karışıkta üstte hepsi + toplam.
 */
export const ReceiptSheet = React.forwardRef<HTMLDivElement, {
  items: Collection[]; no?: string; signature?: string; collector: string;
}>(({ items, no, signature, collector }, ref) => {
  const first = items[0];
  const cur = CUR[first.currency] || 'TL';
  const of = (k: Kind) => items.filter(c => kindOf(c.method) === k);
  const kinds = KIND_ORDER.filter(k => of(k).length);
  const sum = (k: Kind) => of(k).reduce((t, c) => t + c.amount, 0);
  const total = items.reduce((t, c) => t + c.amount, 0);
  const cheques = of('cek');
  const notes = of('senet');
  const others = items.filter(c => ['nakit', 'kart', 'havale'].includes(kindOf(c.method)));
  const showOthers = others.length > 1 || others.some(c => c.description);
  const descs = [...new Set(items.map(c => c.description).filter(Boolean))];
  const line = '#1d2b3a';
  const cell: React.CSSProperties = { border: `1px solid ${line}`, padding: '3px 6px', height: 24, fontSize: 11, whiteSpace: 'nowrap' };
  const head: React.CSSProperties = { ...cell, fontWeight: 700, textAlign: 'center' };
  const dash = <div style={{ borderTop: `1px solid ${line}`, width: '60%', margin: '0 auto' }} />;
  const hasSenet = notes.length > 0;
  // Üstte hep aynı kutucuklar (kâğıttaki gibi); bu makbuzda olmayanlar düz çizgi. Havale yalnız varsa eklenir.
  const boxes: [string, number][] = [
    ['NAKİT', sum('nakit')],
    [hasSenet ? 'ÇEK / SENET' : 'ÇEK', sum('cek') + sum('senet')],
    ['KREDİ KARTI', sum('kart')],
    ...(sum('havale') > 0 ? [['HAVALE / EFT', sum('havale')] as [string, number]] : []),
  ];
  const num: React.CSSProperties = { ...cell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
  // Döküm tablolarında her değer sütununda ortalı
  const mid: React.CSSProperties = { ...cell, textAlign: 'center', verticalAlign: 'middle', fontVariantNumeric: 'tabular-nums' };
  const caption = (t: string) => <div style={{ fontSize: 11, fontWeight: 700, marginTop: 10, marginBottom: 3, letterSpacing: 0.3 }}>{t}</div>;
  return (
    <div ref={ref} style={{ width: W, background: '#fff', color: '#111', fontFamily: 'Arial, Helvetica, sans-serif', padding: '16px 26px 20px', boxSizing: 'border-box', position: 'relative' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
        <div>
          <div style={{ fontSize: 21, fontWeight: 800, letterSpacing: 0.3, lineHeight: 1.1 }}>TAHSİLAT MAKBUZU</div>
          <div style={{ marginTop: 1, display: 'flex', alignItems: 'baseline', gap: 6, lineHeight: 1.1 }}>
            <span style={{ fontSize: 11 }}>Sıra No.</span>
            <span style={{ fontSize: 22, color: '#C62828', fontWeight: 600, letterSpacing: 1 }}>{no || '—'}</span>
          </div>
          <div style={{ fontSize: 12, marginTop: 12 }}>Tarih: <b>{fmtDate(first.date)}</b></div>
          <table style={{ borderCollapse: 'collapse', marginTop: 10, width: 330, fontSize: 12 }}>
            <tbody>
              {boxes.map(([l, v]) => (
                <tr key={l}>
                  <td style={{ ...cell, width: 120 }}>{l}</td>
                  <td style={num}>{v ? trMoney(v) : dash}</td>
                  <td style={{ ...cell, width: 34, textAlign: 'center' }}>{cur}</td>
                </tr>
              ))}
              <tr>
                <td style={{ ...cell, fontWeight: 700 }}>TOPLAM</td>
                <td style={{ ...num, fontWeight: 700 }}>{trMoney(total)}</td>
                <td style={{ ...cell, textAlign: 'center' }}>{cur}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div style={{ marginLeft: 'auto', width: 'fit-content', fontSize: 10, lineHeight: 1.35 }}>
          <img src="/logo.png" alt="ENYAP" style={{ height: 34, display: 'block' }} />
          <div style={{ fontWeight: 800, fontSize: 11, margin: '3px 0 2px' }}>ISI SİSTEMLERİ PAZARLAMA LTD. ŞTİ.</div>
          <div>İ.O.S.B. Sefaköy San. Sit. 4. Blok</div>
          <div>No: 21&nbsp; Başakşehir / İSTANBUL</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'auto auto', columnGap: 4, justifyContent: 'start' }}>
            <span>Tel.</span><span>: (0.212) 510 25 36 - 37</span>
            <span /><span>: (0.212) 665 25 38 - 39</span>
            <span>Faks</span><span>: (0.212) 510 25 39</span>
          </div>
          <div>İkitelli V.D. : 336 056 1867</div>
          <div>Ticaret Sicil No: 830097-0</div>
          <div>Mersis No: 0336056186700016</div>
          <div>E-mail: info@enyapisi.com</div>
          <div>Web: www.enyapisi.com</div>
        </div>
      </div>

      <div style={{ ...cell, marginTop: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, height: 'auto', minHeight: 28, fontSize: 12 }}>
        <span><span style={{ fontSize: 11 }}>Sayın </span><b style={{ fontSize: 13 }}>{first.customerName}</b></span>
        <span style={{ fontSize: 11, whiteSpace: 'nowrap' }}>{kinds.length === 1 ? KIND_PHRASE[kinds[0]] : "'den aşağıdaki ödemeler tahsil edilmiştir."}</span>
      </div>
      {descs.length > 0 && !showOthers && (
        <div style={{ fontSize: 10.5, marginTop: 3, color: '#444' }}>Açıklama: {descs.join(' · ')}</div>
      )}

      {showOthers && (
        <>
          {caption('ÖDEME DÖKÜMÜ')}
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 11 }}>
            <thead><tr>{['ÖDEME ŞEKLİ', 'AÇIKLAMA', 'TUTAR'].map(h => <th key={h} style={head}>{h}</th>)}</tr></thead>
            <tbody>
              {others.map(c => (
                <tr key={c.id}>
                  <td style={{ ...mid, width: 130 }}>{c.method}</td>
                  <td style={mid}>{c.description || ''}</td>
                  <td style={{ ...mid, width: 140 }}>{trMoney(c.amount)} {cur}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {cheques.length > 0 && (
        <>
          {caption('ÇEK DÖKÜMÜ')}
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 11 }}>
            <thead><tr>{['BORÇLU', 'BANKA ADI', 'BANKA ŞUBESİ', 'ÇEK NO', 'HESAP NO', 'ÇEK TARİHİ', 'ÇEK TUTARI'].map(h => <th key={h} style={head}>{h}</th>)}</tr></thead>
            <tbody>
              {cheques.map(c => (
                <tr key={c.id}>
                  <td style={mid}>{c.drawer?.trim() ? shortFirm(c.drawer) : shortFirm(c.customerName)}</td>
                  <td style={mid}>{c.bankName || ''}</td>
                  <td style={mid}>{c.bankBranch || ''}</td>
                  <td style={mid}>{c.checkNo || ''}</td>
                  <td style={mid}>{c.accountNo || ''}</td>
                  <td style={{ ...mid }}>{fmtDate(c.dueDate)}</td>
                  <td style={mid}>{trMoney(c.amount)} {cur}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {notes.length > 0 && (
        <>
          {caption('SENET DÖKÜMÜ')}
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 11 }}>
            <thead><tr>{['BORÇLU', 'SENET NO', 'VADE', 'SENET TUTARI'].map(h => <th key={h} style={head}>{h}</th>)}</tr></thead>
            <tbody>
              {notes.map(c => (
                <tr key={c.id}>
                  <td style={mid}>{c.drawer?.trim() ? shortFirm(c.drawer) : shortFirm(c.customerName)}</td>
                  <td style={mid}>{c.checkNo || ''}</td>
                  <td style={{ ...mid, width: 110 }}>{fmtDate(c.dueDate)}</td>
                  <td style={{ ...mid, width: 140 }}>{trMoney(c.amount)} {cur}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <div style={{ ...cell, marginTop: 16, height: 'auto', minHeight: 30, display: 'flex', alignItems: 'center', fontSize: 12 }}>
        <span style={{ fontSize: 11, marginRight: 6 }}>Yalnız</span><b>#{amountInWords(total, first.currency)}#</b>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
        <div style={{ width: 210, textAlign: 'center' }}>
          <div style={{ fontSize: 11 }}>Tahsil Eden</div>
          <div style={{ fontSize: 11, fontWeight: 700 }}>{collector}</div>
          <div style={{ height: 58, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {signature && <img src={signature} alt="İmza" style={{ maxHeight: 56, maxWidth: 200 }} />}
          </div>
        </div>
      </div>
    </div>
  );
});

/** Parmakla imza alanı */
export const SignaturePad: React.FC<{ onChange: (empty: boolean) => void; padRef: React.MutableRefObject<HTMLCanvasElement | null> }> = ({ onChange, padRef }) => {
  const drawing = useRef(false);
  useEffect(() => {
    const cv = padRef.current!;
    const ratio = window.devicePixelRatio || 1;
    cv.width = cv.offsetWidth * ratio; cv.height = cv.offsetHeight * ratio;
    const ctx = cv.getContext('2d')!;
    ctx.scale(ratio, ratio); ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0b2a6b';
  }, [padRef]);
  const pos = (e: React.PointerEvent) => { const r = padRef.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  return (
    <canvas ref={padRef} className="w-full h-36 bg-white rounded-xl border-2 border-dashed border-slate-300 touch-none"
      onPointerDown={e => { drawing.current = true; (e.target as HTMLElement).setPointerCapture(e.pointerId); const ctx = padRef.current!.getContext('2d')!; const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 0.1, y + 0.1); ctx.stroke(); onChange(false); }}
      onPointerMove={e => { if (!drawing.current) return; const ctx = padRef.current!.getContext('2d')!; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); }}
      onPointerUp={() => { drawing.current = false; }}
      onPointerCancel={() => { drawing.current = false; }} />
  );
};

/** Çizimi boş kenarlarından kırpıp PNG yapar */
export function trimmedPng(cv: HTMLCanvasElement): Promise<Blob> {
  const ctx = cv.getContext('2d')!;
  const { width, height } = cv;
  const px = ctx.getImageData(0, 0, width, height).data;
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (px[(y * width + x) * 4 + 3] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  const pad = 6;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
  const out = document.createElement('canvas');
  out.width = Math.max(1, x1 - x0 + 1); out.height = Math.max(1, y1 - y0 + 1);
  out.getContext('2d')!.drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return new Promise((res, rej) => out.toBlob(b => (b ? res(b) : rej(new Error('imza'))), 'image/png'));
}

export const blobToDataUrl = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = rej; r.readAsDataURL(b); });

export async function buildPdf(node: HTMLElement, fileName: string): Promise<File> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas-pro'), import('jspdf')]);
  // Ölçekli önizleme yerine tam boy kopya çizilir
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;left:-10000px;top:0;';
  const clone = node.cloneNode(true) as HTMLElement;
  holder.appendChild(clone);
  document.body.appendChild(holder);
  try {
    await Promise.all([...clone.querySelectorAll('img')].map(img => (img.complete ? null : new Promise(r => { img.onload = img.onerror = r; }))));
    const canvas = await html2canvas(clone, { scale: 3, backgroundColor: '#ffffff', useCORS: true });
    const pdf = new jsPDF({ unit: 'mm', format: 'a5', orientation: 'landscape', compress: true });
    const pw = 210, ph = 148, m = 6;
    const ratio = canvas.height / canvas.width;
    let w = pw - 2 * m, h = w * ratio;
    if (h > ph - 2 * m) { h = ph - 2 * m; w = h / ratio; }
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', (pw - w) / 2, m, w, h);
    return new File([pdf.output('blob')], `${fileName}.pdf`, { type: 'application/pdf' });
  } finally {
    holder.remove();
  }
}

export const CollectionReceipt: React.FC<{
  items: Collection[];
  /** Bu oturumda verilen no (eşitleme gelmeden tekrar açılırsa) */
  knownNo?: string;
  userName: string;
  canSign: boolean;
  onIssued: (no: string, ids: string[]) => void;
  onClose: () => void;
}> = ({ items, knownNo, userName, canSign, onIssued, onClose }) => {
  const [no, setNo] = useState(knownNo || items.find(c => c.receiptNo)?.receiptNo);
  const [meta, setMeta] = useState<ReceiptMeta | null>(null);
  const [sig, setSig] = useState<string>();
  const [loading, setLoading] = useState(!!no);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [signing, setSigning] = useState(false);
  const [empty, setEmpty] = useState(true);
  const padRef = useRef<HTMLCanvasElement | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [sheetH, setSheetH] = useState(H);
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
    if (!no) { setLoading(false); return; }
    let live = true;
    (async () => {
      try {
        const m = await fetchReceipt(no);
        if (!live) return;
        setMeta(m);
        if (m?.signaturePath) { const d = await signatureDataUrl(m.signaturePath); if (live) setSig(d); }
      } catch { if (live) setMsg('Makbuz bilgisi alınamadı.'); }
      finally { if (live) setLoading(false); }
    })();
    return () => { live = false; };
  }, [no]);

  const collector = meta?.signedBy || meta?.issuedBy || userName;
  const unsigned = !sig;

  const sign = async () => {
    if (!padRef.current || empty || busy) return;
    setBusy(true); setMsg('');
    try {
      const png = await trimmedPng(padRef.current);
      const ids = items.map(c => c.id);
      const n = no || await issueReceipt(ids);
      if (!no) { setNo(n); onIssued(n, ids); }
      await saveSignature(n, png);
      setSig(await blobToDataUrl(png));
      setMeta(m => ({ ...(m || { no: n, issuedAt: new Date().toISOString() }), signedBy: userName, signedAt: new Date().toISOString() }));
      setSigning(false);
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
      const safe = items[0].customerName.replace(/[\\/:*?"<>|]/g, '').slice(0, 60);
      const file = await buildPdf(sheetRef.current, `Tahsilat Makbuzu ${no} - ${safe}`);
      if (!download && navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file] }); return; } catch (e) { if ((e as Error)?.name === 'AbortError') return; }
      }
      const url = URL.createObjectURL(file);
      const a = document.createElement('a'); a.href = url; a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setMsg(`PDF indirildi (${file.name}).`);
    } catch { setMsg('PDF hazırlanamadı, tekrar deneyin.'); }
    finally { setBusy(false); }
  };

  return createPortal(
    <div className="fixed inset-0 z-[60] bg-slate-900/70 flex items-stretch sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-[#F1F6FC] w-full sm:max-w-3xl sm:rounded-3xl shadow-2xl flex flex-col h-full sm:h-auto sm:max-h-[94vh] overflow-hidden">
        <div className="flex items-center gap-2 px-4 sm:px-6 py-4 bg-gradient-to-br from-[#0b2a4c] to-[#15457a] text-white pt-safe-4">
          <div className="min-w-0 flex-1">
            <h3 className="font-black text-lg tracking-tight">Tahsilat Makbuzu{no ? ` · ${no}` : ''}</h3>
            <p className="text-xs text-sky-200/80">
              {loading ? 'Yükleniyor…' : unsigned ? 'İmzalayınca sıra no verilir' : `İmzalayan ${meta?.signedBy || userName}${meta?.signedAt ? ` · ${new Date(meta.signedAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}`}
            </p>
          </div>
          <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0" aria-label="Kapat"><X className="w-5 h-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          <div ref={boxRef} className="w-full">
            <div style={{ width: W * scale, height: sheetH * scale, margin: '0 auto' }} className="shadow-md rounded overflow-hidden bg-white">
              <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: W }}>
                <ReceiptSheet ref={sheetRef} items={items} no={no} signature={sig} collector={collector} />
              </div>
            </div>
          </div>

          {!loading && canSign && (unsigned || signing) && (
            <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-800">Tahsil eden imzası · {userName}</span>
                <button type="button" onClick={clearPad} className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-slate-800"><Eraser className="w-4 h-4" /> Temizle</button>
              </div>
              <SignaturePad padRef={padRef} onChange={setEmpty} />
              <p className="text-[11px] text-slate-500">Parmağınızla ya da fareyle imzalayın.</p>
            </div>
          )}
          {!loading && !canSign && unsigned && <p className="text-xs text-slate-500 px-1">Makbuzu imzalama yetkiniz yok.</p>}
        </div>

        {msg && <p className="px-3 pt-2 bg-white text-xs text-slate-600">{msg}</p>}
        <div className="flex gap-2 p-3 bg-white border-t border-slate-200 pb-safe">
          {(unsigned || signing) ? (
            canSign && (
              <button onClick={sign} disabled={empty || busy || loading}
                className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-sm font-bold">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Signature className="w-4 h-4" />} İmzala ve kaydet
              </button>
            )
          ) : (
            <>
              {canSign && (
                <button onClick={() => { setSigning(true); setEmpty(true); }} className="px-3 py-2.5 rounded-xl border border-slate-300 text-slate-600 text-xs font-bold hover:bg-slate-50">Yeniden imzala</button>
              )}
              <button onClick={() => send(true)} disabled={busy}
                className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50">
                <Download className="w-4 h-4" /> İndir
              </button>
              <button onClick={() => send(false)} disabled={busy}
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
