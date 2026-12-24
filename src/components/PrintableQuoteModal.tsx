import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Loader2, Share2, X } from 'lucide-react';
import { Customer, Quote } from '../types';
import { fileFirm } from '../lib/fileFirm';
import { revBase, revOf } from '../lib/quoteRules';
import { OWN_CREATOR, embedQuoteData } from '../lib/pdfParse';
import { dayOf } from '../lib/dates';
import { Cur, Totals, VAT_RATE, lineAmounts, sumLines } from '../lib/quoteTotals';

interface PrintableQuoteModalProps {
  quote: Quote | null;
  /** Teklifin müşterisi: teklifte telefon yoksa karttaki telefon yazılır */
  customer?: Customer;
  onClose: () => void;
  /** PDF paylaşıldı / indirildi (müşteriye gönderildi) */
  onSent?: () => void;
}

interface Line {
  no: number;
  qty: number;
  unit: string;
  price: number;
  disc: number;
  netUnit: number;
  gross: number;
  discAmount: number;
  net: number;
  cur: Cur;
  nameRows: string[]; // ürün adının sayfadaki satırları
}

/*
 * Ölçüler (mm) Mikro'nun orijinal "FİYAT TEKLİFİ" PDF'inden (70423) yazı yazı okunmuştur: `y` hep yazının
 * taban çizgisidir (Mikro'da aynı satırdaki sütunlar birbirinden 0,3-0,5 mm kayıktır, bilerek aynen durur).
 * Kalem satırları 72,92 mm'den başlar, 5,03 mm aralıkla 28 satır sığar, alt bölüm 213,7 mm'dedir.
 */
const FONT_PT = 8.04;
const ROW_BASE = 72.92;
const ROW_PITCH = 5.03;
const ROWS_PER_PAGE = 28;
/** Ürün tanımı sütununun genişliği (mm) */
const NAME_WIDTH_MM = 86.23;
/** Ölçüm yapılamazsa (eski tarayıcı) bir satıra sığan yaklaşık karakter sayısı */
const NAME_CHARS_PER_ROW = 52;

/**
 * Ürün adını 86 mm'lik sütuna sığan satırlara böler (gerçek yazı genişliğiyle). Sayfada da bu satırlar
 * aynen yazılır, tarayıcı ayrıca bölmez: sayılan satır ile görünen satır hep aynıdır, kalem altında boşluk kalmaz.
 * Alt satıra yalnız işaret kalıyorsa (")") Mikro'daki gibi yazılmaz.
 */
let measureCtx: CanvasRenderingContext2D | null | undefined;
function splitName(name: string): string[] {
  if (measureCtx === undefined) {
    measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  }
  const ctx = measureCtx;
  // Yazı tipi sonradan inebilir: her ölçümde yeniden verilir
  if (ctx) ctx.font = "8.04pt Arimo, Arial, 'Liberation Sans', Helvetica, sans-serif";
  const maxPx = (NAME_WIDTH_MM / 25.4) * 96;
  const fits = (t: string) => (ctx ? ctx.measureText(t).width <= maxPx : t.length <= NAME_CHARS_PER_ROW);
  const rows: string[] = [];
  // Addaki çift boşluklar korunur (Mikro'daki gibi)
  for (const word of name.trim().match(/\s*\S+/g) || []) {
    const next = rows.length ? rows[rows.length - 1] + word : word;
    if (rows.length && fits(next)) rows[rows.length - 1] = next;
    else rows.push(word.trim());
  }
  if (rows.length > 1 && !/[\p{L}\p{N}]/u.test(rows[rows.length - 1])) rows.pop();
  return rows.length ? rows : [''];
}

const num = (v: number) =>
  v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const trDate = (d: Date) => d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });

/** Mikro'daki gibi telefon: alan kodu ve numara ayrı ("246", "210 21 00") */
const splitPhone = (v: string): [string, string] => {
  let d = (v || '').replace(/\D/g, '');
  if (d.startsWith('90') && d.length === 12) d = d.slice(2);
  if (d.startsWith('0')) d = d.slice(1);
  if (d.length === 3) return [d, '']; // yalnız alan kodu (Mikro'daki gibi)
  if (d.length !== 10) return ['', (v || '').trim()];
  return [d.slice(0, 3), `${d.slice(3, 6)} ${d.slice(6, 8)} ${d.slice(8)}`];
};

