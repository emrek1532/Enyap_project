// TASLAK 2 kart galerisi (yalnız geliştirme): /preview3/cards2.html
import { quotes, customers, collections } from './fixture';
const { createRoot } = await import('react-dom/client');
await import('../src/index.css');
const React = await import('react');
const h = React.createElement;
const C = await import('../src/components/HomeCardsDraft2');
const dI = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const ago = (hh: number) => new Date(Date.now() - hh * 3600000).toISOString();
const ME = 'x';
// Örnek: sipariş bekleyen, takip günü, vadeli satış, yakın çekler, bakiyeler
const app = quotes.filter((q: any) => q.status === 'onaylandi');
app.slice(0, 2).forEach((q: any, i) => { q.approvedAt = ago(24 * (i * 3 + 1)); q.processedAt = null; });
app.slice(2, 40).forEach((q: any) => { q.approvedAt = q.createdAt; q.processedAt = q.createdAt; });
app.slice(5, 9).forEach((q: any, i) => { q.paymentTerm = ['60 GÜN', '90 GÜN', '60 GÜN', '30 GÜN'][i]; q.approvedAt = new Date(Date.now() - ([55, 88, 66, 25][i]) * 86400000).toISOString(); });
quotes.filter((q: any) => q.status === 'gonderildi').slice(0, 3).forEach((q: any, i) => { q.followUpAt = dI(i === 0 ? 0 : i + 1); });
collections.filter((c: any) => c.method === 'Çek').slice(0, 6).forEach((c: any, i) => { c.dueDate = dI([0, 1, 2, 4, 6, 12][i]); c.drawer = ['Enorpa Enerji', 'Murat Doğalgaz', 'Özer Tesisat', 'Emin Mekanik', 'Duyar Isıtma', 'Gemfa Kazan'][i]; });
const data = {
  meId: ME, target: 12000000,
  notes: [{ id: 'n1', content: 'Enorpa çek karşılık onayı al', assignedTo: ME, remindAt: dI(-1) + 'T09:00:00', done: false }, { id: 'n2', content: 'Kozanlar için vana numunesi', assignedTo: ME, remindAt: dI(2) + 'T10:00:00', done: false }],
  requests: [
    { id: 'r1', customerName: 'Afyon Mekanik Mühendislik', note: '10 adet 2" küresel vana', status: 'yeni', assignedTo: ME, createdAt: ago(30) },
    { id: 'r2', customerName: 'Burdur Termo', note: '3 adet sirkülasyon pompası', status: 'hazirlaniyor', assignedTo: ME, createdAt: ago(5) },
    { id: 'r3', customerName: 'Ege Mekanik', status: 'yuklendi', assignedTo: ME, createdAt: new Date(new Date(app[3].createdAt).getTime() - 7 * 3600000).toISOString(), quoteId: app[3].id },
    { id: 'r4', customerName: 'Uşak Termo', status: 'yuklendi', assignedTo: ME, createdAt: new Date(new Date(app[4].createdAt).getTime() - 3 * 3600000).toISOString(), quoteId: app[4].id },
  ],
  purchases: [
    { id: 'p1', supplierName: 'Hacı Ayvaz Endüstriyel', customerName: 'Afyon Mekanik Mühendislik', items: [{}, {}], dueDate: dI(-3), status: 'acik' },
    { id: 'p2', supplierName: 'Teknopomp', customerName: 'Gemfa Kazan', items: [{}], dueDate: dI(-1), status: 'acik' },
    { id: 'p3', supplierName: 'Vaillant', customerName: 'Isparta Tesisat', items: [{}], dueDate: dI(2), status: 'acik' },
    { id: 'p4', supplierName: 'Pimtaş', customerName: '', items: [], dueDate: dI(4), status: 'acik' },
  ],
};
const props = { quotes, customers, collections, rates: { USD: 40, EUR: 45 }, d: data as any, onOpen: () => {} };
const L: [string, any][] = [['A', C.SmartTodoCard], ['B', C.WeekStripCard], ['C', C.PipelineCard], ['D', C.LikelyWinsCard], ['E', C.TargetCoachCard], ['F', C.ExpectedPaymentsCard], ['G', C.OverdueDebtorsCard], ['H', C.LateForCustomerCard], ['I', C.RequestSpeedCard]];
createRoot(document.getElementById('root')!).render(h('div', { className: 'min-h-screen bg-[#F1F6FC] p-3 space-y-4 max-w-md mx-auto' },
  ...L.map(([k, Comp]) => h('div', { key: k, 'data-card': k }, h(Comp, props)))));
