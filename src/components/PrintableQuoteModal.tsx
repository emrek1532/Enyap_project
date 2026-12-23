import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Share2, X } from 'lucide-react';
import { Customer, Quote } from '../types';
import { foldName } from '../lib/customerInsights';
import { revBase, revOf } from '../lib/quoteRules';
import { OWN_CREATOR, embedQuoteData } from '../lib/pdfParse';
import { dayOf } from '../lib/dates';

interface PrintableQuoteModalProps {
  quote: Quote | null;
  /** Teklifin müşterisi: teklifte telefon yoksa karttaki telefon yazılır */
  customer?: Customer;
  onClose: () => void;
  /** PDF paylaşıldı / indirildi (müşteriye gönderildi) */
  onSent?: () => void;
}

type Cur = 'USD' | 'EUR' | 'TL';

interface Line {
  no: number;
  name: string;
  qty: number;
  unit: string;
  price: number;
  disc: number;
  netUnit: number;
  gross: number;
  discAmount: number;
  net: number;
  cur: Cur;
  rows: number; // ürün adı kaç satıra yayılıyor
}

interface Totals { gross: number; discount: number; net: number; vat: number; grand: number }

/*
 * Ölçüler (mm) Enyap'ın resmi "FİYAT TEKLİFİ" PDF'inden alınmıştır:
 * kalem satırları 71,2 mm'den başlar, 5,04 mm aralıkla 28 satır sığar, alt bölüm 213,9 mm'dedir.
 */
const ROW_TOP = 71.2;
const ROW_PITCH = 5.04;
const ROWS_PER_PAGE = 28;
/** Ürün tanımı sütununun genişliği (mm) */
const NAME_WIDTH_MM = 86;
/** Ölçüm yapılamazsa (eski tarayıcı) bir satıra sığan yaklaşık karakter sayısı */
const NAME_CHARS_PER_ROW = 52;

/**
 * Ürün adının 86 mm'lik sütunda kaç satır tutacağını gerçek yazı genişliğiyle hesaplar
 * (karakter sayısıyla tahmin, sığan uzun adlarda boş satır bırakıyordu).
 */
let measureCtx: CanvasRenderingContext2D | null | undefined;
function nameRows(name: string): number {
  if (measureCtx === undefined) {
    measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
    if (measureCtx) measureCtx.font = "8pt Arimo, Arial, 'Liberation Sans', Helvetica, sans-serif";
  }
  if (!measureCtx) return Math.max(1, Math.ceil(name.length / NAME_CHARS_PER_ROW));
  // Yazı tipi farklarına karşı küçük pay bırak
  const maxPx = (NAME_WIDTH_MM / 25.4) * 96 * 0.98;
  let rows = 1;
  let line = '';
  for (const word of name.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measureCtx.measureText(next).width > maxPx) { rows++; line = word; }
    else line = next;
  }
  return rows;
}
const VAT_RATE = 0.2;

/** Kuruşa yuvarlama (0,795 → 0,80; kayan nokta hatası olmadan) */
const round2 = (v: number) => Math.round(parseFloat((v * 100).toPrecision(12))) / 100;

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

const curOf = (c?: Quote['currency']): Cur => (c === 'USD' ? 'USD' : c === 'EUR' ? 'EUR' : 'TL');

const emptyTotals = (): Totals => ({ gross: 0, discount: 0, net: 0, vat: 0, grand: 0 });