/** Excel'den aktarılan tekliflerin kalemi yok; tutarlar KDV dahil döviz kırılımından gelir */
const importedTotals = (q: Quote): Record<Cur, Totals> => {
  const mk = (grand: number): Totals => { const net = grand / (1 + VAT_RATE); return { gross: net, discount: 0, net, vat: grand - net, grand }; };
  return {
    USD: mk(q.amountUsd || 0),
    EUR: mk(q.amountEur || 0),
    TL: mk(q.amountTry || (q.amountUsd || q.amountEur ? 0 : q.totalAmount || 0)),
  };
};

/** Dosya adı: "Enorpa Enerji EK20260004 16-10-2026" (firma adı aynen, teklif no işaretsiz, tarih) */
const fileNameFor = (q: Quote) => {
  const firm = fileFirm(q.customerName).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const no = (q.quoteNumber || '').replace(/[^\p{L}\p{N}]/gu, '').replace(/(\d)R(\d+)$/i, '$1-R$2'); // revize eki tireli: 70368-R1
  const d = new Date(q.createdAt);
  const date = `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
  return [firm, no, date].filter(Boolean).join(' ');
};

/** Punto → yazı kutusunun (satır yüksekliği 1) üstünden taban çizgisine uzaklık, mm (Arimo/Arial) */
const baseOffset = (pt: number) => pt * (25.4 / 72) * 0.8465;

/** Mikro'daki gibi mm cinsinden konumlanmış tek satır yazı: sol (x) ya da sağ (r) kenar, taban çizgisi (y).
 *  PDF'e çizerken (`pdfPageText.ts`) data-* içindeki ölçüler aynen kullanılır. `w`: taşan kısım kesilir */
const T: React.FC<{
  x?: number; r?: number; y: number; w?: number;
  b?: boolean; i?: boolean; red?: boolean; size?: number;
  children?: React.ReactNode;
}> = ({ x, r, y, w, b, i, red, size = FONT_PT, children }) => (
  <div
    className="rq-t"
    data-x={x} data-r={r} data-y={y} data-pt={size}
    style={{
      left: x !== undefined ? `${x}mm` : undefined,
      right: r !== undefined ? `${210 - r}mm` : undefined,
      top: `${y - baseOffset(size)}mm`,
      width: w !== undefined ? `${w}mm` : undefined,
      overflow: w !== undefined ? 'hidden' : undefined,
      whiteSpace: 'pre',
      fontWeight: b ? 700 : 400,
      fontStyle: i ? 'italic' : 'normal',
      color: red ? '#ff0000' : undefined,
      fontSize: `${size}pt`,
    }}
  >
    {children}
  </div>
);

/** Yatay çizgi (y: üst kenar) */
const HLine: React.FC<{ y: number; x1?: number; x2?: number; h?: number }> = ({ y, x1 = 8.21, x2 = 203.2, h = 0.35 }) => (
  <div className="rq-hl" style={{ top: `${y}mm`, left: `${x1}mm`, width: `${x2 - x1}mm`, height: `${h}mm` }} />
);

const PAGE_CSS = `
.rq-page{position:relative;width:210mm;height:297mm;overflow:hidden;background:#fff;color:#000;
  font-family:Arimo,Arial,'Liberation Sans',Helvetica,sans-serif;font-size:8.04pt;line-height:1;
  -webkit-print-color-adjust:exact;print-color-adjust:exact}
.rq-t{position:absolute}
.rq-hl{position:absolute;background:#000}
.rq-img{position:absolute;display:block;max-width:none}
.rq-box{position:absolute;box-sizing:border-box;border:0.254mm solid #000;border-radius:2.78mm}
#rq-print{display:none}
@media print{
  @page{size:A4;margin:0}
  html,body{background:#fff!important;margin:0!important;padding:0!important}
  body>*:not(#rq-print){display:none!important}
  #rq-print{display:block!important}
  .rq-page{break-after:page;page-break-after:always}
  .rq-page:last-child{break-after:auto;page-break-after:auto}
}
`;

export const PrintableQuoteModal: React.FC<PrintableQuoteModalProps> = ({ quote, customer, onClose, onSent }) => {
  const printedAt = useMemo(() => new Date(), []);
  // Telefonda A4 sayfası ekrana sığsın diye önizleme küçültülür
  const fitZoom = () => Math.min(1, (window.innerWidth - 24) / 794);
  const [zoom, setZoom] = useState(fitZoom);
  useEffect(() => {
    const onResize = () => setZoom(fitZoom());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Arimo inince satırlar gerçek yazı tipiyle yeniden bölünür
  const [fontReady, setFontReady] = useState(false);
  const lines = useMemo<Line[]>(() => {
    if (!quote) return [];
    return (quote.items || []).map((it, i) => {
      const name = (it.productName + (it.notes ? ` ${it.notes}` : '')).trim();
      return {
        no: i + 1,
        unit: (it.unit || 'Adet').toLocaleUpperCase('tr-TR'),
        ...lineAmounts(it, quote),
        nameRows: splitName(name),
      };
    });
  }, [quote, fontReady]);

  // PDF kaydederken dosya adı tarayıcı başlığından gelir
  useEffect(() => {
    if (!quote) return;
    const prev = document.title;
    document.title = fileNameFor(quote);
    return () => { document.title = prev; };
  }, [quote]);

  // Gönder: açılışta sayfalar arka planda PDF dosyasına çevrilir; düğmeye basınca telefonun paylaş menüsü
  // açılır (WhatsApp, WhatsApp Business, Gmail…). Paylaşım desteklenmiyorsa PDF indirilir.
  const capRef = useRef<HTMLDivElement>(null);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfState, setPdfState] = useState<'idle' | 'busy' | 'ready' | 'error'>('idle');
  const [shareMsg, setShareMsg] = useState('');
  useEffect(() => {
    if (!quote) return;
    let cancelled = false;
    setPdfState('busy'); setPdfFile(null);
    (async () => {
      try {
        // Arimo (Arial ile aynı ölçüler) önce: Android'de "Arial" telefonun kendi yazı tipine
        // yönleniyordu (Samsung yazı stili), PDF Mikro'dan farklı ve kalınsız çıkıyordu.
        const faces = ['400 8pt Arimo', '700 8pt Arimo', 'italic 700 8pt Arimo'];
        await Promise.race([
          Promise.all(faces.map(f => document.fonts?.load(f).catch(() => undefined))).then(() => document.fonts?.ready),
          new Promise(r => setTimeout(r, 3000)),
        ]);
        if (cancelled) return;
        flushSync(() => setFontReady(true));
        const root = capRef.current;
        if (!root) throw new Error('sayfa yok');
        await Promise.all(Array.from(root.querySelectorAll('img')).map(img => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined))));
        const [{ jsPDF }, pageText] = await Promise.all([import('jspdf'), import('../lib/pdfPageText')]);
        const newPdf = () => {
          const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
          // PDF'in kendi başlığı: bazı görüntüleyiciler (WhatsApp'tan açılınca) dosya adı yerine bunu gösterir
          pdf.setProperties({ title: fileNameFor(quote), subject: `Fiyat Teklifi ${revBase(quote.quoteNumber)}`, author: 'Enyap Isı Sistemleri', creator: OWN_CREATOR,
            // "PDF'ten doldur" birebir okusun diye: PDF'te görünen bilgiler burada da taşınır (kod, iç not yazılmaz)
            ...(quote.items?.length ? { keywords: embedQuoteData({
              no: revBase(quote.quoteNumber), rev: revOf(quote.quoteNumber), customer: quote.customerName, phone: quote.customerPhone || undefined,
              date: dayOf(quote.createdAt), term: quote.paymentTerm, by: quote.preparedBy,
              items: quote.items.map(it => ({ productName: it.productName, notes: it.notes, quantity: it.quantity, unit: it.unit, unitPrice: it.unitPrice, discount: it.discount, currency: it.currency || quote.currency })),
            }) } : {}),
          });
          return pdf;
        };
        const els = Array.from(root.querySelectorAll<HTMLElement>('.rq-page'));
        let pdf = newPdf();
        try {
          // Gerçek yazılı PDF (Mikro'nunki gibi)
          await pageText.addArimo(pdf);
          const images = new Map<string, Uint8Array>();
          for (let i = 0; i < els.length; i++) {
            if (i > 0) pdf.addPage();
            await pageText.drawTextPage(pdf, els[i], images);
            if (cancelled) return;
          }
        } catch (e) {
          // Yazı tipi inemedi (çevrimdışı) ya da tipte olmayan bir harf var: eskisi gibi sayfa resmi
          console.warn('Teklif PDF yazı olarak çizilemedi, resim kullanılıyor', e);
          pdf = newPdf();
          const { default: html2canvas } = await import('html2canvas-pro');
          for (let i = 0; i < els.length; i++) {
            // Sadece teklif sayfası kopyalanır (uygulamanın geri kalanı atlanır: büyük listelerde çok hızlandırır)
            const canvas = await html2canvas(els[i], {
              scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false,
              ignoreElements: el => el.parentElement === document.body && el !== root && el.tagName !== 'STYLE' && el.tagName !== 'LINK',
            });
            if (i > 0) pdf.addPage();
            pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297);
            if (cancelled) return;
          }
        }
        const blob = pdf.output('blob');
        if (!cancelled) { setPdfFile(new File([blob], `${fileNameFor(quote)}.pdf`, { type: 'application/pdf' })); setPdfState('ready'); }
      } catch {
        if (!cancelled) setPdfState('error');
      }
    })();
    return () => { cancelled = true; };
  }, [quote]);

  const sendPdf = async () => {
    if (!pdfFile || !quote) return;
    setShareMsg('');
    try {
      // Yalnızca dosya paylaşılır: yanına yazı eklenince WhatsApp dosya adını "DOC-…-WA0001" yapıyor
      if (navigator.canShare?.({ files: [pdfFile] })) {
        await navigator.share({ files: [pdfFile] });
        onSent?.();
        return;
      }
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return; // paylaşım penceresi kapatıldı
    }
    // Paylaşım yoksa (ör. bazı bilgisayarlar): PDF indirilir
    const url = URL.createObjectURL(pdfFile);
    const a = document.createElement('a');
    a.href = url; a.download = pdfFile.name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    onSent?.();
    setShareMsg(`PDF indirildi (${pdfFile.name}); WhatsApp ya da e-postaya ek olarak ekleyebilirsiniz.`);
  };

  if (!quote) return null;

  // Sayfalara böl: uzun ürün adları birden fazla satır kaplar
  const pages: Line[][] = [];
  let used = ROWS_PER_PAGE;
  lines.forEach(l => {
    if (used + l.nameRows.length > ROWS_PER_PAGE) { pages.push([]); used = 0; }
    pages[pages.length - 1].push(l);
    used += l.nameRows.length;
  });
  if (pages.length === 0) pages.push([]);

  const useImported = lines.length === 0 && !!quote.imported;
  const giver = (quote.preparedBy || 'Emre Karakaya').trim().toLocaleUpperCase('tr-TR').replace(/\s+(\S+)$/, '  $1'); // Mikro ad ile soyadı iki boşlukla ayırır
  const quoteDate = trDate(new Date(quote.createdAt));
  const stamp = `${trDate(printedAt)} ${printedAt.toLocaleTimeString('tr-TR')}`;
  const [area, phoneNo] = splitPhone((quote.customerPhone || '').trim() || customer?.phone || '');
  const [faxArea, faxNo] = splitPhone(customer?.fax || '');
  const paymentTerm = quote.paymentTerm ? quote.paymentTerm.toLocaleUpperCase('tr-TR').replace(/G[ÜU]N$/, 'Gün') : '';

  const renderPage = (pi: number) => {
    const pageLines = pages[pi];
    // Şablondaki gibi her sayfanın altında o sayfaya kadarki toplamlar
    const totals = useImported ? importedTotals(quote) : sumLines(pages.slice(0, pi + 1).flat());

    let rowIndex = 0;
    const rows = pageLines.map(l => {
      const y = ROW_BASE + rowIndex * ROW_PITCH;
      rowIndex += l.nameRows.length;
      return (
        <React.Fragment key={l.no}>
          <T r={13.52} y={y + 0.26}>{l.no}</T><T r={14.69} y={y - 0.29}>)</T>
          {l.nameRows.map((t, k) => <T key={k} x={16.93} y={y + k * ROW_PITCH + 0.52}>{t}</T>)}
          <T r={111.69} y={y}>{num(l.qty)}</T>
          <T x={114.98} y={y}>{l.unit}</T>
          <T r={138.14} y={y - 0.29}>{num(l.price)}</T>
          <T r={146.05} y={y}>{Math.round(l.disc)}</T>
          <T x={148.51} y={y}>0,00</T>
          <T r={168.54} y={y}>{num(l.netUnit)}</T>
          <T x={169.34} y={y}>{l.cur}</T>
          <T r={194.2} y={y - 0.29}>{num(l.net)}</T>
          <T x={195.54} y={y}>{l.cur}</T>
        </React.Fragment>
      );
    });
    if (useImported) {
      const text = splitName(quote.notes || 'Teklif toplamı (kalem detayı sistemde yok)');
      rowIndex = text.length;
      rows.push(
        <React.Fragment key="imp">
          <T r={13.52} y={ROW_BASE + 0.26}>1</T><T r={14.69} y={ROW_BASE - 0.29}>)</T>
          {text.map((t, k) => <T key={k} x={16.93} y={ROW_BASE + k * ROW_PITCH + 0.52}>{t}</T>)}
        </React.Fragment>
      );
    }
    // Sayfa dolmadıysa son kalemin altına çizgi (şablonun 2. sayfasındaki gibi)
    const endLineY = ROW_BASE + (rowIndex - 1) * ROW_PITCH + 4.51;

    const sumRows: [string, keyof Totals, number][] = [
      ['Ara Toplam', 'gross', 223.31],
      ['Toplam İskonto', 'discount', 229.11],
      ['Ara Toplam', 'net', 234.95],
      ['KDV', 'vat', 241.3],
      ['G.TOPLAM', 'grand', 246.59],
    ];

    return (
      <div className="rq-page">
        {/* Başlık */}
        <img src="/teklif-logo.jpg" alt="Enyap Isı Sistemleri Pazarlama Ltd. Şti." className="rq-img"
          style={{ left: '10.33mm', top: '10.03mm', width: '52.11mm', height: '21.72mm' }} />
        <T x={182.2} y={10.5}>Sayfa</T>
        <T r={194.96} y={10.5}>{pi + 1}</T>
        <T r={193.97} y={15.75}>{stamp}</T>
        <T x={101.26} y={19.13} b size={9.96}>FİYAT TEKLİFİ</T>
        <HLine y={19.52} x1={101.26} x2={125.69} h={0.38} />

        {/* Firma ve teklif bilgileri */}
        <T x={9.02} y={37.3} b>Firma</T><T x={26.59} y={37.3} b>:</T>
        {/* Uzun ünvan Mikro'daki gibi tek satırda kalır, Teklif No'dan önce kesilir */}
        <T x={36.24} y={37.3} w={85.73} b>{quote.customerName.toLocaleUpperCase('tr-TR')}</T>
        <T x={9.02} y={46.57} b>Tel</T><T x={26.59} y={46.27} b>:</T><T x={36.24} y={45.76} b>{area}</T><T x={47.62} y={46.02} b>{phoneNo}</T>
        <T x={9.02} y={53.17} b>Faks</T><T x={26.59} y={53.17} b>:</T><T x={36.24} y={52.62} b>{faxNo ? faxArea : area}</T><T x={47.62} y={52.62} b>{faxNo}</T>
        <T x={136.54} y={37.3} b>Teklif No</T><T x={166.29} y={37.3} b>:</T><T x={175.18} y={37.3} b>{revBase(quote.quoteNumber)}</T>
        <T x={136.78} y={45.76} b>Teklif Tarihi</T><T x={166.29} y={45.76} b>:</T><T x={175.18} y={45.76} b>{quoteDate}</T>
        <T x={136.52} y={52.62} b>Vade Tarihi</T><T x={174.33} y={52.62} b>{paymentTerm}</T>

        {/* Tablo başlığı */}
        <HLine y={61.02} />
        <T x={7.66} y={64.52} b i>S. No</T>
        <T x={16.93} y={64.52} b i>Ürün Tanımı</T>
        <T x={105.28} y={64.22} b i>Miktar</T>
        <T x={116.16} y={64.22} b i>Br.</T>
        <T x={127.8} y={64.52} b i>B.Fiyatı</T>
        <T x={146.05} y={64.52} b i>İsk.%</T>
        <T x={159.19} y={64.52} b i>Net Bir. Fy.</T>
        <T x={176.23} y={64.26} b>Net Tutarı</T>
        <T x={195.54} y={64.52} b>Dvz</T>
        <HLine y={67.37} x1={7.66} x2={204} />

        {rows}
        {rowIndex > 0 && rowIndex < ROWS_PER_PAGE && <HLine y={endLineY} />}

        {/* Alt bölüm: teklif veren, onay-kaşe, toplamlar */}
        <HLine y={213.71} />
        <T x={61.64} y={218.02} b>FİRMA</T>
        <T x={58.46} y={221.45} b>ONAY-KAŞE</T>
        <div className="rq-box" style={{ left: '48.55mm', top: '224.49mm', width: '37mm', height: '21.38mm' }} />
        <T x={8.47} y={223.31} b>Teklif Veren</T>
        <T x={7.96} y={227.25} b>{giver}</T>

        <T x={121.33} y={218.02} b>USD TOPLAM</T>
        <T x={146.99} y={218.02} b>EUR TOPLAM</T>
        <T x={174.17} y={218.02} b>TL TOPLAM</T>
        {sumRows.map(([label, key, y]) => (
          <React.Fragment key={label + key}>
            <T x={91.52} y={y} b>{label}</T>
            <T x={127} y={y} b red>{num(totals.USD[key])}</T>
            <T x={152.16} y={y} b red>{num(totals.EUR[key])}</T>
            <T x={177.8} y={y - 0.08}>{num(totals.TL[key])}</T>
          </React.Fragment>
        ))}
        <HLine y={252.36} x1={7.96} x2={202.95} />

        {/* Koşullar ve markalar */}
        <T x={10.33} y={259.29} b>BU TEKLİF 1 İŞ GÜNÜ GEÇERLİDİR.</T>
        <T x={10.33} y={263.95}>DÖVİZLİ İŞLEMLERDE FATURA TARİHİNDEKİ T.C.M.B SATIŞ DÖVİZ KURU GEÇERLİDİR.</T>
        <T x={10.33} y={268.82} b>ÖDEMESİ SİPARİŞLE BİRLİKTE KAPATILMAYAN ÜRÜNLER İÇİN SEVK TARİHİNDEKİ FİYATLAR GEÇERLİDİR....</T>
        <img src="/teklif-markalar.jpg" alt="FAF, Norm Teknopomp, TDS, Armas, Moneks, Smart, Klepsan, Trakya Döküm" className="rq-img"
          style={{ left: '18.12mm', top: '273.98mm', width: '173.57mm', height: '12.45mm' }} />
      </div>
    );
  };

  return (
    <div className="fixed inset-0 bg-slate-900/70 z-[56] flex flex-col">
      <style>{PAGE_CSS}</style>

      <div className="no-print px-4 py-3 bg-gradient-to-br from-[#173F73] to-[#204D84] text-white flex items-center justify-between gap-2 shrink-0">
        <span className="font-black text-base sm:text-lg tracking-tight truncate">Fiyat Teklifi · {quote.quoteNumber}</span>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={sendPdf}
            disabled={pdfState !== 'ready'}
            title={pdfState === 'error' ? 'PDF hazırlanamadı' : 'PDF olarak gönder (WhatsApp, e-posta…)'}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-accent-500 hover:bg-accent-600 text-white font-bold text-xs sm:text-sm shadow-sm disabled:opacity-60"
          >
            {pdfState === 'busy' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Share2 className="w-4 h-4" />}
            <span>{pdfState === 'busy' ? 'PDF hazırlanıyor' : pdfState === 'error' ? 'PDF hatası' : 'Gönder'}</span>
          </button>
          <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-3 sm:p-6 bg-slate-600">
        <div className="flex flex-col items-center gap-4">
          {pages.map((_, pi) => (
            <div key={pi} className="shadow-lg" style={{ zoom }}>{renderPage(pi)}</div>
          ))}
        </div>
      </div>
      {shareMsg && <div className="no-print px-3 py-2 bg-emerald-50 text-emerald-800 text-xs font-semibold">{shareMsg}</div>}
      {/* PDF dosyası için ekran dışında, gerçek boyutta kopya */}
      {createPortal(<div ref={capRef} aria-hidden style={{ position: 'fixed', left: '-10000px', top: 0, pointerEvents: 'none' }}>
        <style>{PAGE_CSS}</style>
        {pages.map((_, pi) => <React.Fragment key={pi}>{renderPage(pi)}</React.Fragment>)}
      </div>, document.body)}
      {createPortal(<div id="rq-print">{pages.map((_, pi) => <React.Fragment key={pi}>{renderPage(pi)}</React.Fragment>)}</div>, document.body)}
    </div>
  );
};
