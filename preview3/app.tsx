// Tüm uygulama kabuğu deneme sayfası (yalnız geliştirme): npx vite → /preview3/app.html?p=home|quotes|customers|materials|collections|expenses|notes|reports |admin (&tool=ask, &modal=new|edit|account|adduser)
import { quotes, customers, collections, expenses, notes, activities } from './fixture';
// Konuşma denemesi: &p=messages, &p=requests&req=r9 (&chat=1 konuşma sekmesiyle)
const { createRoot } = await import('react-dom/client');
await import('../src/index.css');
const React = await import('react');
const h = React.createElement;
const { SimpleHome } = await import('../src/components/SimpleHome');
const { QuoteManager } = await import('../src/components/QuoteManager');
const { CustomersPanel } = await import('../src/components/CustomersPanel');
const { MaterialsPanel } = await import('../src/components/MaterialsPanel');
const { LedgerPanel } = await import('../src/components/LedgerPanel');
const { QuickNotesPanel } = await import('../src/components/QuickNotesPanel');
const { ReportsPanel } = await import('../src/components/ReportsPanel');
const { AdminPanel } = await import('../src/components/AdminPanel');
const { PageHeader, SECTION_SUB, SECTION_META, HERO_IMG } = await import('../src/components/Sections');
const { Sidebar } = await import('../src/components/Sidebar');
const { Header, BandTools } = await import('../src/components/Header');
const { BottomNav, notifApp } = await import('../src/components/BottomNav');
const { NotificationsModal } = await import('../src/components/HomeLauncher');
const { QuickToolsModal, toolList } = await import('../src/components/QuickTools');
const { Plus } = await import('lucide-react');
const { navTransition, navDir, keepHomeScroll, manualScroll, popTo } = await import('../src/lib/navTransition');
const { KeepAlive } = await import('../src/components/KeepAlive');
if (/Android/i.test(navigator.userAgent)) document.documentElement.classList.add('is-android');
(await import('../src/lib/modalClose')).installCloseAnimations();
(await import('../src/lib/tabTransition')).installTabTransitions();
(await import('../src/lib/appearAnimations')).installAppearAnimations();
const { installModalBack, leaveModalEntry } = await import('../src/lib/modalBack');
installModalBack();
const { AccessContext } = await import('../src/lib/access');
const admin = { id: 'x', email: 'e@x.com', fullName: 'Emre KARAKAYA', isAdmin: true, status: 'active', perms: {}, lastSeen: null, createdAt: '' } as any;
const { NewQuoteModal } = await import('../src/components/NewQuoteModal');
const { CustomerAccount } = await import('../src/components/CustomerAccount');
const { pageStats } = await import('../src/lib/pageStats');
const { useRates } = await import('../src/lib/rates');
const noop = () => {};
// Rapor: firmaya dokununca müşteri kartı raporun dönemiyle üstte açılır
const ReportsCard = () => {
  const [card, setCard] = React.useState<any>(null);
  return h(React.Fragment, null,
    h(ReportsPanel, { quotes, collections, expenses, customers, onOpenCustomer: (name: string, range?: any) => setCard({ name, range }) }),
    card && h(CustomersPanel, { focusName: card.name, cardRange: card.range, onCardClose: () => setCard(null), customers, quotes, collections, showCollections: true, onSaveCustomer: noop, onDeleteCustomer: noop, currentRole: 'isparta' } as any));
};
// Talepler denemesi (&p=requests, &req=form|1|2): örnek talepler
const { RequestsPanel } = await import('../src/components/RequestsPanel');
// Satın Alma denemesi (&p=purchases, &po=form|p1)
const { PurchasesPanel, PoSuppliersPanel, LateReasonGate } = await import('../src/components/PurchasesPanel');
const dIso = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const pos: any[] = [
  { id: 'p1', quoteId: 'qdemo', orderedBy: 's', supplierName: 'Hacı Ayvaz Endüstriyel Mamuller San.ve Tic.A.Ş.', customerName: 'Afyon Mekanik Mühendislik İnşaat Taahhüt Sanayi ve Ticaret Limited Şirketi', orderNo: 'SP-2231', items: [{ id: 'a', code: 'BAY.0010024', name: 'BAYMAK DUOTEC COMBI 24 KW YOĞUŞMALI KOMBİ ERP UYUMLU DOĞALGAZLI', qty: 6, unit: 'Adet', received: 2 }, { id: 'b', code: 'BAY.0020060', name: 'BAYMAK YOĞUŞMALI KOMBİ YATAY BACA SETİ 60/100 MM 1 METRE', qty: 6, unit: 'Adet', received: 0 }], amount: 148500, currency: 'TRY', orderDate: dIso(-12), dueDate: dIso(-3), dueHistory: [{ from: dIso(-6), to: dIso(-3), reason: 'Fabrikada stok yok', at: new Date().toISOString(), by: 'Sıla' }], status: 'kismi', assignedTo: 'x', createdBy: 'x', createdAt: dIso(-12), updatedAt: dIso(-1), shipDirect: false, costs: [{ id: 'c1', label: 'Ürün bedeli', amount: 148500, currency: 'TRY' }, { id: 'c2', label: 'Nakliye', amount: 4250, currency: 'TRY' }] },
  { id: 'p2', supplierName: 'Vaillant', customerName: 'Gemfa Kazan ve Sera Malz.Tar.Dor.Karo.İnş.Nak.San.Tic.Ltd.Şti.', orderNo: '45821', items: [{ id: 'a', name: 'Genleşme tankı 500 lt', qty: 2, unit: 'Adet', received: 0 }], amount: 2100, currency: 'EUR', orderDate: dIso(-5), dueDate: dIso(0), dueHistory: [], status: 'acik', assignedTo: 's', createdBy: 'x', createdAt: dIso(-5), updatedAt: dIso(-5), shipDirect: true, costs: [{ id: 'c1', label: 'Ürün bedeli', amount: 2100, currency: 'EUR' }] },
  { id: 'p3', quoteId: 'qdemo', supplierName: 'Teknopomp Tekn.Pompa.ve Hidrof.Sist.Tic.ve San.Ltd Şti', customerName: 'Isparta Tesisat', items: [{ id: 'a', name: 'Sirkülasyon pompası', qty: 4, unit: 'Adet', received: 0 }], orderDate: dIso(-2), dueDate: dIso(4), dueHistory: [], status: 'acik', assignedTo: 'x', createdBy: 'x', createdAt: dIso(-2), updatedAt: dIso(-2), currency: 'TRY', shipDirect: false, costs: [] },
  { id: 'p4', supplierName: 'Pimtaş', customerName: '', items: [], orderDate: dIso(-1), dueDate: dIso(18), dueHistory: [], status: 'acik', createdBy: 'x', createdAt: dIso(-1), updatedAt: dIso(-1), currency: 'TRY', shipDirect: false, costs: [] },
  { id: 'p5', supplierName: 'Hacı Ayvaz Endüstriyel Mamuller San.ve Tic.A.Ş.', customerName: 'Burdur Yapı', items: [], orderDate: dIso(-1), dueDate: null, dueHistory: [], status: 'acik', createdBy: 'x', createdAt: dIso(-1), updatedAt: dIso(-1), currency: 'TRY', shipDirect: false, costs: [] },
  { id: 'p6', supplierName: 'Teknopomp Tekn.Pompa.ve Hidrof.Sist.Tic.ve San.Ltd Şti', customerName: 'Afyon Mekanik Mühendislik İnşaat Taahhüt Sanayi ve Ticaret Limited Şirketi', items: [], orderDate: dIso(-20), dueDate: dIso(-10), dueHistory: [], status: 'geldi', deliveredAt: dIso(-11), createdBy: 'x', createdAt: dIso(-20), updatedAt: dIso(-11), currency: 'TRY', shipDirect: false, costs: [] },
  { id: 'p7', supplierName: 'Hacı Ayvaz Endüstriyel Mamuller San.ve Tic.A.Ş.', customerName: 'Gemfa Kazan ve Sera Malz.Tar.Dor.Karo.İnş.Nak.San.Tic.Ltd.Şti.', items: [], orderDate: dIso(-30), dueDate: dIso(-20), dueHistory: [], status: 'geldi', deliveredAt: dIso(-16), createdBy: 'x', createdAt: dIso(-30), updatedAt: dIso(-16), currency: 'TRY', shipDirect: false, costs: [] },
];
// Akış alanları (onay / yolda / teslim / fatura / notlar / belgeler)
const PO_EXTRA: Record<string, any> = {
  p1: { confirmedAt: dIso(-11), shippedAt: dIso(-5), receipt: { by: 'x', at: dIso(-1) + 'T10:00:00', waybillNo: 'A-118842', issue: 'eksik', issueNote: '4 kombi sonraki araçta' },
    followLog: [{ at: dIso(-3) + 'T09:40:00', by: 'Sıla', text: 'Aradım, fabrikada yükleniyor dediler' }, { at: dIso(0) + 'T08:55:00', by: 'Emre', text: 'Kalan 4 kombi perşembe çıkacak' }],
    files: [{ path: 'x/1', name: 'proforma-SP2231.pdf', type: 'application/pdf', size: 1, kind: 'proforma', at: dIso(-12) }, { path: 'x/2', name: 'irsaliye-A118842.jpg', type: 'image/jpeg', size: 1, kind: 'irsaliye', at: dIso(-1) }] },
  p2: { confirmedAt: dIso(-4) }, p4: { confirmedAt: dIso(-1) },
  p6: { confirmedAt: dIso(-19), invoiceNo: 'WLO2026-0412', invoiceDate: dIso(-9), mikroDone: true },
};
pos.forEach(p => Object.assign(p, { followLog: [], files: [], mikroDone: false, confirmedAt: null, shippedAt: null, receipt: null }, PO_EXTRA[p.id] || {}));
const ME = 'x', SILA = 's';
const mt = (code: string, name: string, price: number, currency = 'TRY') => ({ code, name, price, currency, unit: 'Adet', vatRate: 20 });
const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
const reqQuotes: any[] = [{ id: 'qheld', quoteNumber: '69801', rev: 1, customerName: 'Gemfa Kazan', status: 'gonderildi', createdAt: ago(0.5), updatedAt: ago(0.3), currency: 'TRY', totalAmount: 96400, items: [] }, { id: 'qdemo', quoteNumber: '70334', customerName: 'Isparta Tesisat', status: 'gonderildi', createdAt: ago(2), updatedAt: ago(0.5), currency: 'TRY', totalAmount: 45935.1, amountTry: 45935.1, amountUsd: 216.59, amountEur: 76.32, items: [] }];
const reqs: any[] = [
  { id: 'r10', customerName: 'Gemfa Kazan', rawText: '2 kombi', files: [], status: 'hazirlaniyor', checkState: 'bekliyor', quoteId: 'qheld', assignedTo: SILA, createdBy: ME, createdAt: ago(1.5), updatedAt: ago(0.3), lines: null },
  { id: 'r11', customerName: 'Burdur Yapı', rawText: '1 boyler', files: [], status: 'hazirlaniyor', checkState: 'revize', checkNote: 'Fiyat yanlış, Eksik ürün: genleşme tankı eksik', checkedBy: ME, checkedAt: ago(0.2), quoteId: 'qheld', assignedTo: SILA, createdBy: ME, createdAt: ago(2), updatedAt: ago(0.2), lines: null },
  { id: 'r9', customerName: 'Konaklı Es Yapı Malz.Mob.İnş.Tur.San.Tic.Ltd.Şti.', rawText: '4 sirkülasyon pompası', files: [], status: 'yuklendi', quoteId: 'qdemo', assignedTo: SILA, createdBy: ME, createdAt: ago(4), updatedAt: ago(2), lines: null },
  { id: 'r1', customerName: 'Afyon Mekanik Mühendislik İnşaat Taahhüt Sanayi ve Ticaret Limited Şirketi', note: 'Acil, proje fiyatı', rawText: '10 adet 2" küresel vana\n2 ad 500 lt genleşme tankı\n15 mt 1" PPRC boru', files: [], status: 'yeni', assignedTo: SILA, createdBy: ME, createdAt: ago(0.4), updatedAt: ago(0.4),
    lines: [
      { text: '10 adet 2" küresel vana', item: '2" küresel vana', qty: 10, unit: 'Adet', unsure: false, m: { cands: [mt('KV-200', 'KÜRESEL VANA 2" PN25', 1240)], pick: 'KV-200', via: 'unique' }, pick: 'KV-200', skip: false },
      { text: '2 ad 500 lt genleşme tankı', item: '500 lt genleşme tankı', qty: 2, unit: 'Adet', unsure: false, m: { cands: [mt('VTSKGD500', '500 LT DİK KAPALI GENL. DEPOSU', 9850), mt('APAGD500', 'APA 500 LT GENL. DEPOSU', 10400)], pick: null, via: 'choose' }, pick: null, skip: false },
      { text: '15 mt 1" PPRC boru', item: '1" PPRC boru', qty: 15, unit: 'Metre', unsure: false, m: { cands: [], pick: null, via: 'none' }, pick: null, skip: false },
    ] },
  { id: 'r2', customerName: 'Gemfa Kazan ve Sera Malz.Tar.Dor.Karo.İnş.Nak.San.Tic.Ltd.Şti.', note: 'Fotoğraf: el yazısı liste', files: [{ path: 'r2/a.jpg', name: 'talep.jpg', type: 'image/jpeg', size: 220000 }], status: 'hazirlaniyor', assignedTo: SILA, createdBy: ME, createdAt: ago(3), updatedAt: ago(1), lines: null },
  { id: 'r3', customerName: 'Burdur Termo', rawText: '3 adet sirkülasyon pompası', files: [{ path: 'r3/b.xlsx', name: 'malzeme-listesi.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 18000 }], status: 'yeni', assignedTo: ME, createdBy: SILA, createdAt: ago(26), updatedAt: ago(26), lines: null },
  { id: 'r4', customerName: 'Ege Mekanik', rawText: '1 adet boyler 300 lt', files: [], status: 'yuklendi', assignedTo: SILA, createdBy: ME, createdAt: ago(50), updatedAt: ago(30), quoteId: 'q1', lines: [] },
];
const people = [{ id: ME, fullName: 'Emre KARAKAYA' }, { id: SILA, fullName: 'Sıla Nur Alçı' }];
// Takip / geçerlilik / revizyon denemesi: bekleyen tekliflerin bir kısmına örnek tarihler ve kalemler
const { localDay } = await import('../src/lib/dates');
const dd = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return localDay(d); };
const pend = quotes.filter((x: any) => x.status === 'gonderildi');
[[-1, 2], [0, 10], [0, -2], [2, 20], [5, 1], [9, 30]].forEach(([fu, vu], i) => {
  const x: any = pend[i]; if (!x) return;
  x.followUpAt = dd(fu); x.validUntil = dd(vu); x.customerPhone = '0532 000 00 0' + i;
});
[[undefined, 0], [undefined, -5], [undefined, 3]].forEach(([, vu], i) => { const x: any = pend[6 + i]; if (x) x.validUntil = dd(vu as number); });
const demo: any = pend[0];
if (demo) {
  const it = (id: string, productName: string, quantity: number, unitPrice: number) => ({ id, productName, quantity, unit: 'Adet', unitPrice, discount: 0, vatRate: 20, totalPrice: quantity * unitPrice });
  demo.items = [it('a', 'Yoğuşmalı kazan 150 kW', 2, 342000), it('b', 'Sirkülasyon pompası', 4, 53000), it('c', 'Kollektör ve vana grubu', 1, 139400), { ...it('d', 'AVASOFT-V301 OTO. SİNGLE YUMUŞATMA CİHAZI SİSTEMİ', 1, 2940), currency: 'USD' }, { ...it('e', 'HF22 WF TMG 10-41 PLAKALI EŞANJÖR DN100 SESİNOKS', 1, 1620), currency: 'EUR' }];
  // Cari kart "En çok satılan" denemesi: aynı firmanın onaylı tekliflerine örnek kalemler
  const P: [string, string, number, number][] = [['ECA-PK24', 'Proteus Premix 24 kW kombi', 1, 38500], ['GRF-UPS25', 'Sirkülasyon pompası 25-60', 2, 9800], ['VN-KV1', 'Küresel vana 1"', 12, 640], ['PPR-32', 'PPR boru 32 mm', 40, 95], ['PNL-600', 'Panel radyatör 600x1200', 6, 4150], ['GEN-50', 'Genleşme tankı 50 lt', 1, 3900]];
  quotes.filter((x: any) => x.customerName === demo.customerName && x.status === 'onaylandi').forEach((x: any, i: number) => {
    x.items = P.filter((_, j) => (i + j) % 3 !== 0).map(([code, n, qn, up], j) => ({ ...it('p' + j, n, qn * (1 + (i % 3)), up), code }));
  });
  demo.totalAmount = demo.items.reduce((t: number, x: any) => t + x.totalPrice, 0); demo.currency = 'TRY';
  (globalThis as any).__enyapDemoRevisions = { [demo.id]: [
    { rev: 1, items: [it('a', 'Yoğuşmalı kazan 150 kW', 2, 368000), it('b', 'Sirkülasyon pompası', 4, 51000)], totalAmount: 940000, currency: 'TRY', at: dd(-19) },
    { rev: 2, items: [it('a', 'Yoğuşmalı kazan 150 kW', 2, 356000), it('b', 'Sirkülasyon pompası', 4, 53000), { ...it('d', 'AVASOFT-V301 OTO. SİNGLE YUMUŞATMA CİHAZI SİSTEMİ', 1, 2800), currency: 'USD' }], totalAmount: 924000, currency: 'TRY', at: dd(-12) },
  ] };
}
const allow = { quote: true, collection: true, expense: true };
const tools = toolList(true);
const q = new URLSearchParams(location.search);
// Kayıp nedeni ve rota denemesi
const RS = ['Fiyat yüksek', 'Fiyat yüksek', 'Rakip daha ucuz · ABC Isı %8 altında', 'Müşteri düşünüyor', 'Fiyat yüksek', 'Proje ertelendi', 'Teslim süresi'];
pend.forEach((x: any, i: number) => { if (i % 2 === 0) x.lostReason = RS[i % RS.length]; });
if (q.get('route')) { const c0 = customers.find((c: any) => c.name === (demo?.customerName)) || customers[0]; const same = customers.filter((c: any) => c.city === c0.city && c.id !== c0.id).slice(0, 3); localStorage.setItem('enyap-route', JSON.stringify({ day: localDay(), ids: [c0.id, ...same.map((c: any) => c.id)] })); c0.phone = '0532 000 00 00'; }
// Revizyon numarası denemesi: demo teklif 2 kez düzenlenmiş (R2); başka bir teklifin eski usul ayrı kaydı (-R1)
if (demo) demo.rev = 2;
const base: any = pend[1];
if (base) quotes.unshift({ ...base, id: base.id + '-r1', quoteNumber: base.quoteNumber + '-R1', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), rev: 0 });
// Kontrol bekliyor denemesi: ekibin yüklediği 2 teklif (&open=review detayı açar)
const rv: any[] = [pend[3], pend[4]].filter(Boolean); rv.forEach((x: any) => { x.reviewPending = true; });
if (rv[0]) rv[0].customerName = 'AFYON MEKANİK';
const { supersededMap } = await import('../src/lib/quoteRules');
const sup = supersededMap(quotes);
const olderVersions = new Map<string, any[]>();
quotes.forEach((x: any) => { const l = sup.get(x.id); if (l) olderVersions.set(l.id, [...(olderVersions.get(l.id) || []), x]); });
const liveQ = quotes.filter((x: any) => !sup.has(x.id));
if (q.get('view')) localStorage.setItem('enyap-quote-view', JSON.stringify(q.get('view')));
const TITLE: any = { collections: 'Tahsilat', expenses: 'Harcama' };
// &personal=1: ilk 3 harcama şahsi (biri şirkete ödendi) — Şahsi etiketi/filtre/kalan borç denemesi
const demoExp = new URLSearchParams(location.search).get('personal') ? expenses.map((e, i) => (i < 3 ? { ...e, personal: true, personalPaidAt: i === 0 ? e.date : undefined } : e)) : expenses;
const secs = (['quotes', 'requests', 'materials', 'customers', 'purchases', 'posuppliers', 'collections', 'expenses', 'messages', 'notes', 'reports', 'admin'] as const).map(id => ({ id, ...SECTION_META[id], title: TITLE[id] || SECTION_META[id].title, badge: id === 'requests' ? 2 : id === 'quotes' ? 1 : 0 }));
// Taslak ana sayfa (&launch=1): Uygulamalar, kart seçimi, bildirim kutusu
const agoH = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
const demoNotifs: any[] = [
  { id: 'n1', kind: 'request', title: '🔎 Teklif kontrol bekliyor · Sıla', url: '/?open-request=r10', body: 'Gemfa Kazan talebinin teklifi kontrolünüzü bekliyor', at: agoH(0.2), read: true },
  { id: 'n2', kind: 'request', title: '✏️ Revize yüklendi · Sıla', url: '/?open-request=r10', body: 'Aynı talep: yalnız yenisi üstte', at: agoH(0.25), read: true },
  { id: 'n3', kind: 'request', title: '🔎 Teklif kontrol bekliyor · Sıla', url: '/?open-request=r9', body: 'Konaklı Es Yapı (bitmiş iş: Bilgi)', at: agoH(0.28), read: false },
  { id: 'n4', kind: 'task', title: 'Yeni görev · Emre', url: '/?open-note=dn1', body: 'Enorpa çek takibi', at: agoH(1), read: false },
  { id: '1', kind: 'request', url: '/?open-request=r1', title: 'Yeni müşteri talebi', body: '10 adet 2" küresel vana, 2 ad 500 lt genleşme tankı', from: 'Sıla Nur Alçı', at: agoH(0.3), read: false },
  { id: '2', kind: 'quote', title: 'Teklif onaylandı · işleme al: 69715 Gemfa Kazan', body: '1.842.600,00 TL · onaylayan Emre', from: 'Emre Karakaya', at: agoH(2), read: false },
  { id: '3', kind: 'po', title: 'Malzeme geldi: Hacı Ayvaz → Afyon Mekanik', body: '2/6 kombi teslim alındı', from: 'Satın Alma', at: agoH(4), read: true },
  { id: '4', kind: 'task', title: 'Ali sana görev yazdı: numune gönder', body: 'Kozanlar Jeotermal için vana numunesi', from: 'Ali Yılmaz', at: agoH(5.5), read: true },
  { id: '5', kind: 'money', title: 'Çek alarmı: 1 çek 3 iş günü içinde', body: 'Enorpa Enerji 300.000,00 TL', from: 'Muhasebe', at: agoH(26), read: true },
  { id: '6', kind: 'quote', title: 'Siparişe alındı: 69690 Özer Tesisat', from: 'Sıla Nur Alçı', at: agoH(28), read: true },
  // Gerçek başlıklar: işaret kutucuğa geçer
  ...['🔎 Teklif kontrol bekliyor · Sıla', '✏️ Revize istendi · Emre', '✅ Teklif onaylandı · Emre', '📥 Teklif yüklendi · Sıla', '🛠 Talep hazırlanıyor', '🚫 Talep iptal edildi · Emre', '🛒 Yeni sipariş · Sıla', '🚚 Sipariş yola çıktı', '📝 Not hatırlatma', '💬 Emre yazdı · As Mühendislik', '❓ Emre sordu · Afyon Mekanik', '⏰ Bekleyen işlerin var', '📊 Bugün ekip', '👀 3 saattir bakmadın', 'Kontrol bekleyen teklif', 'Teklif hatırlatma · 70024', '2 talep teklif bekliyor'].map((title, i) => ({ id: 'e' + i, kind: 'other', title, body: 'Afyon Mekanik · 70368', at: agoH(30 + i), read: i > 3 })),
];
// Taslak kartlar (&cards=1): örnek görevler, sipariş bekleyen onaylı teklifler, yakın vadeli çekler
const demoNotes: any[] = [
  { id: 'dn1', content: 'Enorpa çek takibi: karşılık onayı al', assignedTo: ME, updatedBy: 'Emre', remindAt: dIso(-1) + 'T09:00:00', done: false },
  { id: 'dn2', content: 'Kozanlar Jeotermal için vana numunesi gönder', assignedTo: ME, updatedBy: 'Ali Yılmaz', remindAt: dIso(0) + 'T14:30:00', done: false },
  { id: 'dn3', content: 'Gemfa fiyat dönüşünü ara', assignedTo: ME, updatedBy: 'Sıla', done: false },
];
if (q.get('cards')) {
  const old = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
  [['Ege Mekanik Taahhüt San.ve Tic.Ltd.Şti.', 95, 1840000], ['Uşak Termo Isı Sistemleri', 72, 960000], ['Konya Doğalgaz Tesisat', 130, 410000]].forEach(([n, d, t]: any, i) => {
    customers.push({ id: 'qc' + i, name: n, city: 'Uşak', status: 'aktif', createdAt: old(400), updatedAt: old(400) });
    liveQ.push({ id: 'qq' + i, quoteNumber: String(68000 + i), customerName: n, city: 'Uşak', status: 'onaylandi', totalAmount: t, currency: 'TRY', createdAt: old(d), updatedAt: old(d), items: [] });
  });
  quotes.filter((x: any) => x.status === 'onaylandi').slice(0, 3).forEach((x: any, i: number) => { x.approvedAt = new Date(Date.now() - (i * 2 + 1) * 86400000).toISOString(); x.processedAt = null; });
  collections.filter((c: any) => c.method === 'Çek').slice(0, 5).forEach((c: any, i: number) => { c.dueDate = dIso([0, 2, 5, 12, 25][i]); c.drawer = ['Enorpa Enerji', 'Murat Doğalgaz', 'Özer Tesisat', 'Emin Mekanik', 'Duyar Isıtma'][i]; });
}
const App = () => {
  const [nf, setNf] = React.useState<any[]>(demoNotifs);
  const [nfOpen, setNfOpen] = React.useState(!!q.get('notifs'));
  const openApp = (id: string) => (id === 'notifs' ? setNfOpen(true) : setP(id));
  const [qs, setQs] = React.useState<any[]>(liveQ);
  const patch = (id: string, p: any) => setQs(l => l.map(x => (x.id === id ? { ...x, ...p, updatedAt: new Date().toISOString() } : x)));
  const [p, setP0] = React.useState<any>(q.get('p') || 'home');
  const pRef = React.useRef(p); pRef.current = p;
  const setP = (t: any) => { if (t === pRef.current) return; const from = pRef.current; if (from === 'home') keepHomeScroll(); pRef.current = t;
    leaveModalEntry(() => { const cur = window.history.state?.tab; if (t === 'home') { if (cur && cur !== 'home') window.history.back(); } else if (cur && cur !== 'home') window.history.replaceState({ tab: t }, ''); else window.history.pushState({ tab: t }, ''); });
    navTransition(navDir(from, t), () => { setP0(t); window.scrollTo({ top: 0 }); }); };
  // Sayfa geçmişi (uygulamadaki gibi): telefonun geri tuşu önceki sayfaya döner
  React.useEffect(() => {
    manualScroll();
    window.history.replaceState({ tab: pRef.current }, '');
    const onPop = (e: PopStateEvent) => { const t = e.state?.tab || 'home'; if (t === pRef.current) return; if (pRef.current === 'home') keepHomeScroll(); pRef.current = t; popTo(t, () => setP0(t)); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [tool, setTool] = React.useState<any>(q.get('tool'));
  const [rd, setRd] = React.useState<any>(null);
  const [f, setF] = React.useState('all');
  const [qv, setQv] = React.useState<any>(null);
  const [lv, setLv] = React.useState<any>(null);
  const sync = { isOnline: true, isSyncing: false } as any;
  const rates = useRates(quotes);
  const user = { userName: 'Emre Karakaya', userEmail: 'e@x.com', roleLabel: 'Yönetici' };
  const action = p === 'quotes' ? 'Yeni Teklif Oluştur' : p === 'customers' ? 'Yeni Müşteri' : p === 'materials' ? 'Yeni Malzeme' : p === 'collections' ? 'Yeni Tahsilat' : p === 'expenses' ? 'Yeni Harcama' : p === 'admin' ? 'Kişi Ekle' : p === 'requests' ? 'Talep gir' : '';
  return h('div', { className: 'min-h-screen bg-gradient-to-br from-[#eef4fb] via-[#F1F6FC] to-[#eaf1fa] text-slate-900 flex flex-col pb-[calc(96px+env(safe-area-inset-bottom,0px))] md:pb-8 md:pl-60' },
    h(Sidebar, { sections: secs, active: p, onOpen: setP, onHome: () => setP('home'), onNotifs: () => setNfOpen(true), unread: nf.filter(n => !n.read).length, tools: h(BandTools, { syncStatus: sync, onSync: noop, userEmail: 'e@x.com' }), ...user }),
    h('div', { className: 'vt-header sticky top-0 z-30 md:hidden' }, h(Header, { syncStatus: sync, onTriggerSync: noop, onHome: () => setP('home'), ...user, onSearch: () => setTool('search') })),
    h('main', { className: 'vt-page max-w-7xl w-full mx-auto px-3 sm:px-6 pt-4 sm:pt-6 flex-1 min-w-0' },
      p !== 'home' && p !== 'materials' && h(PageHeader, { title: SECTION_META[p as 'quotes'].title, subtitle: SECTION_SUB[p as 'quotes'], icon: SECTION_META[p as 'quotes'].icon, onBack: () => setP('home'), action: action ? { label: action, icon: Plus, onClick: noop } : undefined, hero: HERO_IMG[p as 'quotes'], statsLine: true, statsRow: p === 'collections' || p === 'expenses' || p === 'quotes', stats: pageStats(p, { quotes, customers, collections, expenses, notes, activities } as any, rates, undefined, p === 'quotes' ? qv : null, lv) }),
      h('div', { className: p === 'home' ? undefined : 'hidden' }, h(KeepAlive, { active: p === 'home' }, h(SimpleHome, { purchases: pos, meId: ME, onOpenPurchase: () => setP('purchases'), showBalances: true, quotes: qs, customers, collections, expenses, sections: ['quotes', 'materials', 'customers', 'collections', 'expenses', 'reports'], onOpen: setP, onOpenQuotes: () => setP('quotes'), onOpenQuote: noop,
        canAdd: allow, onNewRequest: () => setP('requests'), onNewCollection: noop, onNewExpense: noop, ...user, tools, onOpenTool: setTool, reviewQuotes: qs.filter((x: any) => x.reviewPending), myRequests: q.get('me') === 'sila' || q.get('launch') ? reqs.filter(r => r.assignedTo === SILA && r.status !== 'yuklendi') : [], onSetStatus: (id: string, status: any) => patch(id, { status }), syncStatus: sync, onSync: noop, onSignOut: noop,
        launcher: { apps: [...secs.map(x => ({ ...x, badge: x.id === 'purchases' ? 1 : x.id === 'notes' ? 1 : x.badge })), notifApp(nf.filter(n => !n.read).length)], onOpenApp: openApp, notifs: nf, onOpenNotifs: () => setNfOpen(true), ...(q.get('cards') ? { draft: { notes: demoNotes, meId: ME, requests: reqs as any, purchases: pos } } : {}) } }))),
      p === 'posuppliers' && h(PoSuppliersPanel, { orders: pos, canEdit: true, onOpenOrder: noop, quotes, meId: ME, people: [{ id: ME, fullName: 'Emre' }], onSaved: noop, newRequest: q.get('po') === 'form' ? 1 : 0} as any),
      p === 'purchases' && h(PurchasesPanel, { orders: pos, customers, quotes: [...quotes, { id: 'qdemo', quoteNumber: '69715', rev: 2, customerName: customers[0].name, status: 'onaylandi', approvedAt: new Date().toISOString(), createdAt: new Date().toISOString(), currency: 'TRY', totalAmount: 0, items: [['ECO SNL-65/250 4 KW 1450 D/D SANTRİFÜJ POMPA', 1], ['GENLEŞME TANKI 500 LT', 2], ['KÜRESEL VANA 2"', 10], ['PİSLİK TUTUCU DN65', 2], ['MANOMETRE 0-10 BAR', 4]].map(([n, q], i) => ({ id: 'qi' + i, productName: n, code: ['ECO.SNL65250', 'GT.500', 'KV.2', 'PT.DN65', ''][i], quantity: q, unit: 'Adet' })).concat([{ id: 'qb1', productName: 'BAYMAK DUOTEC COMBI 24 KW', code: 'BAY.0010024', quantity: 6, unit: 'Adet', unitPrice: 31500, discount: 5 }, { id: 'qb2', productName: 'BACA SETİ', code: 'BAY.0020060', quantity: 6, unit: 'Adet', unitPrice: 2900, discount: 5 }] as any) } as any], meId: ME, people: [{ id: ME, fullName: 'Emre' }, { id: SILA, fullName: 'Sıla' }], canEdit: true, canDelete: true, onSaved: noop, openId: q.get('po') && q.get('po') !== 'form' ? q.get('po') : null, newRequest: q.get('po') === 'form' ? 1 : 0 } as any),
      p === 'requests' && h(RequestsPanel, { isAdmin: q.get('me') !== 'sila', requests: reqs, customers, quotes: [...quotes, ...reqQuotes], purchases: pos, meId: q.get('me') === 'sila' ? SILA : ME, assignees: people, canEdit: true, reading: new Set(q.get('reading') ? ['r2'] : []), onSaved: noop, onRead: noop, onDraft: (d: any) => { (window as any).__draft = d; setRd(d); }, onOpenQuote: noop, onExcelQuote: async () => undefined, openId: q.get('req') && q.get('req') !== 'form' ? 'r' + q.get('req') : null, newRequest: q.get('req') === 'form' ? 1 : 0, shared: q.get('shared') ? { text: 'Merhaba\n5 adet 1" pislik tutucu\n2 adet 24 kw kombi' } : null } as any),
      p === 'quotes' && h(QuoteManager, { requests: q.get('files') ? [{ ...reqs[0], quoteId: demo?.id, files: [{ path: 'x/teklif.xlsx', name: 'AFYON MEKANIK teklif.xlsx', type: 'application/vnd.ms-excel', size: 9000 }] }] : [], quotes: qs, onMarkReviewed: (x: any) => patch(x.id, { reviewPending: false }), onUndoRevision: async (x: any, rev: number, back: boolean) => { const all = (globalThis as any).__enyapDemoRevisions; const l = all[x.id]; const r = l.find((v: any) => v.rev === rev); all[x.id] = back ? l.filter((v: any) => v.rev < rev) : l.filter((v: any) => v.rev !== rev).map((v: any) => v.rev > rev ? { ...v, rev: v.rev - 1 } : v); patch(x.id, { ...(back ? { items: r.items, totalAmount: r.totalAmount, rev: rev - 1 } : { rev: x.rev - 1 }), updatedAt: new Date().toISOString() }); }, focusQuote: q.get('open') ? { id: q.get('open') === 'review' ? rv[0]?.id : q.get('open') === '2' ? base?.id + '-r1' : demo?.id, n: 1 } : null, olderVersions, currentRole: 'isparta' as any, onOpenNewQuote: noop, onUpdateQuoteStatus: (id: string, status: any, lostReason?: string) => patch(id, { status, lostReason }), onDeleteQuote: noop, onPrintQuote: noop, onEditQuote: noop, statusFilter: f, onStatusFilterChange: setF, onViewChange: setQv }),
      p === 'customers' && h(CustomersPanel, { customers, quotes, collections, showCollections: true, onSaveCollection: noop, onSaveCustomer: noop, onDeleteCustomer: noop, onCreateQuoteForCustomer: noop, currentRole: 'isparta' } as any),
      p === 'materials' && h(MaterialsPanel, { quotes, canAdd: true, onBack: () => setP('home') }),
      (p === 'collections' || p === 'expenses') && h(LedgerPanel, { key: p, kind: p, records: p === 'collections' ? collections : demoExp, customers, currentRole: 'isparta' as any, onSave: noop, onDelete: noop, startNew: q.get('modal') === 'newrow', onViewChange: setLv }),
      p === 'messages' && h(MessagesDemo),
      p === 'notes' && h(QuickNotesPanel, { notes, currentRole: 'isparta' as any, onSaveNote: noop, onDeleteNote: noop }),
      p === 'reports' && h(ReportsCard),
      p === 'admin' && h(AdminPanel, { meId: 'x', activities, quotes: qs.map((x: any) => ({ ...x, ownerId: 'y' })), onOpenQuote: noop, newRequest: q.get('modal') === 'adduser' ? 1 : 0, demoUsers: [
        { ...admin, createdAt: '2026-01-02T09:00:00Z', lastSeen: '2026-11-07T07:00:00Z' },
        { id: 'y', email: 'ali@enyap.com', fullName: 'Ali Yılmaz', isAdmin: false, status: 'active', perms: { quotes: 'edit', materials: 'view', notes: 'edit' }, lastSeen: '2026-11-06T15:20:00Z', createdAt: '2026-03-01T09:00:00Z' },
        { id: 'z', email: 'ayse@enyap.com', fullName: 'Ayşe Demir', isAdmin: false, status: 'pending', perms: {}, lastSeen: null, createdAt: '2026-11-06T10:00:00Z' },
      ], initialTab: q.get('admin') || undefined, demoDevices: [
        { id: 'd1', userId: 'x', label: 'iPhone · Safari', userAgent: '', ip: '31.142.2.32', status: 'pending', createdAt: '2026-12-15T20:02:41Z', lastSeen: '2026-12-15T20:03:43Z', decidedAt: null, loginName: 'Mehmet Kaya' },
        { id: 'd2', userId: 'y', label: 'Windows · Chrome', userAgent: '', ip: '88.247.102.153', status: 'pending', createdAt: '2026-12-16T06:40:00Z', lastSeen: '2026-12-16T06:40:00Z', decidedAt: null, loginName: 'Ali Yılmaz' },
        { id: 'd3', userId: 'x', label: 'Emre Android', userAgent: '', ip: '37.155.0.53', status: 'approved', createdAt: '2026-12-15T19:50:18Z', lastSeen: '2026-12-15T20:02:48Z', decidedAt: '2026-12-15T19:50:18Z', loginName: 'Emre Karakaya' },
        { id: 'd4', userId: 'x', label: 'iPad · Chrome', userAgent: '', ip: '188.119.27.128', status: 'approved', createdAt: '2026-12-12T15:35:09Z', lastSeen: '2026-12-15T12:00:00Z', decidedAt: '2026-12-15T20:10:00Z', loginName: 'Emre Karakaya' },
        { id: 'd5', userId: 'x', label: 'Linux · Chrome', userAgent: '', ip: '37.155.40.215', status: 'blocked', createdAt: '2026-12-08T14:44:59Z', lastSeen: '2026-12-12T10:18:44Z', decidedAt: '2026-12-15T20:12:00Z', loginName: null },
      ] } as any)),
    q.get('late') && h(LateReasonGate, { orders: pos, meId: ME, meName: 'Sıla', onSaved: noop }),
    nfOpen && h(NotificationsModal, { items: nf, ctx: { meId: ME, isAdmin: true, requests: reqs, quotes: liveQ, purchases: pos, notes: demoNotes }, onRead: (id?: string) => setNf(l => l.map(n => (!id || n.id === id ? { ...n, read: true } : n))), onClose: () => setNfOpen(false) }),
    h(BottomNav, { sections: [...secs, notifApp(nf.filter(n => !n.read).length)] as any, primary: ['quotes', 'customers', 'requests', 'messages'], active: p, onOpen: openApp, onHome: () => setP('home') }),
    rd && h(NewQuoteModal, { currentRole: 'isparta' as any, onSaveQuote: noop, onClose: () => setRd(null), customers, quotes, draft: rd }),
    q.get('modal') === 'new' && h(NewQuoteModal, { currentRole: 'isparta' as any, onSaveQuote: noop, onClose: noop, customers, quotes }),
    q.get('modal') === 'edit' && h(NewQuoteModal, { currentRole: 'isparta' as any, onSaveQuote: noop, onClose: noop, customers, quotes, editQuote: quotes[0] }),
    q.get('modal') === 'account' && (() => { const nm = demo?.customerName || quotes[0].customerName; const cu = customers.find((c: any) => c.name === nm) || customers[0]; return h(CustomerAccount, { customer: cu, quotes: qs.filter((x: any) => x.customerName === nm), collections: collections.filter((c: any) => c.customerName === nm), rates, showCollections: true, onClose: noop, onNewQuote: noop, onSaveCollection: (c: any) => { (window as any).__saved = c; }, customers, allCollectionRecords: collections, onOpenQuote: noop, onSaveCustomer: () => null, onDelete: noop, balance: { balance: -4120000, date: '2026-11-08', collectedAfter: 131199.86, estimate: -4251199.86 } } as any); })(),
    tool && h(QuickToolsModal, { mode: tool, tools, onMode: setTool, onClose: () => setTool(null), quotes, customers, onOpenQuote: noop }),
  );
};
const { JobChatContext, openAsk, openGot, openWait } = await import('../src/lib/jobChat');
const { MessagesPanel } = await import('../src/components/MessagesPanel');
let addMsg: (m: any) => void = noop;
const MessagesDemo = () => {
  const [rs, setRs] = React.useState<any[]>(reqs);
  return h(MessagesPanel, { requests: rs, quotes: [...quotes, ...reqQuotes], customers, purchases: pos, meId: ME, isAdmin: true, canEdit: true, onOpenRequest: noop, onOpenQuote: noop, onOpenPurchase: noop, onOpenCustomer: noop, onFixQuote: noop,
    onApprove: async (r: any) => setRs(l => l.map(x => (x.id === r.id ? { ...x, status: 'yuklendi', checkState: 'onaylandi' } : x))),
    onRevise: async (r: any, note: string) => { setRs(l => l.map(x => (x.id === r.id ? { ...x, status: 'hazirlaniyor', checkState: 'revize', checkNote: note } : x))); addMsg(jm('rev' + Date.now(), ME, 0, note, { isQuestion: true, qkind: 'revize', quoteId: r.quoteId, requestId: r.id, thread: r.quoteId, title: r.customerName, readAt: null })); } } as any);
};
const jm = (id: string, by: string, hh: number, body: string, x: any = {}) => ({ id, thread: 'qdemo', quoteId: 'qdemo', requestId: 'r9', title: 'Konaklı Es Yapı Malz.Mob.İnş.Tur.San.Tic.Ltd.Şti.', src: 'talep', body, isQuestion: false, createdBy: by, authorName: by === ME ? 'Emre' : 'Sıla', toUser: by === ME ? SILA : ME, toName: by === ME ? 'Sıla' : 'Emre', createdAt: ago(hh), updatedAt: ago(hh), readAt: ago(hh), ...x });
const seed: any[] = [
  jm('m1', ME, 3, 'Termin ne?', { isQuestion: true, qkind: 'termin', doneAt: ago(2), src: 'teklif' }), jm('m2', SILA, 2, '1 hafta', { replyTo: 'm1', due: dIso(7) }),
  jm('m3', SILA, 1.9, 'Pompa stokta, vanalar fabrikadan gelecek.'), jm('m4', ME, 0.5, 'Muadili var mı?', { isQuestion: true, qkind: 'muadil', item: 'Sirkülasyon pompası · 4 Adet', src: 'teklif', readAt: null }),
  jm('m8', ME, 0.4, 'Teklif ne zaman hazır olur?', { thread: 'r10', quoteId: null, requestId: 'r10', title: 'Gemfa Kazan', isQuestion: true, qkind: 'ne_zaman' }), jm('m9', SILA, 0.3, 'şimdi gördüm bakıyorum', { thread: 'r10', quoteId: null, requestId: 'r10', title: 'Gemfa Kazan', replyTo: 'm8' }),
  jm('m6', ME, 30, 'Adres değişti mi?', { thread: 'cari:x1', quoteId: 'cari:x1', requestId: null, title: 'Isparta Tesisat', isQuestion: true, doneAt: ago(29) }), jm('m7', SILA, 29, 'Evet, yeni adresi karta yazdım.', { thread: 'cari:x1', quoteId: 'cari:x1', requestId: null, title: 'Isparta Tesisat', replyTo: 'm6' }),
  jm('m5', SILA, 0.7, 'Kolektör dolaplı mı olacak?', { thread: 'r3', quoteId: null, requestId: 'r3', isQuestion: true, readAt: null, title: 'Burdur Termo' }),
];
const gen = (id: string, by: string, hh: number, body: string, th: string, x: any = {}) => jm(id, by, hh, body, { thread: th, quoteId: th, requestId: null, src: 'teklif', title: 'Genel', ...x });
seed.push(gen('g1', ME, 26, 'Merhaba Sıla Hanım', 'genel:a'), gen('g2', SILA, 25.9, 'Merhaba Emre Bey', 'genel:b'), gen('g3', SILA, 25.8, 'Afyon Mekanik teklifini hazırlıyorum.', 'genel:b'), gen('g4', ME, 1, 'Tamam, bitince haber verin.', 'genel:a'));
if (q.get('yeni')) seed.push(gen('g5', SILA, 0.2, 'Bitti, bakabilirsiniz.', 'genel:b', { readAt: null }));
const ChatDemo = () => {
  const [l, setL] = React.useState(seed), [focus, setFocus] = React.useState<string | null>(q.get('chat') ? 'qdemo' : null);
  addMsg = m => setL(x => [...x, m]);
  const keys = [...new Set(l.map(m => m.thread))].sort((a, b) => Math.max(...l.filter(m => m.thread === b).map(m => +new Date(m.createdAt))) - Math.max(...l.filter(m => m.thread === a).map(m => +new Date(m.createdAt))));
  const value: any = { meId: ME, of: (j: any) => l.filter(m => (j.quoteId && m.quoteId === j.quoteId) || (j.requestId && m.requestId === j.requestId)),
    threads: keys.map(k => { const msgs = l.filter(m => m.thread === k); return { key: k, title: msgs[0].title, msgs, last: msgs[msgs.length - 1], ask: openAsk(msgs, ME), wait: openWait(msgs, ME), got: openGot(msgs, ME), unread: msgs.filter(m => m.toUser === ME && !m.readAt).length }; }),
    waiting: 1, load: async () => {}, loadOlder: async () => false, refresh: noop, close: async (id: string) => setL(x => x.map(m => (m.id === id ? { ...m, doneAt: ago(0) } : m))), focus, clearFocus: () => setFocus(null),
    say: (j: any, y: any) => { const body = y.body, id = 'n' + Date.now() + Math.random(), th = j.quoteId === 'genel:yeni' ? 'genel:' + Date.now() : j.quoteId; const n = jm(id, ME, 0, body, { ...y, src: j.src, quoteId: th, requestId: j.requestId, thread: th || j.requestId, readAt: null, createdAt: new Date().toISOString(), local: 'gidiyor' }); setL(x => [...x, n]);
      const to = (ms: number, ch: any) => setTimeout(() => setL(x => x.map(m => (m.id === id ? { ...m, ...ch } : m))), ms); if (body === 'hata') to(200, { local: 'hata' }); else { to(500, { local: undefined }); to(1200, { deliveredAt: ago(0) }); to(2000, { readAt: ago(0) }); } return n; },
    retry: (id: string) => setL(x => x.map(m => (m.id === id ? { ...m, local: undefined } : m))),
    edit: async (id: string, body: string) => setL(x => x.map(m => (m.id === id ? { ...m, body, editedAt: ago(0) } : m))),
    closeTalk: q.get('user') ? undefined : async () => { const at = ago(0); setL(x => x.map(m => (m.quoteId?.startsWith('genel:') && !m.doneAt ? { ...m, doneAt: at } : m))); },
    remove: q.get('user') ? undefined : async (y: any) => setL(x => x.filter(m => (y.id ? m.id !== y.id : m.thread !== y.thread))),
    closeThread: async (t: string) => { const at = ago(0); setL(x => x.map(m => (m.thread === t && !m.isQuestion && !m.doneAt ? { ...m, doneAt: at } : m))); },
    markRead: (t: string) => setL(x => x.map(m => (m.thread === t && m.toUser === ME ? { ...m, readAt: ago(0) } : m))),
    send: async (j: any, m: any) => { const qid = j.quoteId === 'genel:yeni' ? 'genel:' + Date.now() : j.quoteId; const n = jm('n' + Date.now(), ME, 0, m.body, { ...m, src: j.src, quoteId: qid, requestId: j.requestId, thread: qid || j.requestId, readAt: null });
      setL(x => [...x, n]); return n; } };
  return h(JobChatContext.Provider, { value }, h(App));
};
const { AuthScreen } = await import('../src/components/AuthScreen');
createRoot(document.getElementById('root')!).render(q.get('login') ? h(AuthScreen) : h(AccessContext.Provider, { value: admin }, h(ChatDemo)));