/** Kalemlerden döviz cinsine göre ara toplam / iskonto / KDV / genel toplam */
const sumLines = (lines: Line[]): Record<Cur, Totals> => {
  const t: Record<Cur, Totals> = { USD: emptyTotals(), EUR: emptyTotals(), TL: emptyTotals() };
  // Resmi teklifteki gibi: iskonto ve net tutar her kalemde ayrı kuruşa yuvarlanıp toplanır
  lines.forEach(l => {
    t[l.cur].gross += l.gross;
    t[l.cur].discount += l.discAmount;
    t[l.cur].net += l.net;
  });
  (Object.keys(t) as Cur[]).forEach(c => {
    t[c].gross = round2(t[c].gross);
    t[c].discount = round2(t[c].discount);
    t[c].net = round2(t[c].net);
    t[c].vat = round2(t[c].net * VAT_RATE);
    t[c].grand = round2(t[c].net + t[c].vat);
  });
  return t;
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
/** PDF adında firmanın ilk iki kelimesi: "Esen Yapı Malz. San.ve Tic.Ltd.Şti." → "Esen Yapı", "Özçelik Mühendislik …" → "Özçelik Mühendislik".
 *  İkinci kelime şirket türü eki ise (San., Ltd.Şti., A.Ş.…) yalnız ilk kelime kalır. */
const FILE_FIRM_STOP = new Set(['ve', 'san', 'sanayi', 'tic', 'ticaret', 'ltd', 'limited', 'sti', 'sirketi', 'as']);
const fileFirm = (name: string) => {
  const words = name.split(/\s+-\s*|-(?=\s*\p{Lu})/u)[0].trim().split(/\s+/);
  const out: string[] = [];
  for (const w of words) {
    const f = foldName(w).replace(/[.,]/g, '');
    if (out.length && (FILE_FIRM_STOP.has(f) || /\./.test(w.slice(0, -1)))) break;
    out.push(w.replace(/[.,]+$/, ''));
    if (out.length === 2) break;
  }
  return out.join(' ') || name;
};

const fileNameFor = (q: Quote) => {
  const firm = fileFirm(q.customerName).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const no = (q.quoteNumber || '').replace(/[^\p{L}\p{N}]/gu, '').replace(/(\d)R(\d+)$/i, '$1-R$2'); // revize eki tireli: 70368-R1
  const d = new Date(q.createdAt);
  const date = `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
  return [firm, no, date].filter(Boolean).join(' ');
};

/** Şablondaki gibi mm cinsinden mutlak konumlanmış metin */
const T: React.FC<{
  x?: number; r?: number; y: number; w?: number;
  b?: boolean; i?: boolean; red?: boolean; size?: number; u?: boolean; lh?: number;
  children?: React.ReactNode;
}> = ({ x, r, y, w, b, i, red, size, u, lh, children }) => (
  <div
    className="rq-t"
    style={{
      left: x !== undefined ? `${x}mm` : undefined,
      right: r !== undefined ? `${210 - r}mm` : undefined,
      top: `${y}mm`,
      width: w !== undefined ? `${w}mm` : undefined,
      whiteSpace: w !== undefined ? 'pre-wrap' : 'pre',
      fontWeight: b ? 700 : 400,
      fontStyle: i ? 'italic' : 'normal',
      color: red ? '#e00000' : undefined,
      fontSize: size ? `${size}pt` : undefined,
      textDecoration: u ? 'underline' : undefined,
      textUnderlineOffset: u ? '0.6mm' : undefined,
      lineHeight: lh ? `${lh}mm` : undefined,
    }}
  >
    {children}
  </div>
);

/** Yatay çizgi (şablondaki kalın tablo çizgileri) */
const HLine: React.FC<{ y: number; x1?: number; x2?: number }> = ({ y, x1 = 8.2, x2 = 203.2 }) => (
  <div className="rq-hl" style={{ top: `${y}mm`, left: `${x1}mm`, width: `${x2 - x1}mm` }} />
);

const PAGE_CSS = `
.rq-page{position:relative;width:210mm;height:297mm;overflow:hidden;background:#fff;color:#000;
  font-family:Arimo,Arial,'Liberation Sans',Helvetica,sans-serif;font-size:8pt;line-height:1;
  -webkit-print-color-adjust:exact;print-color-adjust:exact}
.rq-t{position:absolute}
.rq-hl{position:absolute;height:0.35mm;background:#000}
.rq-img{position:absolute;display:block;max-width:none}
.rq-box{position:absolute;border:0.3mm solid #000;border-radius:3mm}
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

  const lines = useMemo<Line[]>(() => {
    if (!quote) return [];
    return (quote.items || []).map((it, i) => {
      const price = Number(it.unitPrice) || 0;
      const disc = Number(it.discount) || 0;
      const qty = Number(it.quantity) || 0;
      const netUnit = price * (1 - disc / 100);
      const gross = round2(qty * price);
      const discAmount = round2(qty * price * disc / 100);
      const name = (it.productName + (it.notes ? ` ${it.notes}` : '')).trim();
      return {
        no: i + 1,
        name,
        qty,
        unit: (it.unit || 'Adet').toLocaleUpperCase('tr-TR'),
        price,
        disc,
        netUnit,
        gross,
        discAmount,
        net: round2(qty * price - qty * price * disc / 100),
        cur: curOf(it.currency || quote.currency),
        rows: nameRows(name),
      };
    });
  }, [quote]);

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
    if (used + l.rows > ROWS_PER_PAGE) { pages.push([]); used = 0; }
    pages[pages.length - 1].push(l);
    used += l.rows;
  });
  if (pages.length === 0) pages.push([]);

  const useImported = lines.length === 0 && !!quote.imported;
  const giver = (quote.preparedBy || 'Emre Karakaya').toLocaleUpperCase('tr-TR');
  const quoteDate = trDate(new Date(quote.createdAt));
  const stamp = `${trDate(printedAt)} ${printedAt.toLocaleTimeString('tr-TR')}`;
  const [area, phoneNo] = splitPhone((quote.customerPhone || '').trim() || customer?.phone || '');
  const paymentTerm = quote.paymentTerm ? quote.paymentTerm.toLocaleUpperCase('tr-TR') : '';

  const renderPage = (pi: number) => {
    const pageLines = pages[pi];
    // Şablondaki gibi her sayfanın altında o sayfaya kadarki toplamlar
    const totals = useImported ? importedTotals(quote) : sumLines(pages.slice(0, pi + 1).flat());

    let rowIndex = 0;
    const rows = pageLines.map(l => {
      const y = ROW_TOP + rowIndex * ROW_PITCH;
      rowIndex += l.rows;
      return (
        <React.Fragment key={l.no}>
          <T r={14.7} y={y}>{l.no})</T>
          <T x={16.9} y={y - (ROW_PITCH - 2.82) / 2} w={NAME_WIDTH_MM} lh={ROW_PITCH}>{l.name}</T>
          <T r={111.7} y={y}>{num(l.qty)}</T>
          <T x={115} y={y}>{l.unit}</T>
          <T r={138.1} y={y}>{num(l.price)}</T>
          <T r={146.1} y={y}>{Math.round(l.disc)}</T>
          <T x={148.5} y={y}>0,00</T>
          <T r={168.9} y={y}>{num(l.netUnit)}</T>
          <T x={169.6} y={y}>{l.cur}</T>
          <T r={194.2} y={y}>{num(l.net)}</T>
          <T x={195.5} y={y}>{l.cur}</T>
        </React.Fragment>
      );
    });
    if (useImported) {
      rowIndex = 1;
      rows.push(
        <React.Fragment key="imp">
          <T r={14.7} y={ROW_TOP}>1)</T>
          <T x={16.9} y={ROW_TOP} w={86}>{quote.notes || 'Teklif toplamı (kalem detayı sistemde yok)'}</T>
        </React.Fragment>
      );
    }
    // Sayfa dolmadıysa son kalemin altına çizgi (şablonun 2. sayfasındaki gibi)
    const endLineY = ROW_TOP + (rowIndex - 1) * ROW_PITCH + 6.4;

    const sumRows: [string, keyof Totals, number][] = [
      ['Ara Toplam', 'gross', 221.1],
      ['Toplam İskonto', 'discount', 226.9],
      ['Ara Toplam', 'net', 232.7],
      ['KDV', 'vat', 239.1],
      ['G.TOPLAM', 'grand', 244.4],
    ];

    return (
      <div className="rq-page">
        {/* Başlık */}
        <img src="/teklif-logo.jpg" alt="Enyap Isı Sistemleri Pazarlama Ltd. Şti." className="rq-img"
          style={{ left: '10.3mm', top: '10mm', width: '52.1mm', height: '21.7mm' }} />
        <T x={182.2} y={8.3}>Sayfa</T>
        <T r={195} y={8.3}>{pi + 1}</T>
        <T r={194} y={13.5}>{stamp}</T>
        <T x={101.3} y={16.4} b size={10} u>FİYAT TEKLİFİ</T>

        {/* Firma ve teklif bilgileri */}
        <T x={9} y={35.1} b>Firma</T><T x={26.6} y={35.1} b>:</T>
        {/* Uzun ünvan Mikro'daki gibi tek satırda kalır, Teklif No'dan önce kesilir */}
        <div className="rq-t" style={{ left: '36.2mm', top: '35.1mm', width: '86.4mm', overflow: 'hidden', whiteSpace: 'pre', fontWeight: 700 }}>{quote.customerName.toLocaleUpperCase('tr-TR')}</div>
        <T x={9} y={43.8} b>Tel</T><T x={26.6} y={43.8} b>:</T><T x={36.2} y={43.5} b>{area}</T><T x={48} y={43.5} b>{phoneNo}</T>
        <T x={9} y={50.4} b>Faks</T><T x={26.6} y={50.4} b>:</T><T x={36.2} y={50.4} b>{area}</T>
        <T x={136.5} y={35.1} b>Teklif No</T><T x={166.3} y={35.1} b>:</T><T x={175.2} y={35.1} b>{revBase(quote.quoteNumber)}</T>
        <T x={136.5} y={43.5} b>Teklif Tarihi</T><T x={166.3} y={43.5} b>:</T><T x={175.2} y={43.5} b>{quoteDate}</T>
        <T x={136.5} y={50.4} b>Vade Tarihi</T><T x={174.4} y={50.4} b>{paymentTerm}</T>

        {/* Tablo başlığı */}
        <HLine y={61.1} />
        <T x={7.7} y={62.3} b i>S. No</T>
        <T x={16.9} y={62.3} b i>Ürün Tanımı</T>
        <T x={105.3} y={62} b i>Miktar</T>
        <T x={116.2} y={62} b i>Br.</T>
        <T x={127.8} y={62.3} b i>B.Fiyatı</T>
        <T x={146} y={62.3} b i>İsk.%</T>
        <T x={159.2} y={62.3} b i>Net Bir. Fy.</T>
        <T x={176.2} y={62} b>Net Tutarı</T>
        <T x={195.5} y={62.3} b>Dvz</T>
        <HLine y={67.4} x1={7.7} x2={204} />

        {rows}
        {rowIndex > 0 && rowIndex < ROWS_PER_PAGE && <HLine y={endLineY} />}

        {/* Alt bölüm: teklif veren, onay-kaşe, toplamlar */}
        <HLine y={213.8} />
        <T x={61.6} y={215.8} b>FİRMA</T>
        <T x={58.5} y={219.2} b>ONAY-KAŞE</T>
        <div className="rq-box" style={{ left: '48.7mm', top: '224.6mm', width: '36.7mm', height: '21.1mm' }} />
        <T x={8.5} y={221.1} b>Teklif Veren</T>
        <T x={8} y={225} b>{giver}</T>

        <T x={121.3} y={215.8} b>USD TOPLAM</T>
        <T x={147} y={215.8} b>EUR TOPLAM</T>
        <T x={174.2} y={215.8} b>TL TOPLAM</T>
        {sumRows.map(([label, key, y]) => (
          <React.Fragment key={label + key}>
            <T x={91.5} y={y} b>{label}</T>
            <T x={127} y={y} b red>{num(totals.USD[key])}</T>
            <T x={152.2} y={y} b red>{num(totals.EUR[key])}</T>
            <T x={177.8} y={y}>{num(totals.TL[key])}</T>
          </React.Fragment>
        ))}
        <HLine y={252.4} x1={8} x2={202.9} />

        {/* Koşullar ve markalar */}
        <T x={10.3} y={257.1} b>BU TEKLİF 1 İŞ GÜNÜ GEÇERLİDİR.</T>
        <T x={10.3} y={261.7}>DÖVİZLİ İŞLEMLERDE FATURA TARİHİNDEKİ T.C.M.B SATIŞ DÖVİZ KURU GEÇERLİDİR.</T>
        <T x={10.3} y={266.6} b>ÖDEMESİ SİPARİŞLE BİRLİKTE KAPATILMAYAN ÜRÜNLER İÇİN SEVK TARİHİNDEKİ FİYATLAR GEÇERLİDİR....</T>
        <img src="/teklif-markalar.jpg" alt="FAF, Norm Teknopomp, TDS, Armas, Moneks, Smart, Klepsan, Trakya Döküm" className="rq-img"
          style={{ left: '18.1mm', top: '274mm', width: '173.6mm', height: '12.4mm' }} />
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
