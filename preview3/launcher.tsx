// TASLAK deneme: /preview3/launcher.html?sheet=edit|notif&view=list&tab=work&w=work,follow,month
const { createRoot } = await import('react-dom/client');
await import('../src/index.css');
const React = await import('react');
const { AppHome } = await import('../src/components/AppHome');
const q = new URLSearchParams(location.search);
const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
const data = {
  work: [
    { title: 'Afyon Mekanik · talep: 10 adet 2" küresel vana', sub: 'Talep · Sıla atadı · 2 gün önce', tag: 'Gecikti', tone: 'red' },
    { title: '69715 Gemfa Kazan · siparişe al', sub: 'Onaylı teklif · 3 gündür bekliyor', tag: 'Gecikti', tone: 'red' },
    { title: 'Burdur Termo · 3 adet sirkülasyon pompası', sub: 'Talep · bugün', tag: 'Bugün', tone: 'blue' },
    { title: 'Enorpa çek takibi', sub: 'Görev · Emre yazdı', tag: 'Bugün', tone: 'blue' },
    { title: 'Kozanlar Jeotermal · numune gönder', sub: 'Görev · Ali yazdı', tag: 'Cuma', tone: 'gray' },
  ],
  follow: [
    { title: 'Murat Doğalgaz · 69702', sub: '412.300,00 ₺ · takip günü bugün', tag: 'Ara', tone: 'blue' },
    { title: 'Özer Tesisat · 69688', sub: '86.950,00 ₺ · süresi 2 gün önce doldu', tag: 'Süre doldu', tone: 'red' },
    { title: 'Emin Mekanik · 69671', sub: '1.204.000,00 ₺ · takip günü bugün', tag: 'Ara', tone: 'blue' },
  ],
  month: { sale: 8420000, salePrev: 7310000, coll: 3150000, exp: 412000, quotes: 64 },
  target: { goal: 12000000, done: 8420000, forecast: 11300000 },
  po: [], balance: [{ name: 'Afyon Mekanik Mühendislik', amount: 1240000 }, { name: 'Gemfa Kazan', amount: 860500 }, { name: 'Enorpa Enerji', amount: 512000 }],
  fx: { usd: 35.2140, eur: 37.0815 },
};
const notifs = [
  { id: '1', kind: 'request', title: 'Sıla sana talep atadı: Afyon Mekanik', body: '10 adet 2" küresel vana, 2 ad 500 lt genleşme tankı…', from: 'Sıla Nur Alçı', at: ago(0.3), read: false },
  { id: '2', kind: 'quote', title: 'Teklif onaylandı · işleme al: 69715 Gemfa Kazan', body: '1.842.600,00 ₺ · onaylayan Emre', from: 'Emre Karakaya', at: ago(2), read: false },
  { id: '3', kind: 'po', title: 'Malzeme geldi: Hacı Ayvaz → Afyon Mekanik', body: '2/6 kombi teslim alındı, 4 kombi perşembe', from: 'Satın Alma', at: ago(4), read: true },
  { id: '4', kind: 'task', title: 'Ali sana görev yazdı: numune gönder', body: 'Kozanlar Jeotermal için vana numunesi', from: 'Ali Yılmaz', at: ago(5.5), read: true },
  { id: '5', kind: 'money', title: 'Tahsilat girildi: Enorpa Enerji 300.000,00 ₺', body: 'Çek · vade 15 Ocak', from: 'Muhasebe', at: ago(26), read: true },
  { id: '6', kind: 'quote', title: 'Siparişe alındı: 69690 Özer Tesisat', body: 'Sıla siparişe aldı', from: 'Sıla Nur Alçı', at: ago(28), read: true },
];
const badges = { quotes: 2, requests: 3, purchases: 1, notes: 1 };
createRoot(document.getElementById('root')!).render(React.createElement(AppHome, {
  userName: 'Emre Karakaya', version: '1.45.0', badges, data: data as any, notifs: notifs as any,
  initView: (q.get('view') as any) || 'grid', sheet: (q.get('sheet') as any) || null, tab: (q.get('tab') as any) || 'home',
  ...(q.get('w') ? { initWidgets: q.get('w')!.split(',') } : {}),
}));
