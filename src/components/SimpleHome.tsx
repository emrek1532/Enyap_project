import { isIade } from '../lib/constants';
import { VersionButton } from './UpdateBanner';
import { trNum } from '../lib/num';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { dayOf } from '../lib/dates';
import { ArrowRight, ClipboardList, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, FileText, Building2, Receipt, Search, Wallet, X, BarChart3, FilePlus2, TrendingDown, TrendingUp, Target, Percent, Inbox, PauseCircle, Phone, Zap, History, ArrowDownLeft, CheckCircle2, BellRing, Package, Layers, Coins, Truck, ListChecks, PackageCheck, CalendarClock, Sun, DollarSign, UserX } from 'lucide-react';
import { Collection, Customer, Expense, Quote, QuoteStatus, SyncStatus } from '../types';
import { PENDING_STATUSES, quoteNo, viewStatus, isPendingQuote, followDue, isExpiring, quoteAgeInDays, daysToExpiry, plusDays } from '../lib/quoteRules';
import { localDay } from '../lib/dates';
import { monthForecast } from '../lib/forecast';
import { useWide } from './ListUI';
import { quoteTry, useRates } from '../lib/rates';
import { estimatedBalance } from '../lib/mikroBalance';
import type { ActiveTab } from './Sections';
import { HERO_PHOTO } from './Sections';
import type { ToolInfo, ToolMode } from './QuickTools';
import { Targets, useSetting } from '../lib/settings';
import { MyTasksCard, OrderWaitingCard, DueChecksCard, TodayCard, RatesCard, QuietCustomersCard } from './HomeCardsDraft';
import { SmartTodoCard, WeekStripCard, PipelineCard, LikelyWinsCard, TargetCoachCard, ExpectedPaymentsCard, OverdueDebtorsCard, LateForCustomerCard, RequestSpeedCard, DayReportCard, type DraftData } from './HomeCardsDraft2';
import { MobileTools } from './BottomNav';
import { AppsSection, EditHomeModal, EditHomeButton, NotifCard, type LaunchApp, type HomeNotif, type WidgetDef } from './HomeLauncher';
import { PurchaseOrder, daysLeft, isOpenPo, laneOf, progressOf, todayIso } from '../lib/purchases';

type Tab = Exclude<ActiveTab, 'home'>;
/** Teklifler sayfasını süzülmüş açar: durum (all, aktif, takip, onaylandi, iptal) ve tarih aralığı */
export type QuoteView = { status: string; from?: string; to?: string; by?: 'approved' };

const foldKey = (s: string) => s.trim().toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c');
const tl = (v: number) => `${trNum(Math.round(v))} TL`;
const lira = (v: number) => `₺ ${trNum(Math.round(v))}`;
const short = (v: number) => v >= 1e6 ? `${trNum((v / 1e6), { maximumFractionDigits: 1 })}M` : v >= 1e3 ? `${trNum(Math.round(v / 1e3))}B` : `${Math.round(v)}`;
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const AY = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const AY_UZUN = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const sumTry = (list: { amount: number; currency: string }[]) => list.filter(x => (x.currency || 'TRY') === 'TRY').reduce((t, x) => t + (x.amount || 0), 0);
const dimOf = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
const mkey = (y: number, m: number) => { const d = new Date(y, m, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

/** Seçili dönem: ay (y, m: 0-11) ya da yıl (y) */
type Period = { kind: 'month' | 'year'; y: number; m: number };
type Month = { key: string; teklif: number; adet: number; onay: number; onayAdet: number; tahsilat: number; harcama: number };
type Chart = '6m' | 'year' | 'all';

/** Bir tarih aralığının rakamları (iptal edilenler teklif toplamına girmez) */
function calcRange(quotes: Quote[], collections: Collection[], expenses: Expense[], qv: (q: Quote) => number, key: string, from: string, to: string): Month {
  const inR = (x?: string) => { if (!x) return false; const d = dayOf(x); return d >= from && d <= to; };
  const qs = quotes.filter(q => inR(q.createdAt) && q.status !== 'iptal');
  const won = qs.filter(q => q.status === 'onaylandi');
  return {
    key, adet: qs.length, onayAdet: won.length,
    teklif: qs.reduce((a, q) => a + qv(q), 0),
    onay: won.reduce((a, q) => a + qv(q), 0),
    tahsilat: sumTry(collections.filter(c => inR(c.date) && !isIade(c))),
    harcama: sumTry(expenses.filter(e => inR(e.date))),
  };
}

/**
 * Ana sayfa panosu: karşılama (dönem, bildirim, hızlı işlemler, kısayollar), rakam kartları, satış performansı,
 * satış dağılımı (Türkiye haritası), son teklifler, tahsilat durumu, yaklaşan ödemeler. Kartlara dokununca ilgili liste açılır.
 */
export const SimpleHome: React.FC<{
  quotes: Quote[];
  customers: Customer[];
  collections: Collection[];
  expenses: Expense[];
  sections: Tab[];
  onOpen: (tab: Tab) => void;
  onOpenQuotes?: (v: QuoteView) => void;
  onOpenQuote: (q: Quote) => void;
  /** Teklifin detayını Teklifler sayfasında aç (takip kartından) */
  onShowQuote?: (q: Quote) => void;
  /** Teklif penceresini ana sayfadaki pencerenin üstünde açar (sayfa değişmez) */
  onOpenQuoteOver?: (q: Quote) => void;
  canAdd: { quote: boolean; collection: boolean; expense: boolean };
  onNewQuote: () => void;
  onNewCollection: () => void;
  onNewExpense: () => void;
  onOpenCustomer?: (name: string) => void;
  userName: string;
  tools: ToolInfo[];
  onOpenTool: (m: ToolMode) => void;
  /** Takip bekleyen teklif sayısı (zil) */
  syncStatus?: SyncStatus;
  onSync?: () => void;
  onSignOut?: () => void;
  userEmail?: string;
  /** Cari bakiyeleri görebilir (Alacak sekmesi) */
  showBalances?: boolean;
  /** Yönetici: ekibin yüklediği, kontrol bekleyen teklifler */
  reviewQuotes?: Quote[];
  /** Bana atanan açık talepler */
  myRequests?: { id: string; customerName: string; note?: string; createdAt: string }[];
  onOpenRequest?: (id: string) => void;
  /** Ana sayfadan teklif durumu (Onayla) */
  onSetStatus?: (id: string, status: QuoteStatus) => void;
  /** Ana sayfadan takip günü (Yarın ara) */
  onPatchQuote?: (id: string, patch: { followUpAt?: string }) => void;
  /** Satın alma (yetkisi olana): bellekteki siparişler; ek sorgu yok */
  purchases?: PurchaseOrder[];
  meId?: string;
  onOpenPurchase?: (id: string) => void;
  /** TASLAK: Uygulamalar bölümü, kart seçimi (Düzenle) ve bildirim kutusu; verilmezse ana sayfa eskisi gibi */
  launcher?: { apps: LaunchApp[]; notifs?: HomeNotif[]; onOpenNotifs?: () => void; onOpenApp: (id: string) => void;
    /** Yeni kartlar (v1.47.0; Düzenle'den kapatılabilir) */
    draft?: Omit<DraftData, 'target'> };
}> = ({ launcher, purchases, meId, onOpenPurchase, onSetStatus, onPatchQuote, reviewQuotes = [], myRequests = [], onOpenRequest, quotes, customers, showBalances, collections, expenses, sections, onOpen, onOpenQuotes, onOpenQuote, onShowQuote, onOpenQuoteOver, canAdd, onNewQuote, onNewCollection, onNewExpense, onOpenCustomer, userName, tools, onOpenTool, syncStatus, onSync, onSignOut, userEmail }) => {
  const rates = useRates(quotes);
  const [targets] = useSetting<Targets>('targets', { sales: 0, collection: 0 });
  const now = new Date();
  const t = ymd(now);
  const canMoney = sections.includes('collections');
  const canExp = sections.includes('expenses');
  const canQuotes = sections.includes('quotes');
  const openQuotes = (v: QuoteView) => (onOpenQuotes ? onOpenQuotes(v) : onOpen('quotes'));
  /** Bugün/Bu hafta "N onay" penceresi */
  const [approvedWin, setApprovedWin] = useState<{ label: string; from: string; to: string } | null>(null);
  const [period, setPeriod] = useState<Period>(() => ({ kind: 'month', y: now.getFullYear(), m: now.getMonth() }));
  const [chart, setChart] = useState<Chart>('6m');
  const isYear = period.kind === 'year';
  const isCurrent = period.y === now.getFullYear() && (isYear || period.m === now.getMonth());

  const s = useMemo(() => {
    const qv = (q: Quote) => quoteTry(q, rates);
    const calc = (key: string, from: string, to: string) => calcRange(quotes, collections, expenses, qv, key, from, to);
    const monthCalc = (key: string) => calc(key, `${key}-01`, `${key}-31`);
    // Seçili dönem ve önceki dönem (bu dönemse önceki dönemin aynı günlerine kadar: adil karşılaştırma)
    let from: string, to: string, prevFrom: string, prevSameTo: string, dim: number;
    if (isYear) {
      from = `${period.y}-01-01`; to = `${period.y}-12-31`; dim = 12;
      prevFrom = `${period.y - 1}-01-01`;
      prevSameTo = isCurrent ? `${period.y - 1}-${pad(now.getMonth() + 1)}-${pad(Math.min(now.getDate(), dimOf(period.y - 1, now.getMonth())))}` : `${period.y - 1}-12-31`;
    } else {
      const key = mkey(period.y, period.m), pk = mkey(period.y, period.m - 1);
      const pd = new Date(period.y, period.m - 1, 1);
      dim = dimOf(period.y, period.m);
      from = `${key}-01`; to = `${key}-${pad(dim)}`;
      prevFrom = `${pk}-01`;
      prevSameTo = isCurrent ? `${pk}-${pad(Math.min(now.getDate(), dimOf(pd.getFullYear(), pd.getMonth())))}` : `${pk}-${pad(dimOf(pd.getFullYear(), pd.getMonth()))}`;
    }
    const cur = calc(from.slice(0, 7), from, to);
    const prevSame = calc(prevFrom.slice(0, 7), prevFrom, prevSameTo);
    // Kartlardaki çizgi: son 6 ay (yılda 12 ay)
    const sparkKeys = isYear ? Array.from({ length: 12 }, (_, k) => mkey(period.y, k)) : Array.from({ length: 6 }, (_, k) => mkey(period.y, period.m - 5 + k));
    const spark = sparkKeys.map(monthCalc);
    const mq = quotes.filter(q => { const d = dayOf(q.createdAt); return d >= from && d <= to; });
    const st = (pred: (q: Quote) => boolean) => { const l = mq.filter(pred); return { count: l.length, value: l.reduce((a, q) => a + qv(q), 0) }; };
    // İllere göre (dönemin iptal dışı teklifleri)
    // Firmalara göre (dönemin iptal dışı teklifleri): onaylanan tutar, toplam teklif, adet
    const fm = new Map<string, { name: string; onay: number; teklif: number; adet: number }>();
    for (const q of mq) {
      if (q.status === 'iptal' || !q.customerName) continue;
      const k = q.customerName.trim().toLocaleUpperCase('tr-TR');
      const f = fm.get(k) || { name: q.customerName.trim(), onay: 0, teklif: 0, adet: 0 };
      const v = qv(q);
      f.teklif += v; f.adet++; if (q.status === 'onaylandi') f.onay += v;
      fm.set(k, f);
    }
    const firms = [...fm.values()].sort((a, b) => b.onay - a.onay || b.teklif - a.teklif).slice(0, 5);
    // Bugün / bu hafta (pazartesiden): verilen teklif ve gelen onay sayısı
    const wd = new Date(now); wd.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    const weekFrom = ymd(wd);
    const act = (f: string) => ({
      from: f,
      teklif: quotes.filter(q => q.status !== 'iptal' && dayOf(q.createdAt) >= f && dayOf(q.createdAt) <= t).length,
      onay: quotes.filter(q => { if (q.status !== 'onaylandi') return false; const d = dayOf(q.approvedAt || q.updatedAt); return d >= f && d <= t; }).length,
    });
    const activity = { today: act(t), week: act(weekFrom) };
    return {
      cur, prevSame, from, to, dim, spark, firms, activity,
      status: { onay: st(q => q.status === 'onaylandi'), bekleyen: st(q => PENDING_STATUSES.includes(q.status)), iptal: st(q => q.status === 'iptal') },
    };
  }, [quotes, collections, expenses, rates, t, period.kind, period.y, period.m]); // eslint-disable-line react-hooks/exhaustive-deps

  // Satış performansı grafiği: son 6 ay (seçili aya kadar), seçili yılın 12 ayı ya da tüm yıllar
  const bars = useMemo(() => {
    const qv = (q: Quote) => quoteTry(q, rates);
    if (chart === 'all') {
      const first = quotes.reduce((m, q) => (q.createdAt && q.createdAt < m ? q.createdAt : m), `${now.getFullYear()}`);
      const y0 = Math.max(Number(first.slice(0, 4)) || now.getFullYear(), now.getFullYear() - 7);
      return Array.from({ length: now.getFullYear() - y0 + 1 }, (_, i) => {
        const y = y0 + i;
        return { ...calcRange(quotes, collections, expenses, qv, String(y), `${y}-01-01`, `${y}-12-31`), label: String(y), shortLabel: String(y), from: `${y}-01-01`, to: `${y}-12-31` };
      });
    }
    const keys = chart === 'year' ? Array.from({ length: 12 }, (_, k) => mkey(period.y, k)) : Array.from({ length: 6 }, (_, k) => mkey(period.y, period.m - 5 + k));
    return keys.map(key => ({ ...calcRange(quotes, collections, expenses, qv, key, `${key}-01`, `${key}-31`), label: (chart === 'year' ? AY : AY_UZUN)[Number(key.slice(5)) - 1], shortLabel: AY[Number(key.slice(5)) - 1], from: `${key}-01`, to: `${key}-31` }));
  }, [quotes, collections, expenses, rates, chart, period.y, period.m]); // eslint-disable-line react-hooks/exhaustive-deps
  const hiKey = chart === 'all' ? String(period.y) : isYear && chart === '6m' ? mkey(period.y, now.getFullYear() === period.y ? now.getMonth() : 11) : isYear ? '' : mkey(period.y, period.m);

  const monthFrom = s.from, monthTo = s.to;
  const title = isYear ? `${period.y}` : `${AY_UZUN[period.m]} ${period.y}`;
  const vsName = isYear ? 'Geçen Yıla Göre' : 'Geçen Aya Göre';
  const firstName = userName.split(/\s+/)[0] || userName;

  // Son teklifler (en yeni 5) ve yaklaşan ödemeler
  const recent = useMemo(() => [...quotes].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 7), [quotes]);
  // Para özeti: en çok alacağımız firmalar (Mikro bakiyesi − sonraki tahsilat), en büyük bekleyen teklifler, dönemin en çok satılan ürünleri
  const money3 = useMemo(() => {
    const debtors = showBalances
      ? customers.map(c => ({ c, b: estimatedBalance(c, collections) })).filter(x => x.b && x.b.estimate >= 1)
          .sort((a, b) => b.b!.estimate - a.b!.estimate).map(x => ({ c: x.c, v: x.b!.estimate }))
      : [];
    // Seçili dönemde firmaya göre tahsilat (döviz kurla TL'ye çevrilir)
    const cm = new Map<string, { name: string; v: number; n: number }>();
    if (canMoney) for (const c of collections) {
      if (!c.date || c.date < s.from || c.date > s.to || !c.customerName) continue;
      const cur = c.currency || 'TRY';
      const v = (c.amount || 0) * (cur === 'USD' ? rates.USD : cur === 'EUR' ? rates.EUR : 1);
      const k = foldKey(c.customerName);
      const e = cm.get(k) || { name: c.customerName.trim(), v: 0, n: 0 };
      e.v += v; e.n += 1; cm.set(k, e);
    }
    const paid = [...cm.values()].sort((a, b) => b.v - a.v);
    const pm = new Map<string, { name: string; v: number; n: number }>();
    for (const q of quotes) {
      if (q.status !== 'onaylandi') continue;
      const d = dayOf(q.createdAt); if (d < s.from || d > s.to) continue;
      for (const it of q.items || []) {
        const name = (it.productName || '').trim(); if (!name) continue;
        const cur = it.currency || q.currency || 'TRY';
        const v = (it.totalPrice || 0) * (cur === 'USD' ? rates.USD : cur === 'EUR' ? rates.EUR : 1);
        const k = foldKey(name);
        const e = pm.get(k) || { name, v: 0, n: 0 };
        e.v += v; e.n += 1; pm.set(k, e);
      }
    }
    const products = [...pm.values()].sort((a, b) => b.v - a.v);
    return { debtors, paid, products };
  }, [customers, collections, quotes, rates, showBalances, canMoney, s.from, s.to]);
  // Telefonda grafik / hedef / firmalar kapalı başlar (seçim cihazda hatırlanır)
  const [more, setMore] = useState(() => { try { return localStorage.getItem('home-more') === '1'; } catch { return false; } });
  const toggleMore = () => setMore(v => { try { localStorage.setItem('home-more', v ? '0' : '1'); } catch { /* yok */ } return !v; });
  const wide = useWide('lg');
  /** Telefonda grafik ve firmalar kapalıyken hiç çizilmez (daha hızlı açılış) */
  const showMore = wide || more;
  // Bu ayın satış tahmini (raporlardaki ile aynı hesap; cihazdaki veriden)
  const forecast = useMemo(() => (isCurrent && !isYear && canQuotes ? monthForecast(quotes, q => quoteTry(q, rates), now) : undefined), [quotes, rates, isCurrent, isYear, canQuotes, t]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ay / Yıl düğmesi: ay seçiliyken Yıl'a basınca o ayın yılı, Yıl'dayken Ay'a basınca o yılın (bu yılsa bu ayın) Aralık'ı
  const setKind = (k: 'month' | 'year') => {
    if (k === period.kind) return;
    if (k === 'year') { setPeriod({ kind: 'year', y: period.y, m: 0 }); setChart('year'); }
    else { setPeriod({ kind: 'month', y: period.y, m: period.y === now.getFullYear() ? now.getMonth() : 11 }); if (chart === 'year') setChart('6m'); }
  };

  // Oklar: önceki / sonraki ay (yıl seçiliyse yıl); gelecek döneme gidilmez
  // Dönem değişince başlık ve kart içeriği kayarak gelir: sonraki → sağdan, önceki → soldan, Ay/Yıl → yerinde belirme
  const periodDir = useRef(0);
  const periodTitleRef = useRef<HTMLSpanElement>(null);
  const periodCardRef = useRef<HTMLDivElement>(null);
  const periodFirst = useRef(true);
  useLayoutEffect(() => {
    if (periodFirst.current) { periodFirst.current = false; return; }
    const d = periodDir.current; periodDir.current = 0;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ease = 'cubic-bezier(.32, .72, 0, 1)';
    periodTitleRef.current?.animate([{ opacity: 0, transform: `translateX(${d * 18}px)` }, { opacity: 1, transform: 'none' }], { duration: 220, easing: ease });
    periodCardRef.current?.animate([{ opacity: 0.35, transform: `translateX(${d * 14}px)` }, { opacity: 1, transform: 'none' }], { duration: 240, easing: ease });
  }, [period.kind, period.y, period.m]);
  const stepPeriod = (d: number) => { periodDir.current = d; setPeriod(p => {
    if (p.kind === 'year') return { ...p, y: p.y + d };
    const x = new Date(p.y, p.m + d, 1);
    return { kind: 'month', y: x.getFullYear(), m: x.getMonth() };
  }); };

  // ---------- Yeni ana sayfa (v1.16): işe göre düzen ----------
  // Kullanım: en sık iş teklif girme (PDF) ve bekleyen teklife karar vermek; sonra tahsilat/harcama girmek.
  const pending = useMemo(() => {
    const today = localDay();
    const list = quotes.filter(isPendingQuote);
    const rank = (q: Quote) => (followDue(q, today) ? 0 : isExpiring(q, today) ? 1 : 2);
    return list
      .map(q => ({ q, r: rank(q) }))
      .sort((a, b) => a.r - b.r || (b.q.createdAt || '').localeCompare(a.q.createdAt || ''))
      .map(x => x.q);
  }, [quotes, t]); // eslint-disable-line react-hooks/exhaustive-deps

  const kpis = [
    canQuotes && { label: 'Verilen teklif', tone: 0, icon: FileText, spark: s.spark.map(x => x.teklif), value: s.cur.teklif, sub: `${s.cur.adet} teklif`, prev: s.prevSame.teklif, on: () => openQuotes({ status: 'all', from: s.from, to: s.to }) },
    canQuotes && { label: 'Satış (onaylanan)', tone: 1, icon: CheckCircle2, spark: s.spark.map(x => x.onay), value: s.cur.onay, sub: `${s.cur.onayAdet} teklif`, prev: s.prevSame.onay, on: () => openQuotes({ status: 'onaylandi', from: s.from, to: s.to }) },
    canMoney && { label: 'Tahsilat', tone: 2, icon: Wallet, spark: s.spark.map(x => x.tahsilat), value: s.cur.tahsilat, prev: s.prevSame.tahsilat, on: () => onOpen('collections') },
    canExp && { label: 'Harcama', tone: 3, icon: Receipt, spark: s.spark.map(x => x.harcama), value: s.cur.harcama, prev: s.prevSame.harcama, on: () => onOpen('expenses'), lowerIsBetter: true },
  ].filter(Boolean) as { label: string; tone: number; icon: React.ElementType; spark: number[]; value: number; sub?: string; prev: number; on: () => void; lowerIsBetter?: boolean }[];

  const now2 = now.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' });
  const hello = now.getHours() < 12 ? 'Günaydın' : now.getHours() < 18 ? 'İyi günler' : 'İyi akşamlar';
  const conv = s.cur.teklif ? Math.round((s.cur.onay / s.cur.teklif) * 100) : 0;
  // Son işlemler: teklif, tahsilat ve harcamalar tek akışta (cihazdaki veriden, en yeni 7)
  const feed = useMemo(() => {
    type F = { id: string; kind: 'q' | 'c' | 'e'; day: string; at: string; title: string; sub: string; amount: number; q?: Quote };
    const out: F[] = [];
    const cut = plusDays(-45);
    for (const q of quotes) { const d = dayOf(q.createdAt); if (d >= cut) out.push({ id: 'q' + q.id, kind: 'q', day: d, at: q.createdAt || '', title: q.customerName, sub: `Teklif ${quoteNo(q)}`, amount: quoteTry(q, rates), q }); }
    if (canMoney) for (const c of collections) if (c.date >= cut) out.push({ id: 'c' + c.id, kind: 'c', day: c.date, at: c.createdAt || '', title: c.customerName || 'Tahsilat', sub: `Tahsilat${c.method ? ` · ${c.method}` : ''}`, amount: (c.amount || 0) * (c.currency === 'USD' ? rates.USD : c.currency === 'EUR' ? rates.EUR : 1) });
    if (canExp) for (const e of expenses) if (e.date >= cut) out.push({ id: 'e' + e.id, kind: 'e', day: e.date, at: e.createdAt || '', title: e.description || e.category || 'Harcama', sub: `Harcama${e.category ? ` · ${e.category}` : ''}`, amount: (e.amount || 0) * (e.currency === 'USD' ? rates.USD : e.currency === 'EUR' ? rates.EUR : 1) });
    return out.sort((a, b) => b.day.localeCompare(a.day) || b.at.localeCompare(a.at)).slice(0, 7);
  }, [quotes, collections, expenses, rates, canMoney, canExp, t]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasInbox = myRequests.length > 0 || reviewQuotes.length > 0;
  const quick = [
    canAdd.quote && { key: 'q', label: 'Yeni Teklif', icon: FilePlus2, on: onNewQuote, tone: 'from-[#D9ECFB] to-[#F1F6FC] text-[#006DBB]', ring: 'bg-white/80' },
    sections.includes('materials') && { key: 'm', label: 'Malzemeler', icon: Package, on: () => onOpen('materials'), tone: 'from-[#D3F2EC] to-[#EEFAF7] text-[#00B49A]', ring: 'bg-white/80' },
    canAdd.collection && { key: 'c', label: 'Tahsilat', icon: Wallet, on: onNewCollection, tone: 'from-[#D3EEFB] to-[#EFF9FE] text-[#009FE3]', ring: 'bg-white/80' },
    canAdd.expense && { key: 'e', label: 'Harcama', icon: Receipt, on: onNewExpense, tone: 'from-[#D8F1F0] to-[#F0F9FA] text-[#008F79]', ring: 'bg-white/80' },
  ].filter(Boolean) as { key: string; label: string; icon: React.ElementType; on: () => void; tone: string; ring: string }[];
  // Taslak: kart (widget) ve uygulama seçimi cihazda saklanır
  const [hiddenW, setHiddenW] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('home-widgets-off') || '[]'); } catch { return []; } });
  const [hiddenA, setHiddenA] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('home-apps-off') || '[]'); } catch { return []; } });
  const saveW = (l: string[]) => { setHiddenW(l); localStorage.setItem('home-widgets-off', JSON.stringify(l)); };
  const saveA = (l: string[]) => { setHiddenA(l); localStorage.setItem('home-apps-off', JSON.stringify(l)); };
  const [homeModal, setHomeModal] = useState<'edit' | null>(null);
  const vis = (id: string) => !launcher || !hiddenW.includes(id);
  const notifs = launcher?.notifs || [];
  const widgetDefs = ([
    hasInbox && { id: 'inbox', title: 'Gelen işler', sub: 'Sana atanan talepler, kontrol bekleyenler', icon: Inbox },
    purchases && { id: 'po', title: 'Satın Alma · Terminler', sub: 'Geciken, bugün ve bu hafta gelecekler', icon: Truck },
    launcher?.notifs && { id: 'notif', title: 'Son bildirimler', sub: 'Son 3 bildirim, okunmamış sayısı', icon: BellRing },
    canQuotes && { id: 'sales', title: 'Satış Performansı', sub: 'Son 6 ay / yıl grafiği, ay sonu tahmini', icon: BarChart3 },
    canQuotes && { id: 'decide', title: 'Takip · karar bekleyenler', sub: 'Bekleyen, bugün aranacak, süresi dolan', icon: Clock },
    (canQuotes || canMoney) && { id: 'target', title: 'Aylık Hedef', sub: 'Hedefin yüzdesi ve ay sonu tahmini', icon: Target },
    (canQuotes || canMoney) && { id: 'money', title: 'Para özeti', sub: 'Alacak, tahsilat, ürünler', icon: Coins },
    ...(launcher?.draft ? [
      launcher.draft.onDayReport && { id: 'd-dayend', title: 'Gün sonu raporu', sub: 'Bugün kim ne yaptı, kime ne verildi', icon: ClipboardList },
      { id: 'd-tasks', title: 'Görevlerim (yeni)', sub: 'Sana atanan açık görevler, hatırlatma saati', icon: ListChecks },
      { id: 'd-order', title: 'Sipariş bekleyenler (yeni)', sub: 'Onaylanmış, siparişe alınmamış teklifler', icon: PackageCheck },
      { id: 'd-checks', title: 'Çek / senet vadeleri (yeni)', sub: 'Bu hafta ve 30 gün içinde vadesi gelenler', icon: CalendarClock },
      { id: 'd-today', title: 'Bugün (yeni)', sub: 'Bugün verilen, onaylanan teklif ve tahsilat', icon: Sun },
      { id: 'd-rates', title: 'Döviz kurları (yeni)', sub: 'USD ve EUR teklif kuru', icon: DollarSign },
      { id: 'd-quiet', title: 'Sessizleşen müşteriler (yeni)', sub: '60 gündür teklif istemeyen alıcılar', icon: UserX },
      { id: 'd-todo', title: 'Bugün ne yapmalıyım (yeni)', sub: 'Tüm işler tek listede, önem sırasıyla', icon: Zap },
      { id: 'd-week', title: 'Bu hafta (yeni)', sub: 'Gün gün aranacak, vadesi gelen, termin', icon: CalendarDays },
      canQuotes && { id: 'd-pipe', title: 'Satış hattı (yeni)', sub: 'Talep → teklif → sipariş → tedarik', icon: Layers },
      canQuotes && { id: 'd-likely', title: 'Kazanılması muhtemel (yeni)', sub: 'Bekleyen tekliflerden şansı yüksekler', icon: TrendingUp },
      canQuotes && { id: 'd-coach', title: 'Hedef koçu (yeni)', sub: 'Hedefe kalan ve günlük gereken', icon: Target },
      canMoney && { id: 'd-expected', title: 'Vadesi gelen satışlar (yeni)', sub: 'Ödeme vadesi gelen onaylı teklifler', icon: Wallet },
      showBalances && { id: 'd-debtors', title: 'Tahsilat için aranacaklar (yeni)', sub: 'Borcu olup 45+ gündür ödemeyenler', icon: Phone },
      purchases && { id: 'd-late', title: 'Müşteriye haber ver (yeni)', sub: 'Tedarikte geciken siparişler', icon: Truck },
      canQuotes && { id: 'd-reqspeed', title: 'Talep hızı (yeni)', sub: 'Talebe ortalama teklif süresi', icon: Clock },
    ] : []),
    { id: 'feed', title: 'Son İşlemler', sub: 'Son teklif, tahsilat ve harcamalar', icon: History },
  ].filter(Boolean)) as WidgetDef[];
  const glass = 'bg-white/10 hover:bg-white/15 border border-white/15 text-white';

  return (
    <div className="relative pb-6 space-y-4 sm:space-y-5">
      {/* Arka plan: üstte yumuşak mavi ışık */}
      {/* Telefonda ilk ekran: selam + dönem + rakamlar + hızlı işlemler ekranı tam doldurur (selam bandı esner),
          Satış Performansı kaydırınca başlar. 149px = üst çubuk 57 + üst boşluk 16 + alt menü 64 + 12 pay. */}
      <div className={`flex flex-col gap-4 sm:gap-5 [@media(min-width:768px)_and_(max-height:950px)]:gap-3.5 ${quick.length > 0 ? '[@media(min-width:768px)_and_(max-height:950px)]:min-h-[calc(100dvh-36px)] max-md:mb-10 max-md:min-h-[calc(100dvh-149px-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))]' : ''}`}>
      {/* 1. Selam bandı: diğer sayfalardaki bantla aynı stil (açık zemin, sağda ENYAP binası, solu beyaza geçer) */}
      <section className="relative flex max-md:flex-1 [@media(min-width:768px)_and_(max-height:950px)]:flex-1 overflow-hidden rounded-2xl border border-[#E2EAF3] bg-gradient-to-r from-white via-[#F6FAFE] to-[#EAF5FC] shadow-[0_12px_30px_-24px_rgba(18,59,104,0.55)]">
        <picture aria-hidden>
          <source media="(min-width: 768px)" srcSet="/hero-enyap-2.webp" />
          <img src="/hero-enyap-2-sm.webp" alt="" draggable={false} className={`${HERO_PHOTO} object-cover object-[70%_center]`} />
        </picture>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-gradient-to-r from-[#006DBB] via-[#009FE3] to-[#00B49A]" />
        <div className="relative flex flex-1 items-center px-4 sm:px-6 lg:px-7 py-3.5 min-h-[104px] sm:min-h-[136px] lg:min-h-[148px] [@media(min-width:768px)_and_(max-height:950px)]:min-h-[100px] [@media(min-width:768px)_and_(max-height:950px)]:py-3">
          <div className="min-w-0 max-w-[72%] md:max-w-[62%] lg:max-w-[55%]">
            <p className="text-xs sm:text-sm text-[#5E7491]"><span className="capitalize">{now2}</span><VersionButton className="ml-2 text-[11px] text-slate-400" /></p>
            <h1 className="font-black text-[clamp(18px,5.7vw,26px)] sm:text-[30px] [@media(min-width:768px)_and_(max-height:950px)]:text-[26px] tracking-tight leading-tight text-[#0B2343] break-words">{hello}, {firstName} <span className="inline-block">👋</span></h1>
            <p className="text-sm sm:text-[15px] text-[#5E7491]">Bugünün özeti burada.</p>
          </div>
        </div>
      </section>

      {/* 2. Arama (tablet/bilgisayar) + dönem seçimi */}
      {(canQuotes || canMoney) && (
        <div className="flex flex-col md:flex-row md:items-center gap-2.5 sm:gap-3">
          <button onClick={() => onOpenTool('search')} className="hidden md:flex md:flex-1 w-full min-w-0 items-center gap-3 h-12 px-4 rounded-2xl bg-white border border-white text-left text-slate-500 shadow-[0_12px_28px_-20px_rgba(15,60,120,0.7)] hover:border-sky-200">
            <Search className="w-5 h-5 text-brand-600 shrink-0" /><span className="truncate text-[15px]">Ara, tekliflere sor, teklif hazırla ya da sesle kaydet…</span>
          </button>
          <div className="flex items-center gap-2 md:shrink-0">
            <div className="flex flex-1 md:flex-none items-center h-12 rounded-2xl bg-white border border-white shadow-[0_12px_28px_-20px_rgba(15,60,120,0.7)]">
              <button onClick={() => stepPeriod(-1)} className="w-11 h-full flex items-center justify-center text-slate-500 hover:text-[#173F73]" aria-label={isYear ? 'Önceki yıl' : 'Önceki ay'}><ChevronLeft className="w-5 h-5" /></button>
              <span ref={periodTitleRef} className="flex-1 md:w-36 flex items-center justify-center gap-1.5 text-sm font-black text-[#173F73] whitespace-nowrap"><CalendarDays className="w-4 h-4 text-brand-500" />{title}</span>
              <button onClick={() => stepPeriod(1)} disabled={isCurrent} className="w-11 h-full flex items-center justify-center text-slate-500 hover:text-[#173F73] disabled:opacity-25" aria-label={isYear ? 'Sonraki yıl' : 'Sonraki ay'}><ChevronRight className="w-5 h-5" /></button>
            </div>
            <div className="flex h-12 p-1 rounded-2xl bg-white border border-white shadow-[0_12px_28px_-20px_rgba(15,60,120,0.7)]" role="tablist" aria-label="Dönem türü">
              {([['month', 'Ay'], ['year', 'Yıl']] as const).map(([k, l]) => (
                <button key={k} role="tab" aria-selected={period.kind === k} onClick={() => setKind(k)}
                  className={`px-4 rounded-xl text-sm font-bold ${period.kind === k ? 'bg-[#0b3a75] text-white' : 'text-slate-600'}`}>{l}</button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 3. Dönem kartı: büyük satış + teklif / tahsilat / harcama */}
      {(canQuotes || canMoney) && (
        <div ref={periodCardRef} className="[@media(min-width:768px)_and_(max-height:950px)]:order-1">
        <PeriodCard title={title} isYear={isYear} cur={s.cur} prev={s.prevSame} spark={s.spark} conv={conv}
          activity={canQuotes ? s.activity : undefined} onOpenRange={(from, to) => openQuotes({ status: 'all', from, to })} onOpenApproved={(label, from, to) => setApprovedWin({ label, from, to })} today={t}
          canQuotes={canQuotes} canMoney={canMoney} canExp={canExp} forecast={isCurrent && !isYear ? forecast : undefined}
          onOpenSales={() => openQuotes({ status: 'onaylandi', from: s.from, to: s.to })}
          onOpenQuotes={() => openQuotes({ status: 'all', from: s.from, to: s.to })}
          onOpenCollections={() => onOpen('collections')} onOpenExpenses={() => onOpen('expenses')} />
        </div>
      )}
      {approvedWin && (
        <ApprovedModal {...approvedWin} quotes={quotes} value={q => quoteTry(q, rates)} onClose={() => setApprovedWin(null)}
          onOpenQuote={onOpenQuoteOver || onShowQuote || onOpenQuote}
          onOpenAll={() => { const w = approvedWin; setApprovedWin(null); openQuotes({ status: 'onaylandi', from: w.from, to: w.to, by: 'approved' }); }} />
      )}

      {/* 2. Hızlı işlemler: her ekranda 4 kutu; kısa tablet/bilgisayar ekranında rakam kartının üstüne çıkar */}
      {quick.length > 0 && (
        <section className="relative">
          <h2 className="mb-2.5 flex items-center gap-1.5 text-[15px] font-black text-[#173F73]"><Zap className="w-4.5 h-4.5 text-[#009FE3] fill-[#009FE3]" />Hızlı İşlemler</h2>
          <div className={`grid gap-2 sm:gap-3 ${quick.length >= 4 ? 'grid-cols-4' : quick.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
            {quick.map(x => (
              <button key={x.key} onClick={x.on}
                className={`min-w-0 rounded-2xl sm:rounded-3xl bg-gradient-to-br ${x.tone} border border-white shadow-[0_12px_28px_-22px_rgba(15,60,120,0.7)] px-1 py-2 sm:py-4 xl:py-3 flex flex-col xl:flex-row items-center justify-center gap-1.5 sm:gap-2 xl:gap-3 transition hover:-translate-y-0.5 active:scale-[0.97]`}>
                <span className={`w-9 h-9 sm:w-12 sm:h-12 xl:w-11 xl:h-11 rounded-xl sm:rounded-2xl ${x.ring} flex items-center justify-center shrink-0 shadow-sm`}><x.icon className="w-5 h-5 sm:w-5.5 sm:h-5.5" /></span>
                <span className="max-w-full truncate text-xs sm:text-sm font-black text-[#173F73] text-center leading-tight">{x.label}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      </div>


      {/* 4. Gövde: telefon ve dikey tablette tek sütun (yan menüyle içerik dar, iki sütun sıkışıyordu); geniş ekranda (lg+) kartlar iki sütuna yüksekliğe göre dağıtılır (BalancedCols) */}
      {(() => {
        const fixedCards = ([
          canQuotes && vis('sales') && ['sales', (
            <Card className="order-2 md:col-span-2" title="Satış Performansı" icon={BarChart3}
              right={<Tabs value={chart} onChange={k => setChart(k as Chart)} items={[['6m', 'Son 6 Ay'], ['year', 'Yıl'], ['all', 'Tümü']]} />}>
              <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 sm:px-5 text-xs text-slate-600">
                <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-full bg-[#8CC8EE]" />Verilen teklif</span>
                <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-full bg-[#00B49A]" />Onaylanan</span>
                {forecast && forecast.total > 0 && <span className="flex items-center gap-1.5 text-[#006DBB] font-semibold"><TrendingUp className="w-3.5 h-3.5" />Ay sonu tahmini {tl(forecast.total)}</span>}
              </div>
              <BarsChart bars={bars} hi={hiKey}
                onPick={b => chart === 'all'
                  ? (setPeriod({ kind: 'year', y: Number(b.key), m: 0 }), setChart('year'))
                  : openQuotes({ status: 'all', from: b.from, to: b.to })} />
              {showMore && <StatusSplit st={s.status} conv={conv} title={title} onPick={status => openQuotes({ status, from: monthFrom, to: monthTo })} />}
            </Card>
          )],
          canQuotes && vis('decide') && ['decide', (
            <DecisionList className="order-3 md:col-span-2" pending={pending} rates={rates}
              onOpen={onShowQuote || onOpenQuote} onAll={status => openQuotes({ status })}
              onApprove={onSetStatus ? q => onSetStatus(q.id, 'onaylandi') : undefined}
              onTomorrow={onPatchQuote ? q => onPatchQuote(q.id, { followUpAt: plusDays(1) }) : undefined} />
          )],
          feed.length > 0 && vis('feed') && ['feed', (
            <Card className="order-6 md:col-span-2" title="Son İşlemler" icon={History} right={canQuotes ? <SeeAll onClick={() => openQuotes({ status: 'all' })} /> : undefined}>
              <ul className="px-2 sm:px-3 pb-3 divide-y divide-[#E2EAF3]">
                {feed.map(f => {
                  const [Icon, tone, label] = f.kind === 'q' ? [FileText, 'bg-[#F1F6FC] text-[#006DBB]', ''] : f.kind === 'c' ? [ArrowDownLeft, 'bg-[#E6F7F4] text-[#008F79]', ''] : [Receipt, 'bg-[#EEF3F8] text-[#173F73]', ''];
                  const st = f.q ? STATUS_BADGE[viewStatus(f.q)] : null;
                  return (
                    <li key={f.id}>
                      <button onClick={() => (f.q ? onOpenQuote(f.q) : onOpen(f.kind === 'c' ? 'collections' : 'expenses'))} className="w-full flex items-center gap-3 px-2 py-2.5 text-left rounded-xl hover:bg-[#F1F6FC]">
                        <span className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${tone}`}><Icon className="w-5 h-5" />{label}</span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-[14px] font-bold text-[#17365D] truncate">{f.title}</span>
                          <span className="block text-[12px] text-[#5E7491] truncate">{f.sub} · <b className={f.kind === 'c' ? 'text-[#008F79]' : f.kind === 'e' ? 'text-[#173F73]' : 'text-[#17365D]'}>{f.kind === 'e' ? '−' : ''}{lira(f.amount)}</b></span>
                        </span>
                        <span className="flex flex-col items-end gap-1 shrink-0">
                          <span className="text-[12px] text-[#5E7491] tabular-nums">{f.day.slice(8, 10)}.{f.day.slice(5, 7)}.{f.day.slice(0, 4)}</span>
                          {st && <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${st[1]}`}>{st[0]}</span>}
                        </span>
                        <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )],
        ] as (false | null | undefined | '' | 0 | [string, React.ReactNode])[]).filter(Boolean) as [string, React.ReactNode][];
        const sideCards = ([
          hasInbox && vis('inbox') && ['inbox', (
            <TodoList className="order-1 md:col-span-2 lg:col-span-1" tone="sky" icon={Inbox} title="Gelen işler" n={myRequests.length + reviewQuotes.length}>
              {myRequests.slice(0, 4).map(r => (
                <TodoRow key={r.id} onClick={() => onOpenRequest?.(r.id)} tag="Talep" title={r.customerName} sub={r.note} />
              ))}
              {reviewQuotes.slice(0, 4).map(q => (
                <TodoRow key={q.id} onClick={() => (onShowQuote || onOpenQuote)(q)} tag="Kontrol" title={q.customerName} sub={`${quoteNo(q)} · ${lira(quoteTry(q, rates))}`} />
              ))}
            </TodoList>
          )],
          launcher?.draft && vis('d-today') && ['d-today', <div className="order-1 md:col-span-2 lg:col-span-1"><TodayCard quotes={quotes} collections={collections} rates={rates} /></div>],
          launcher?.draft && vis('d-tasks') && ['d-tasks', <div className="order-1 md:col-span-2 lg:col-span-1"><MyTasksCard notes={launcher.draft.notes} meId={launcher.draft.meId} onOpen={() => onOpen('notes')} /></div>],
          launcher?.draft && vis('d-order') && canQuotes && ['d-order', <div className="order-1 md:col-span-2 lg:col-span-1"><OrderWaitingCard quotes={quotes} rates={rates} onOpen={onShowQuote || onOpenQuote} /></div>],
          launcher?.draft && vis('d-checks') && canMoney && ['d-checks', <div className="order-1 md:col-span-2 lg:col-span-1"><DueChecksCard collections={collections} onOpen={() => onOpen('collections')} /></div>],
          launcher?.draft && vis('d-quiet') && canQuotes && ['d-quiet', <div className="order-4 md:col-span-2 lg:col-span-1"><QuietCustomersCard quotes={quotes} customers={customers} rates={rates} onOpen={n => onOpenCustomer?.(n)} /></div>],
          launcher?.draft && vis('d-rates') && ['d-rates', <div className="order-4 md:col-span-2"><RatesCard rates={rates} /></div>],
          launcher && notifs.length > 0 && vis('notif') && ['notif', (
            <NotifCard className="order-1 md:col-span-2 lg:col-span-1" items={notifs} onAll={() => launcher.onOpenNotifs?.()} />
          )],
          purchases && purchases.some(isOpenPo) && vis('po') && ['po', (
            <PurchaseCard className="order-1 md:col-span-2 lg:col-span-1" orders={purchases} meId={meId}
              onOpen={id => onOpenPurchase?.(id)} onAll={() => onOpen('purchases')} />
          )],
          (canQuotes || canMoney) && !isYear && vis('target') && ['target', (
            <Card className="order-4" title={canMoney ? 'Aylık Hedef' : 'Satış Hedefi'} icon={Target} right={<span className="text-xs font-bold text-[#006DBB]">{isCurrent ? 'Bu Ay' : AY_UZUN[period.m]}</span>}>
              <TargetCard cur={s.cur} canQuotes={canQuotes} canMoney={canMoney} day={isCurrent ? now.getDate() : s.dim} dim={s.dim} forecast={isCurrent && canQuotes ? forecast : undefined} />
            </Card>
          )],
          (canQuotes || canMoney || (showBalances && money3.debtors.length > 0)) && vis('money') && ['money', (
            <div className={`order-5 min-w-0 flex ${isYear ? 'md:col-span-2 lg:col-span-1' : ''}`}>
              <MoneyCard data={money3} canQuotes={canQuotes} canMoney={canMoney} periodTitle={title}
                onOpenCustomer={onOpenCustomer} onAllDebtors={() => onOpen('customers')} onAllPaid={() => onOpen('collections')} />
            </div>
          )],
        ] as (false | null | undefined | '' | 0 | [string, React.ReactNode])[]).filter(Boolean) as [string, React.ReactNode][];
        const c = launcher?.draft ? { quotes, collections, customers, rates, d: { ...launcher.draft, target: targets.sales }, onOpen: (w: string) => onOpen(w as Tab) } : null;
        const draftCards = (c ? [
          vis('d-dayend') && c.d.onDayReport && ['d-dayend', <DayReportCard {...c} />],
          vis('d-todo') && ['d-todo', <SmartTodoCard {...c} />],
          vis('d-week') && ['d-week', <WeekStripCard {...c} />],
          vis('d-pipe') && canQuotes && ['d-pipe', <PipelineCard {...c} open={{ onRequest: onOpenRequest, onQuote: onOpenQuoteOver || onShowQuote || onOpenQuote, onPurchase: onOpenPurchase }} />],
          vis('d-likely') && canQuotes && ['d-likely', <LikelyWinsCard {...c} />],
          vis('d-coach') && canQuotes && ['d-coach', <TargetCoachCard {...c} />],
          vis('d-expected') && canMoney && ['d-expected', <ExpectedPaymentsCard {...c} />],
          vis('d-debtors') && showBalances && ['d-debtors', <OverdueDebtorsCard {...c} />],
          vis('d-late') && purchases && ['d-late', <LateForCustomerCard {...c} />],
          vis('d-reqspeed') && canQuotes && ['d-reqspeed', <RequestSpeedCard {...c} />],
        ] : []).filter(Boolean) as [string, React.ReactNode][];
        const frag = (list: [string, React.ReactNode][]) => list.map(([k, n]) => <React.Fragment key={k}>{n}</React.Fragment>);
        if (wide) return (
          <BalancedCols fixed={frag(fixedCards)} hasFixed={fixedCards.length > 0} pool={[...sideCards, ...draftCards]}
            ver={`${quotes.length}.${collections.length}.${purchases?.length || 0}.${notifs.length}.${period.kind}${period.y}${period.m}.${chart}`} />
        );
        return <>
          <div className="relative flex flex-col gap-4 sm:gap-5">{frag(fixedCards)}{frag(sideCards)}</div>
          {draftCards.length > 0 && <div className="flex flex-col gap-4 sm:gap-5 mt-4 sm:mt-5">{frag(draftCards)}</div>}
        </>;
      })()}
      {/* Uygulamalar her zaman kartların altında */}
      {launcher && <div className="mt-4"><AppsSection all={launcher.apps} apps={launcher.apps.filter(a => !hiddenA.includes(a.id))} onHide={id => saveA([...hiddenA, id])} onOpen={launcher.onOpenApp} /></div>}
      {launcher && <EditHomeButton onClick={() => setHomeModal('edit')} />}
      {launcher && userEmail && <div className="mt-4"><MobileTools onSignOut={onSignOut} userEmail={userEmail} /></div>}
      {homeModal === 'edit' && launcher && <EditHomeModal widgets={widgetDefs} hiddenW={hiddenW} onW={saveW} apps={launcher.apps} hiddenA={hiddenA} onA={saveA} onClose={() => setHomeModal(null)} />}
    </div>
  );
};

/** Geniş ekran (lg+) ana sayfa gövdesi. Kartlar ölçülen yüksekliğe göre o an en kısa sütuna konur, böylece bir sütun
 *  biterken öteki uzayıp boşluk kalmaz. Sütun sayısı kart sayısına göre: sol ana kartlar (satış, karar, son işlemler) varsa
 *  geniş + dar iki sütun (başka kart yoksa ana kartlar tam genişlik); yoksa eşit sütunlar: 1 kart tam genişlik, 2 kart yarım
 *  yarım, 3+ kart xl'de 3, lg'de 2 sütun. Yükseklik yalnız kart listesi, genişlik ya da veri değişince bir kez ölçülür
 *  (yerleşim değişince tekrar ölçülmez; titreme olmaz). */
const BalancedCols: React.FC<{ fixed: React.ReactNode; hasFixed: boolean; pool: [string, React.ReactNode][]; ver: string }> = ({ fixed, hasFixed, pool, ver }) => {
  const xl = useWide('xl');
  const ref = useRef<HTMLDivElement>(null);
  const n = hasFixed ? (pool.length ? 2 : 1) : Math.max(1, Math.min(pool.length, xl ? 3 : 2));
  const [place, setPlace] = useState<Record<string, number>>({});
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.round(el.clientWidth / 40)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const sig = `${pool.map(p => p[0]).join(',')}|${w}|${n}|${ver}`;
  const done = useRef('');
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !w || done.current === sig) return;
    done.current = sig;
    const GAP = 20;
    const hOf = (sel: string) => (el.querySelector(sel) as HTMLElement | null)?.offsetHeight || 0;
    const tot = Array.from({ length: n }, (_, c) => (c === 0 && hasFixed ? hOf('[data-bk-fixed]') : 0));
    const next: Record<string, number> = {};
    pool.forEach(([k], idx) => {
      const h = hOf(`[data-bk="${k}"]`);
      if (!h) { next[k] = hasFixed ? n - 1 : idx % n; return; }
      // Eşitlikte: ana kartlar varsa sağ sütun, yoksa soldaki sütun
      let best = hasFixed ? n - 1 : 0;
      for (let c = 0; c < n; c++) if (tot[c] < tot[best]) best = c;
      tot[best] += (tot[best] ? GAP : 0) + h;
      next[k] = best;
    });
    setPlace(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  });
  const colOf = (k: string, idx: number) => Math.min(n - 1, place[k] ?? (hasFixed ? n - 1 : idx % n));

  const tmpl = hasFixed
    ? (n === 1 ? 'grid-cols-1' : 'grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]')
    : n === 3 ? 'grid-cols-3' : n === 2 ? 'grid-cols-2' : 'grid-cols-1';
  // Sütun başına tek kart düşüyorsa kartlar aynı boyda (kısa kartın altı boş kalmasın)
  const even = !hasFixed && pool.length <= n;
  // Kart bazen bir div içinde (sıra sınıfı için): o div de esner, kart onu doldurur
  const cell = ([k, node]: [string, React.ReactNode]) => (
    <div key={k} data-bk={k} className={`min-w-0 flex flex-col [&>*]:flex-1 empty:hidden ${even ? '[&>div]:flex [&>div]:flex-col [&>div>*]:flex-1' : ''}`}>{node}</div>
  );
  return (
    <div ref={ref} className={`relative grid gap-5 ${even ? 'items-stretch' : 'items-start'} ${tmpl}`}>
      {Array.from({ length: n }, (_, c) => (
        <div key={c} className={`flex flex-col gap-5 min-w-0 ${even ? '[&>[data-bk]]:flex-1' : ''}`}>
          {c === 0 && hasFixed && <div data-bk-fixed className="flex flex-col gap-5 min-w-0">{fixed}</div>}
          {pool.filter(([k], idx) => colOf(k, idx) === c).map(cell)}
        </div>
      ))}
    </div>
  );
};

type Activity = { from: string; teklif: number; onay: number };

/** Bugün/Bu hafta onaylanan teklifler (onay tarihine göre): ana sayfada geniş pencere; satıra dokununca teklif penceresi üstte açılır, "Teklifler'de aç" sayfaya götürür */
const ApprovedModal: React.FC<{ label: string; from: string; to: string; quotes: Quote[]; value: (q: Quote) => number; onClose: () => void; onOpenQuote?: (q: Quote) => void; onOpenAll: () => void }> = ({ label, from, to, quotes, value, onClose, onOpenQuote, onOpenAll }) => {
  const list = useMemo(() => quotes
    .filter(q => { if (q.status !== 'onaylandi') return false; const d = dayOf(q.approvedAt || q.updatedAt); return d >= from && d <= to; })
    .sort((a, b) => (b.approvedAt || b.updatedAt || '').localeCompare(a.approvedAt || a.updatedAt || '')), [quotes, from, to]);
  const total = list.reduce((t, q) => t + value(q), 0);
  const dt = (v?: string | null) => v ? dayOf(v).split('-').reverse().join('.') : '—';
  const money = (v: number) => `${trNum(v, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-[#F1F6FC] w-full sm:max-w-4xl rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-4 sm:px-6 py-4 pt-safe-4 sm:pt-4 bg-gradient-to-br from-[#173F73] to-[#204D84] text-white flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <h3 className="font-black text-lg tracking-tight">{label} onaylanan teklifler</h3>
            <p className="text-xs text-sky-200/80">Onay tarihine göre · {list.length} teklif · {money(total)} KDV dahil</p>
          </div>
          <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0" aria-label="Kapat"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-3 sm:p-5">
          {list.length === 0 ? <p className="p-4 text-sm text-[#5E7491]">Bu aralıkta onaylanan teklif yok.</p> : (
            <div className="bg-white rounded-2xl border border-[#DCEBF8] divide-y divide-slate-100 overflow-hidden">
              {list.map(q => (
                <button key={q.id} type="button" onClick={onOpenQuote ? () => onOpenQuote(q) : undefined}
                  className="w-full text-left px-3 sm:px-4 py-3 flex items-center gap-3 hover:bg-[#F5FAFE]">
                  <span className="w-20 shrink-0">
                    <b className="block text-sm text-[#0F2D57] tabular-nums">{quoteNo(q)}</b>
                    <span className="block text-[11px] text-slate-500 tabular-nums">{dt(q.createdAt)}</span>
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-bold text-[#17365D] break-words">{q.customerName}</span>
                    <span className="block text-[11px] text-[#008A4E] font-semibold">Onay: {dt(q.approvedAt || q.updatedAt)}{q.city ? <span className="text-slate-500 font-normal"> · {q.city}</span> : null}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <b className="block text-sm text-[#0F2D57] tabular-nums">{money(value(q))}</b>
                    {q.paymentTerm && <span className="block text-[11px] text-slate-500">{q.paymentTerm}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="px-3 sm:px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-[#DCEBF8] bg-white flex justify-end">
          <button type="button" onClick={onOpenAll} className="inline-flex items-center gap-1.5 px-4 h-10 rounded-xl bg-[#006DBB] text-white text-sm font-bold">
            Teklifler'de aç <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

/** Bugün/Bu hafta kutusundaki "N onay": dokununca Teklifler onay tarihine göre süzülü açılır (kutunun geri kalanı teklif tarihine göre) */
const OnayLink: React.FC<{ n: number; onClick?: () => void }> = ({ n, onClick }) => (
  <b role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined}
    onClick={onClick ? e => { e.stopPropagation(); onClick(); } : undefined}
    onKeyDown={onClick ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onClick(); } } : undefined}
    className={`${n ? 'text-[#008A4E]' : 'text-slate-500'} ${onClick ? 'underline decoration-dotted underline-offset-2 cursor-pointer' : ''}`}>{n} onay</b>
);

/** Dönem kartı: büyük satış rakamı + değişim, sağda Bugün / Bu hafta; ortada satış oranı / hedef / ay sonu tahmini; altta verilen teklif / tahsilat / harcama */
const PeriodCard: React.FC<{
  className?: string; title: string; isYear: boolean; cur: Month; prev: Month; spark: Month[]; conv: number;
  canQuotes: boolean; canMoney: boolean; canExp: boolean; forecast?: { total: number };
  activity?: { today: Activity; week: Activity }; onOpenRange: (from: string, to: string) => void; onOpenApproved?: (label: string, from: string, to: string) => void; today: string;
  onOpenSales: () => void; onOpenQuotes: () => void; onOpenCollections: () => void; onOpenExpenses: () => void;
}> = ({ className = '', title, isYear, cur, prev, conv, canQuotes, canMoney, canExp, forecast, activity, onOpenRange, onOpenApproved, today, onOpenSales, onOpenQuotes, onOpenCollections, onOpenExpenses }) => {
  const [targets] = useSetting<Targets>('targets', { sales: 0, collection: 0 });
  const vs = isYear ? 'geçen yıla göre' : 'geçen aya göre';
  const big = canQuotes
    ? { label: 'Satış (onaylanan)', value: cur.onay, prev: prev.onay, sub: `${cur.onayAdet} teklif`, on: onOpenSales }
    : { label: 'Tahsilat', value: cur.tahsilat, prev: prev.tahsilat, sub: '', on: onOpenCollections };
  const minis = [
    canQuotes && { label: 'Verilen teklif', icon: Layers, value: cur.teklif, prev: prev.teklif, sub: `${cur.adet} adet`, on: onOpenQuotes },
    canQuotes && canMoney && { label: 'Tahsilat', icon: Wallet, value: cur.tahsilat, prev: prev.tahsilat, on: onOpenCollections },
    // Harcamanın artması olumlu sayılmaz (lower: düşüş yeşil)
    canExp && { label: 'Harcama', icon: Coins, value: cur.harcama, prev: prev.harcama, on: onOpenExpenses, lower: true },
  ].filter(Boolean) as { label: string; icon: React.ElementType; value: number; prev: number; sub?: string; on: () => void; lower?: boolean }[];
  const tPct = targets.sales && canQuotes ? Math.round((cur.onay / targets.sales) * 100) : 0;
  const cols = (n: number) => (n === 3 ? 'grid-cols-3' : n === 2 ? 'grid-cols-2' : 'grid-cols-1');
  const stats = (canQuotes ? [
    conv > 0 && { label: 'Satış oranı', icon: Percent, value: `%${conv}`, tone: 'text-[#173F73]', box: 'bg-[#EAF4FC] text-[#006DBB]' },
    tPct > 0 && { label: 'Hedef', icon: Target, value: `%${tPct}`, tone: 'text-[#008A4E]', box: 'bg-[#E7F7EE] text-[#00A35C]' },
    forecast && forecast.total > 0 && { label: 'Ay sonu tahmini', icon: TrendingUp, value: trNum(Math.round(forecast.total)), tone: 'text-[#0A6FD0]', box: 'bg-[#EAF4FC] text-[#006DBB]' },
  ] : []).filter(Boolean) as { label: string; icon: React.ElementType; value: string; tone: string; box: string }[];
  const focus = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#009FE3]/60';
  return (
    <section className={`relative bg-white rounded-[24px] border border-[#D9E9F7] shadow-[0_18px_40px_-28px_rgba(0,109,187,0.55)] min-w-0 overflow-hidden text-slate-900 ${className}`}>
      {/* Üst bölüm: satış tutarı + Bugün / Bu hafta; arkada yalnız süs amaçlı açık mavi dalga ve yükselen sütunlar */}
      <div className="relative">
        <PeriodArt />
        <div className="relative flex flex-col lg:flex-row lg:items-center gap-2 sm:gap-3 lg:gap-4 px-4 sm:px-6 lg:px-7 pt-3 sm:pt-5 lg:pt-6 pb-2.5 sm:pb-4 lg:pb-5 [@media(min-width:768px)_and_(max-height:950px)]:pt-3.5 [@media(min-width:768px)_and_(max-height:950px)]:pb-3">
          <button onClick={big.on} className={`group flex-1 min-w-0 flex items-stretch gap-3 sm:gap-4 text-left rounded-2xl transition-colors ${focus}`}>
            <span aria-hidden className="w-1 shrink-0 rounded-full bg-gradient-to-b from-[#0A6FD0] to-[#009FE3]" />
            <span className="min-w-0 flex-1 py-0.5">
              <span className="flex items-center gap-2 text-[13px] sm:text-[15px] font-semibold text-[#17365D] min-w-0">
                <span className="truncate">{big.label}</span>
              </span>
              <span className="block mt-1 sm:mt-2 text-[26px] sm:text-[38px] lg:text-[46px] [@media(min-width:768px)_and_(max-height:950px)]:text-[34px] leading-none font-black tracking-tight text-[#0F2D57] tabular-nums truncate group-hover:text-[#0A4C93] transition-colors">{lira(big.value)}</span>
              <span className="mt-1 sm:mt-2.5 flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs sm:text-sm text-[#5E7491]">
                <Change cur={big.value} prev={big.prev} />{big.sub && <span>{big.sub} ·</span>}<span>{vs}</span>
              </span>
            </span>
          </button>
          {activity && (
            <div className="grid grid-cols-2 gap-1.5 sm:gap-3 lg:w-[340px] shrink-0">
              {([['Bugün', activity.today], ['Bu hafta', activity.week]] as const).map(([l, a]) => (
                <button key={l} onClick={() => onOpenRange(a.from, today)}
                  className={`min-w-0 flex items-center lg:items-start gap-2 lg:gap-3 rounded-xl lg:rounded-2xl bg-gradient-to-br from-white to-[#F1F8FE] border border-[#DCEBF8] shadow-[0_10px_24px_-20px_rgba(0,109,187,0.7)] px-2 py-1.5 sm:py-2 sm:px-3.5 lg:px-4 lg:py-3.5 text-left transition hover:border-[#B9DAF4] hover:shadow-[0_12px_26px_-18px_rgba(0,109,187,0.7)] ${focus}`}>
                  <CalendarDays className="hidden sm:block w-4 h-4 lg:w-5 lg:h-5 lg:mt-0.5 text-[#006DBB] shrink-0" />
                  {/* Telefon/tablet: tek satır "Bugün 2 teklif · 1 onay" */}
                  <span className="lg:hidden min-w-0 flex items-baseline gap-x-1 text-[11px] max-[379px]:text-[10.5px] sm:text-xs text-[#5E7491] whitespace-nowrap overflow-hidden">
                    <b className="text-[11px] sm:text-[11px] sm:uppercase sm:tracking-wide text-[#17365D]">{l}</b>
                    <b className="text-[13px] sm:text-lg font-black text-[#0F2D57] tabular-nums leading-none">{a.teklif}</b>
                    <span className="truncate">teklif · <OnayLink n={a.onay} onClick={onOpenApproved ? () => onOpenApproved(l, a.from, today) : undefined} /></span>
                  </span>
                  <span className="hidden lg:block min-w-0">
                    <span className="block text-[11px] font-bold uppercase tracking-wide text-[#17365D]">{l}</span>
                    <span className="block text-[28px] font-black text-[#0F2D57] tabular-nums leading-tight">{a.teklif}</span>
                    <span className="block text-xs text-[#5E7491] truncate">teklif · <OnayLink n={a.onay} onClick={onOpenApproved ? () => onOpenApproved(l, a.from, today) : undefined} /></span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {/* Orta bölüm: satış oranı / hedef / ay sonu tahmini — her ekranda tek satır (telefon/tablette simgesiz, sıkı) */}
      {stats.length > 0 && (
        <div className={`relative grid border-t border-[#E6EFF8] py-2 sm:py-3 lg:py-4 lg:px-2 ${cols(stats.length)}`}>
          {stats.map((m, i) => (
            <div key={m.label} className={`flex items-center gap-3 min-w-0 px-2.5 sm:px-5 ${i ? 'border-l border-[#E6EFF8]' : ''}`}>
              <span className={`hidden lg:flex w-12 h-12 rounded-2xl items-center justify-center shrink-0 ${m.box}`}><m.icon className="w-6 h-6" /></span>
              <span className="min-w-0">
                <span className="block text-[11px] sm:text-[13px] lg:text-sm font-semibold text-[#5E7491] truncate">{m.label}</span>
                <span className={`block text-[14px] min-[400px]:text-[15px] sm:text-xl lg:text-2xl font-black tabular-nums leading-tight truncate ${m.tone}`}>{m.value}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      {/* Alt bölüm: finansal özet — her ekranda tek satır, açık zeminli iç kutu */}
      {minis.length > 0 && (
        <div className="max-sm:border-t max-sm:border-[#E6EFF8] sm:px-3 sm:pb-3">
          <div className={`grid ${cols(minis.length)} sm:rounded-2xl lg:rounded-[20px] sm:bg-[#F6FAFE] sm:border sm:border-[#E4EEF8] overflow-hidden`}>
            {minis.map((m, i) => (
              <button key={m.label} onClick={m.on}
                className={`flex items-center gap-3 text-left px-2.5 sm:px-4 lg:px-5 py-2 sm:py-3 lg:py-4 min-w-0 transition-colors hover:bg-[#EDF5FD] ${focus} ${i ? 'border-l border-[#E4EEF8]' : ''}`}>
                <span className="hidden lg:flex w-12 h-12 rounded-2xl bg-white border border-[#E1EDF8] text-[#006DBB] items-center justify-center shrink-0 shadow-sm"><m.icon className="w-6 h-6" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] sm:text-[13px] lg:text-sm font-semibold text-[#5E7491] truncate">{m.label}</span>
                  <span className="block text-[13px] min-[380px]:text-[14px] sm:text-xl lg:text-2xl font-black text-[#0F2D57] tabular-nums leading-tight truncate">{trNum(Math.round(m.value))}<span className="hidden sm:inline text-sm font-bold text-[#5E7491]"> TL</span></span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[11px] sm:text-xs text-[#5E7491] min-w-0"><Change cur={m.value} prev={m.prev} lowerIsBetter={m.lower} />{m.sub && <span className="hidden sm:inline truncate">· {m.sub}</span>}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};

/** Dönem kartının üst bölümündeki süs: açık mavi dalga + yükselen sütunlar görseli (veri değil, yalnız görsel).
 *  Bilgisayarda görselin sağ ucu Bugün/Bu hafta kutularının soluna gelir, arkalarında dalga devam eder; telefon/tablette sağa yaslı, soluk. */
const PeriodArt: React.FC = () => (
  <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
    <div className="absolute inset-0 bg-gradient-to-r from-transparent via-transparent to-[#EAF5FD]" />
    <picture>
      <source media="(min-width: 1024px)" srcSet="/home-sales-art.webp" />
      <img src="/home-sales-art-sm.webp" alt="" draggable={false} decoding="async"
        className="absolute inset-y-0 right-0 h-full w-full object-cover object-right-bottom opacity-60 sm:opacity-75 lg:opacity-100 lg:w-auto lg:max-w-none lg:right-[330px] lg:top-auto lg:h-[86%] xl:h-full [mask-image:linear-gradient(to_right,transparent,#000_38%,#000_90%,transparent)] xl:[mask-image:linear-gradient(to_right,transparent,#000_20%,#000_90%,transparent)] max-lg:[mask-image:linear-gradient(to_right,transparent,#000_35%)]" />
    </picture>
  </div>
);

/** Karar bekleyen teklifler: önce bugün aranacaklar, sonra süresi dolanlar, sonra en yeniler; satırdan Onayla / Yarın ara */
const DecisionList: React.FC<{
  className?: string; pending: Quote[]; rates: ReturnType<typeof useRates>;
  onOpen: (q: Quote) => void; onAll: (status: string) => void;
  onApprove?: (q: Quote) => void; onTomorrow?: (q: Quote) => void;
}> = ({ className = '', pending, rates, onOpen, onAll, onApprove, onTomorrow }) => {
  const today = localDay();
  type K = 'all' | 'calls' | 'expiring';
  const calls = pending.filter(q => followDue(q, today));
  const exp = pending.filter(q => isExpiring(q, today));
  const tabs = ([['all', 'Bekleyen', pending.length], ['calls', 'Bugün ara', calls.length], ['expiring', 'Süresi dolan', exp.length]] as [K, string, number][]).filter(x => x[0] === 'all' || x[2] > 0);
  const [tab, setTab] = useState<K>('all');
  const [ask, setAsk] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const list = (tab === 'calls' ? calls : tab === 'expiring' ? exp : pending).slice(0, 6);
  const SHOW_ALL: Record<K, string> = { all: 'aktif', calls: 'takip', expiring: 'expiring' };
  return (
    <section className={`bg-white rounded-3xl border border-[#E2EAF3] shadow-[0_12px_30px_-24px_rgba(18,52,91,0.45)] min-w-0 overflow-hidden ${className}`}>
      <header className="px-4 sm:px-5 pt-4 pb-2 flex items-center gap-2.5">
        <span className="w-9 h-9 rounded-2xl bg-[#F1F6FC] text-[#006DBB] flex items-center justify-center shrink-0"><BellRing className="w-5 h-5" /></span>
        <span className="flex-1 min-w-0">
          <h2 className="text-base font-black text-[#173F73] truncate">Takip · karar bekleyenler</h2>
          <p className="text-[11px] text-[#5E7491] truncate">Onayla ya da yarın aramak üzere ertele</p>
        </span>
        <button onClick={() => onAll(SHOW_ALL[tab])} className="text-[13px] font-bold text-[#006DBB] shrink-0">Tümü ({tab === 'calls' ? calls.length : tab === 'expiring' ? exp.length : pending.length})</button>
      </header>
      {tabs.length > 1 && (
        <div className="px-4 sm:px-5 pb-2 flex gap-1.5 max-[400px]:gap-1 overflow-x-auto no-scrollbar" role="tablist">
          {tabs.map(([k, l, n]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`shrink-0 h-9 px-3.5 max-[400px]:px-2.5 rounded-full text-xs max-[400px]:text-[11.5px] font-bold border ${tab === k ? 'bg-[#173F73] border-[#173F73] text-white' : 'bg-white border-[#E2EAF3] text-slate-600'}`}>
              {l} <span className={tab === k ? 'text-sky-200' : 'text-slate-400'}>{n}</span>
            </button>
          ))}
        </div>
      )}
      {list.length === 0 && <p className="px-5 pb-5 text-sm text-[#5E7491]">Karar bekleyen teklif yok.</p>}
      <ul className="@container px-2 sm:px-3 pb-2 divide-y divide-[#E2EAF3]">
        {list.map((q, i) => {
          const age = quoteAgeInDays(q);
          const due = followDue(q, today);
          const d2e = daysToExpiry(q, today);
          const st = done[q.id];
          return (
            <li key={q.id} className={`${i >= 4 ? 'max-sm:hidden ' : ''}flex flex-col @xl:flex-row @xl:items-center gap-2 px-2 py-3`}>
              <button onClick={() => onOpen(q)} className="flex-1 min-w-0 flex items-center gap-3 text-left">
                <span className="w-10 h-10 rounded-2xl bg-slate-100 text-[#173F73] text-sm font-black flex items-center justify-center shrink-0">{(q.customerName || '?').trim().charAt(0).toLocaleUpperCase('tr')}</span>
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-[14px] font-bold text-[#17365D] break-words leading-snug">{q.customerName}</span>
                    {due && <span className="shrink-0 text-[11px] font-black px-1.5 py-0.5 rounded-md bg-[#E6F7F4] text-[#008F79]">Bugün ara</span>}
                    {!due && d2e !== null && d2e <= 3 && <span className="shrink-0 text-[11px] font-black px-1.5 py-0.5 rounded-md bg-[#EEF3F8] text-[#173F73]">{d2e < 0 ? 'Süre doldu' : `Süre ${d2e} gün`}</span>}
                  </span>
                  <span className="block text-[12px] text-[#5E7491] tabular-nums truncate">{quoteNo(q)} · {age === 0 ? 'bugün' : `${age} gün önce`} · <b className="text-slate-700">{lira(quoteTry(q, rates))}</b></span>
                </span>
              </button>
              {st ? (
                <span className="@xl:w-[208px] h-10 flex items-center justify-center rounded-xl bg-[#E6F7F4] text-[#008F79] text-xs font-bold"><Check className="w-4 h-4 mr-1" />{st}</span>
              ) : (onApprove || onTomorrow) && (
                <span className="flex gap-2 @xl:w-[208px] shrink-0">
                  {onTomorrow && (
                    <button onClick={() => { onTomorrow(q); setDone(x => ({ ...x, [q.id]: 'Yarın aranacak' })); }}
                      className="flex-1 h-10 rounded-xl border border-[#E2EAF3] text-xs font-bold text-slate-700 hover:bg-[#F1F6FC] flex items-center justify-center gap-1"><Phone className="w-3.5 h-3.5" />Yarın ara</button>
                  )}
                  {onApprove && (ask === q.id ? (
                    <button onClick={() => { onApprove(q); setAsk(null); setDone(x => ({ ...x, [q.id]: 'Onaylandı' })); }}
                      className="flex-1 h-10 rounded-xl bg-[#00B49A] hover:bg-[#008F79] text-white text-xs font-black">Evet, onayla</button>
                  ) : (
                    <button onClick={() => setAsk(q.id)}
                      className="flex-1 h-10 rounded-xl bg-[#E6F7F4] text-[#008F79] hover:bg-[#D2F1EB] text-xs font-bold flex items-center justify-center gap-1"><Check className="w-3.5 h-3.5" />Onayla</button>
                  ))}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};

const TONES = {
  emerald: { icon: 'bg-[#E6F7F4] text-[#00B49A]', n: 'bg-[#00B49A]', arrow: 'text-[#00B49A]' },
  sky: { icon: 'bg-[#F1F6FC] text-[#006DBB]', n: 'bg-[#006DBB]', arrow: 'text-[#006DBB]' },
};
const TodoCtx = React.createContext<keyof typeof TONES>('sky');

/** Satın Alma özeti: termin sayıları (Gecikti / Bugün / Bu hafta / Yolda) + en acil 5 sipariş */
const PO_TONE = {
  late: { tile: 'bg-[#FDECEC] text-[#B42318]', chip: 'bg-[#FDECEC] text-[#B42318]' },
  today: { tile: 'bg-[#FFF4E0] text-[#B45309]', chip: 'bg-[#FFF4E0] text-[#B45309]' },
  week: { tile: 'bg-[#F1F6FC] text-[#006DBB]', chip: 'bg-[#F1F6FC] text-[#006DBB]' },
  later: { tile: 'bg-slate-50 text-slate-600', chip: 'bg-slate-100 text-slate-600' },
  confirm: { tile: 'bg-indigo-50 text-indigo-700', chip: 'bg-indigo-50 text-indigo-700' },
};
const poLeft = (d: number | null) => d == null ? 'Termin yok' : d < 0 ? `${-d} gün gecikti` : d === 0 ? 'Bugün' : d === 1 ? 'Yarın' : `${d} gün kaldı`;
const PurchaseCard: React.FC<{ className?: string; orders: PurchaseOrder[]; meId?: string; onOpen: (id: string) => void; onAll: () => void }> = ({ className = '', orders, meId, onOpen, onAll }) => {
  const today = todayIso();
  const open = useMemo(() => orders.filter(isOpenPo), [orders]);
  const n = { late: 0, today: 0, week: 0 };
  open.forEach(o => { const l = laneOf(o, today); if (l === 'late' || l === 'today' || l === 'week') n[l]++; });
  const top = open.filter(o => o.dueDate && (daysLeft(o.dueDate, today) ?? 99) <= 7)
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '')).slice(0, 5);
  const tiles: [keyof typeof n | 'all', string, number][] = [['late', 'Gecikti', n.late], ['today', 'Bugün', n.today], ['week', 'Bu hafta', n.week], ['all', 'Yolda', open.length]];
  return (
    <section className={`${className} @container bg-white rounded-3xl border border-[#E2EAF3] shadow-[0_12px_30px_-24px_rgba(18,52,91,0.45)] min-w-0 overflow-hidden`}>
      <header className="px-4 sm:px-5 pt-4 pb-2 flex items-center gap-2.5">
        <span className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 bg-[#F1F6FC] text-[#006DBB]"><Truck className="w-4.5 h-4.5" /></span>
        <h2 className="flex-1 min-w-0 text-[15px] leading-tight font-black text-[#173F73]">Satın Alma · Terminler</h2>
        <SeeAll onClick={onAll} />
      </header>
      <div className="grid grid-cols-4 gap-2 px-4 sm:px-5 pb-2">
        {tiles.map(([k, label, v]) => (
          <button key={k} onClick={onAll} className={`rounded-2xl px-2 py-2 text-left ${k === 'all' ? 'bg-slate-50 text-[#173F73]' : v ? PO_TONE[k].tile : 'bg-slate-50 text-slate-400'}`}>
            <span className="block text-[20px] leading-6 font-black tabular-nums">{v}</span>
            <span className="block text-[11px] font-bold truncate">{label}</span>
          </button>
        ))}
      </div>
      {top.length ? (
        <ul className="px-2 sm:px-3 pb-2">
          {top.map(o => {
            const d = daysLeft(o.dueDate, today);
            const qty = o.items.reduce((s, i) => s + (i.qty || 0), 0);
            const got = o.items.reduce((s, i) => s + Math.min(i.received || 0, i.qty || 0), 0);
            const mine = !!meId && (o.assignedTo || o.createdBy) === meId;
            return (
              <li key={o.id}>
                <button onClick={() => onOpen(o.id)} className="w-full flex items-center gap-3 px-2 py-2 text-left rounded-xl hover:bg-[#F1F6FC]">
                  <span className={`hidden @sm:block shrink-0 w-[86px] text-center text-[11px] font-black px-1.5 py-1 rounded-md ${PO_TONE[laneOf(o, today)].chip}`}>{poLeft(d)}</span>
                  <span className="flex-1 min-w-0">
                    {/* Dar kartta (tablet yatay sağ sütun) durum yazının üstüne iner, firma adı tam genişlik kalır */}
                    <span className={`@sm:hidden inline-block mb-0.5 text-[10px] font-black px-1.5 py-0.5 rounded ${PO_TONE[laneOf(o, today)].chip}`}>{poLeft(d)}</span>
                    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
                      <span className="text-[13px] font-semibold text-[#17365D] break-words leading-snug">{o.supplierName}</span>
                      {o.shipDirect && <span className="shrink-0 text-[10px] font-black px-1.5 py-0.5 rounded bg-violet-50 text-violet-700">Direkt</span>}
                      {mine && <span className="shrink-0 text-[10px] font-black px-1.5 py-0.5 rounded bg-[#E6F7F4] text-[#008F79]">Sende</span>}
                    </span>
                    <span className="block text-[11px] text-[#5E7491] break-words leading-snug">{o.customerName ? `→ ${o.customerName}` : 'Stok'}{qty ? ` · ${got}/${qty} geldi` : ''}</span>
                  </span>
                  {qty > 0 && <span className="hidden @sm:block w-12 h-1.5 rounded-full bg-slate-100 overflow-hidden shrink-0"><span className="block h-full bg-[#006DBB]" style={{ width: `${Math.round(progressOf(o) * 100)}%` }} /></span>}
                  <ArrowRight className="w-4 h-4 shrink-0 text-[#006DBB]" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-5 pb-4 pt-1 text-[13px] text-[#5E7491]">Bu hafta termini olan sipariş yok{open.length ? ` · ${open.length} sipariş yolda` : ''}.</p>
      )}
    </section>
  );
};

/** Yapılacaklar kartı (talepler / kontrol): başlık, adet rozeti, en çok 4 satır */
const TodoList: React.FC<{ className?: string; tone: keyof typeof TONES; icon: React.ElementType; title: string; n: number; children: React.ReactNode }> = ({ className = '', tone, icon: Icon, title, n, children }) => (
  <section className={`${className} bg-white rounded-3xl border border-[#E2EAF3] shadow-[0_12px_30px_-24px_rgba(18,52,91,0.45)] min-w-0 overflow-hidden`}>
    <header className="px-4 sm:px-5 pt-4 pb-2 flex items-center gap-2.5">
      <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${TONES[tone].icon}`}><Icon className="w-4.5 h-4.5" /></span>
      <h2 className="flex-1 min-w-0 truncate text-[15px] font-black text-[#173F73]">{title}</h2>
      <span className={`min-w-6 h-6 px-1.5 rounded-full text-white text-xs font-black flex items-center justify-center tabular-nums ${TONES[tone].n}`}>{n}</span>
    </header>
    <TodoCtx.Provider value={tone}><ul className="px-2 sm:px-3 pb-2">{children}</ul></TodoCtx.Provider>
  </section>
);
const TodoRow: React.FC<{ title: string; sub?: string; tag?: string; onClick: () => void }> = ({ title, sub, tag, onClick }) => {
  const tone = React.useContext(TodoCtx);
  return (
    <li>
      <button onClick={onClick} className="w-full flex items-center gap-3 px-2 py-2 text-left rounded-xl hover:bg-[#F1F6FC]">
        {tag && <span className="shrink-0 w-16 text-center text-[11px] font-black px-1.5 py-1 rounded-md bg-slate-100 text-slate-600">{tag}</span>}
        <span className="flex-1 min-w-0">
          <span className="block text-[13px] font-semibold text-[#17365D] truncate">{title}</span>
          {sub && <span className="block text-[11px] text-[#5E7491] truncate">{sub}</span>}
        </span>
        <ArrowRight className={`w-4 h-4 shrink-0 ${TONES[tone].arrow}`} />
      </button>
    </li>
  );
};

/** Para özeti: sekmeli tek liste — en çok alacağımız firmalar, en büyük bekleyen teklifler, dönemin en çok satılan ürünleri */
const MoneyCard: React.FC<{
  data: { debtors: { c: Customer; v: number }[]; paid: { name: string; v: number; n: number }[]; products: { name: string; v: number; n: number }[] };
  canQuotes: boolean; canMoney: boolean; periodTitle: string;
  onOpenCustomer?: (name: string) => void; onAllDebtors: () => void; onAllPaid: () => void;
}> = ({ data, canQuotes, canMoney, periodTitle, onOpenCustomer, onAllDebtors, onAllPaid }) => {
  type K = 'debt' | 'paid' | 'products';
  const tabs = ([['debt', 'Alacak', data.debtors.length], ['paid', 'Tahsilat', data.paid.length], ['products', 'Ürünler', data.products.length]] as [K, string, number][])
    .filter(([k]) => k === 'debt' ? data.debtors.length > 0 : k === 'paid' ? canMoney : canQuotes);
  const [pick, setPick] = useState<K | null>(null);
  const tab: K | undefined = tabs.find(x => x[0] === pick)?.[0] || tabs[0]?.[0];
  const SHOW = 5;
  const sum = (l: { v: number }[]) => l.reduce((t, x) => t + x.v, 0);
  const rowCls = 'w-full flex items-center gap-3 px-2 py-2 text-left rounded-xl hover:bg-[#F1F6FC]';
  const rank = (i: number) => <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 text-xs font-black flex items-center justify-center shrink-0">{i + 1}</span>;
  const val = (v: number) => <span className="text-[13px] font-black text-[#17365D] tabular-nums shrink-0">{lira(v)}</span>;
  const sub = 'block text-[11px] text-[#5E7491] truncate';
  const name = 'block text-[13px] font-semibold text-[#17365D] truncate';
  const head = (label: string, total: number, all?: () => void, n?: number) => (
    <div className="flex items-center justify-between gap-2 px-2 pt-1 pb-0.5">
      <p className="text-[11px] text-[#5E7491]">{label} <b className="text-[#17365D] tabular-nums">{lira(total)}</b></p>
      {all && n != null && n > SHOW && <button onClick={all} className="text-xs font-bold text-[#006DBB] shrink-0">Tümü ({n})</button>}
    </div>
  );
  return (
    <section className="flex-1 bg-white rounded-3xl border border-[#E2EAF3] shadow-[0_12px_30px_-24px_rgba(18,52,91,0.45)] min-w-0 overflow-hidden">
      <header className="px-4 sm:px-5 pt-4 pb-2">
        <h2 className="text-base font-black text-[#173F73] flex items-center gap-2"><Wallet className="w-5 h-5 text-[#006DBB]" />Para özeti</h2>
      </header>
      {tabs.length > 0 && (
        <div className="px-4 sm:px-5 pb-1 flex gap-1.5" role="tablist" aria-label="Para özeti">
          {tabs.map(([k, label, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setPick(k)}
              className={`flex-1 h-9 rounded-xl text-xs font-bold border ${tab === k ? 'bg-[#173F73] border-[#173F73] text-white' : 'bg-white border-[#E2EAF3] text-slate-600'}`}>
              {label} <span className={`tabular-nums ${tab === k ? 'text-sky-200' : 'text-[#5E7491]'}`}>{n}</span>
            </button>
          ))}
        </div>
      )}
      <div className="px-2 sm:px-3 pb-2 pt-1">
        {tab === 'debt' && (<>
          {head('Toplam alacak', sum(data.debtors), onAllDebtors, data.debtors.length)}
          {data.debtors.slice(0, SHOW).map(({ c, v }, i) => (
            <button key={c.id} onClick={() => onOpenCustomer?.(c.name)} className={rowCls}>
              {rank(i)}
              <span className="flex-1 min-w-0"><span className={name}>{c.name}</span><span className={sub}>{c.city || '—'}{c.mikroBalanceDate ? ` · Mikro ${c.mikroBalanceDate.split('-').reverse().join('.')}` : ''}</span></span>
              {val(v)}
            </button>
          ))}
        </>)}
        {tab === 'paid' && (<>
          {head(`${periodTitle} tahsilat`, sum(data.paid), onAllPaid, data.paid.length)}
          {data.paid.length === 0 && <p className="px-2 py-3 text-sm text-[#5E7491]">Bu dönemde tahsilat yok.</p>}
          {data.paid.slice(0, SHOW).map((p, i) => (
            <button key={p.name} onClick={() => onOpenCustomer?.(p.name)} className={rowCls}>
              {rank(i)}
              <span className="flex-1 min-w-0"><span className={name}>{p.name}</span><span className={sub}>{p.n} tahsilat</span></span>
              {val(p.v)}
            </button>
          ))}
        </>)}
        {tab === 'products' && (<>
          {head(`${periodTitle} onaylanan ürünler`, sum(data.products))}
          {data.products.length === 0 && <p className="px-2 py-3 text-sm text-[#5E7491]">Bu dönemde onaylanan ürün yok.</p>}
          {data.products.slice(0, SHOW).map((p, i) => (
            <div key={p.name} className={rowCls.replace('hover:bg-[#F1F6FC]', '')}>
              {rank(i)}
              <span className="flex-1 min-w-0"><span className={name}>{p.name}</span><span className={sub}>{p.n} teklif satırında</span></span>
              {val(p.v)}
            </div>
          ))}
        </>)}
      </div>
    </section>
  );
};

/** Teklif durumlarının payı (tutara göre) tek çubukta + dönüşüm oranı */
const StatusSplit: React.FC<{ st: Record<'onay' | 'bekleyen' | 'iptal', { count: number; value: number }>; conv: number; title: string; onPick: (status: string) => void }> = ({ st, conv, title, onPick }) => {
  const rows = [
    { key: 'onaylandi', label: 'Onaylanan', x: st.onay, c: 'bg-[#00B49A]' },
    { key: 'gonderildi', label: 'Bekleyen / Pasif', x: st.bekleyen, c: 'bg-[#009FE3]' },
    { key: 'iptal', label: 'İptal', x: st.iptal, c: 'bg-[#A9BBD0]' },
  ];
  const total = rows.reduce((a, r) => a + r.x.value, 0);
  return (
    <div className="mx-4 sm:mx-5 mb-4 p-3 sm:p-4 rounded-2xl bg-[#F1F6FC]">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold text-slate-600">{title} teklifleri</p>
        <p className="text-xs text-slate-600">Satış oranı <b className="text-sm font-black text-[#173F73]">%{conv}</b></p>
      </div>
      <div className="mt-2 h-2.5 rounded-full bg-slate-200 overflow-hidden flex">
        {rows.map(r => total > 0 && <span key={r.key} className={r.c} style={{ width: `${(r.x.value / total) * 100}%` }} />)}
      </div>
      <div className="mt-2.5 grid grid-cols-3 gap-2">
        {rows.map(r => (
          <button key={r.key} onClick={() => onPick(r.key)} className="text-left min-w-0 rounded-lg hover:bg-white px-1 py-0.5">
            <span className="flex items-center gap-1.5 text-[11px] text-[#5E7491]"><i className={`w-2 h-2 rounded-full ${r.c}`} />{r.label} · {r.x.count}</span>
            <span className="block text-[13px] sm:text-sm font-black text-[#173F73] tabular-nums truncate">{lira(r.x.value)}</span>
          </button>
        ))}
      </div>
    </div>
  );
};

/** Beyaz kart: simge + başlık, sağda isteğe bağlı bağlantı/sekme */
const Card: React.FC<{ title: React.ReactNode; icon?: React.ElementType; right?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ title, icon: Icon, right, className = '', children }) => (
  <section className={`bg-white rounded-3xl border border-[#E2EAF3] shadow-[0_12px_30px_-24px_rgba(18,52,91,0.45)] min-w-0 flex flex-col ${className}`}>
    <header className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 pt-4 pb-2.5">
      <h2 className="text-[15px] sm:text-base font-black text-[#173F73] flex items-center gap-2 min-w-0">{Icon && <Icon className="w-4.5 h-4.5 sm:w-5 sm:h-5 text-[#006DBB] shrink-0" />}<span className="truncate">{title}</span></h2>
      {right}
    </header>
    {children}
  </section>
);

const SeeAll: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button onClick={onClick} className="flex items-center gap-1 text-[13px] font-bold text-[#006DBB] hover:text-[#173F73] shrink-0"><span className="xl:hidden 2xl:inline">Tümünü Gör</span><span className="hidden xl:inline 2xl:hidden">Tümü</span> <ArrowRight className="w-4 h-4" /></button>
);

const Tabs: React.FC<{ value: string; items: [string, string][]; onChange: (k: string) => void }> = ({ value, items, onChange }) => (
  <div className="flex gap-1 sm:gap-1.5 shrink-0" role="tablist">
    {items.map(([k, l]) => (
      <button key={k} role="tab" aria-selected={value === k} onClick={() => onChange(k)}
        className={`px-2.5 sm:px-3.5 py-1.5 rounded-full text-xs sm:text-[13px] font-semibold transition ${value === k ? 'bg-[#006DBB] text-white shadow-[0_6px_14px_-6px_rgba(0,114,206,0.8)]' : 'bg-[#F1F6FC] text-[#17365D] hover:bg-[#E3EFFA]'}`}>{l}</button>
    ))}
  </div>
);

/** Önceki döneme (bu dönemse aynı günlerine kadar) göre değişim: %34 ↑ */
const Change: React.FC<{ cur: number; prev: number; lowerIsBetter?: boolean; dark?: boolean; pill?: boolean }> = ({ cur, prev, lowerIsBetter, dark, pill }) => {
  if (!prev) return <span className={`font-bold ${dark ? 'text-sky-200/60' : 'text-slate-500'}`}>–</span>;
  const pct = Math.round(((cur - prev) / prev) * 100);
  const up = pct >= 0;
  const Icon = up ? TrendingUp : TrendingDown;
  const good = lowerIsBetter ? !up : up;
  if (pill) return <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md font-black shrink-0 ${good ? 'bg-emerald-100/80 text-emerald-700' : 'bg-rose-100/80 text-rose-600'}`}>%{Math.abs(pct)} <Icon className="w-3.5 h-3.5" /></span>;
  return <span className={`inline-flex items-center gap-0.5 font-bold shrink-0 ${dark ? (good ? 'text-emerald-300' : 'text-rose-300') : good ? 'text-emerald-600' : 'text-rose-500'}`}>%{Math.abs(pct)} <Icon className="w-3.5 h-3.5" /></span>;
};

type BarItem = Month & { label: string; shortLabel: string; from: string; to: string };

/** Verilen / onaylanan sütunları; seçili ay koyu renkte. Fareyle üzerine gelince (dokunmatikte ilk dokunuşta) değerler kutuda görünür */
const BarsChart: React.FC<{ bars: BarItem[]; hi: string; onPick: (b: BarItem) => void }> = ({ bars, hi, onPick }) => {
  const [tip, setTip] = useState<string | null>(null);
  const many = bars.length > 6;
  const raw = Math.max(1, ...bars.map(x => x.teklif));
  // Yuvarlak ölçek: 2M, 4M, 6M… gibi
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => raw / k <= 5) || mag * 10;
  const max = Math.ceil(raw / step) * step;
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const tipIdx = bars.findIndex(b => b.key === tip);
  const t = tipIdx >= 0 ? bars[tipIdx] : null;
  const barW = many ? 'max-w-6' : 'max-w-12';
  return (
    <div className="px-3 sm:px-5 pb-4">
      <div className="relative h-44 sm:h-60 pl-11 mt-4" onPointerLeave={e => e.pointerType === 'mouse' && setTip(null)}>
        {ticks.map(v => (
          <div key={v} className={`absolute left-11 right-0 border-t ${v ? 'border-[#E2EAF3]' : 'border-[#E2EAF3]'}`} style={{ bottom: `${(v / max) * 100}%` }}>
            <span className="absolute -left-11 -top-2 w-9 text-right text-[11px] text-[#5E7491] tabular-nums">{v ? short(v) : '0 TL'}</span>
          </div>
        ))}
        <div className={`relative h-full flex items-end ${many ? 'gap-0.5 sm:gap-1.5' : 'gap-2 sm:gap-4'}`}>
          {bars.map(x => {
            const on = x.key === hi;
            const hov = x.key === tip;
            const hT = Math.max(0.8, (x.teklif / max) * 100);
            return (
              <button key={x.key} aria-label={`${x.label}: verilen ${tl(x.teklif)}, onaylanan ${tl(x.onay)}`}
                onPointerEnter={e => e.pointerType === 'mouse' && setTip(x.key)}
                onPointerDown={e => { if (e.pointerType !== 'mouse' && tip !== x.key) { e.preventDefault(); setTip(x.key); } }}
                onClick={() => { if (tip === x.key || !matchMedia('(hover: none)').matches) onPick(x); else setTip(x.key); }}
                className={`relative flex-1 h-full flex items-end justify-center gap-1 sm:gap-1.5 min-w-0 rounded-t-xl ${hov ? 'bg-[#F1F6FC]' : ''}`}>
                <div className={`flex-1 ${barW} rounded-t-md ${on || hov ? 'bg-gradient-to-t from-[#006DBB] to-[#009FE3]' : 'bg-gradient-to-t from-[#8CC8EE] to-[#B9DDF5]'}`} style={{ height: `${hT}%` }} />
                <div className={`flex-1 ${barW} rounded-t-md bg-gradient-to-t from-[#008F79] to-[#2BCDB4] ${hov ? 'brightness-95' : ''}`} style={{ height: `${Math.max(0.8, (x.onay / max) * 100)}%` }} />
              </button>
            );
          })}
        </div>
        {t && (
          <div className="pointer-events-none absolute top-1 z-10 w-48 rounded-xl bg-[#173F73] text-white shadow-lg px-3 py-2 text-xs"
            style={{ left: `calc(2.75rem + (100% - 2.75rem) * ${(tipIdx + 0.5) / bars.length})`, transform: `translateX(${tipIdx < bars.length / 3 ? '-15%' : tipIdx >= (bars.length * 2) / 3 ? '-85%' : '-50%'})` }}>
            <div className="font-black mb-1">{t.label}</div>
            <div className="flex items-center gap-1.5"><i className="w-2 h-2 rounded-sm bg-[#8CC8EE]" /><span className="flex-1 text-sky-100/80">Verilen</span><b className="tabular-nums">{lira(t.teklif)}</b></div>
            <div className="flex items-center gap-1.5"><i className="w-2 h-2 rounded-sm bg-[#2BCDB4]" /><span className="flex-1 text-sky-100/80">Onaylanan</span><b className="tabular-nums">{lira(t.onay)}</b></div>
            <div className="mt-1 text-[11px] text-sky-200/80">Onay oranı %{t.teklif ? Math.round((t.onay / t.teklif) * 100) : 0} · tıkla: teklifleri aç</div>
          </div>
        )}
      </div>
      <div className={`flex ${many ? 'gap-0.5 sm:gap-1.5' : 'gap-2 sm:gap-4'} pl-11 mt-2.5`}>
        {bars.map(x => (
          <div key={x.key} className={`flex-1 text-center min-w-0 text-[11px] sm:text-xs truncate ${x.key === hi ? 'font-bold text-[#173F73]' : 'text-slate-600'}`}><span className="xl:hidden">{x.shortLabel}</span><span className="hidden xl:inline">{x.label}</span></div>
        ))}
      </div>
    </div>
  );
};

const STATUS_BADGE: Record<string, [string, string, React.ElementType]> = {
  onaylandi: ['Onaylandı', 'bg-[#E6F7F4] text-[#008F79]', Check],
  gonderildi: ['Beklemede', 'bg-[#EAF5FC] text-[#006DBB]', Clock],
  pasif: ['Pasif', 'bg-[#EEF3F8] text-[#173F73]', PauseCircle],
  iptal: ['İptal', 'bg-slate-100 text-slate-600', X],
};

/** Son teklifler: firma, teklif no · tarih, tutar, durum (pasif ayrı) */
const RecentQuotes: React.FC<{ quotes: Quote[]; rates: ReturnType<typeof useRates>; onOpen: (q: Quote) => void }> = ({ quotes, rates, onOpen }) => {
  if (!quotes.length) return <p className="px-5 pb-5 text-sm text-[#5E7491]">Henüz teklif yok.</p>;
  return (
    <ul className="px-2 sm:px-3 pb-3 divide-y divide-[#E2EAF3]">
      {quotes.map((q, i) => {
        const [label, cls, Icon] = STATUS_BADGE[viewStatus(q)] || [q.status, 'bg-slate-50 text-slate-600', Clock];
        const d = dayOf(q.createdAt);
        return (
          <li key={q.id} className={i >= 5 ? 'hidden lg:block' : ''}>
            <button onClick={() => onOpen(q)} className="w-full flex items-center gap-3 px-2 py-2.5 text-left hover:bg-[#F1F6FC] rounded-xl">
              <span className="w-9 h-9 rounded-xl bg-slate-100 text-[#173F73] text-xs font-black flex items-center justify-center shrink-0">{(q.customerName || '?').trim().charAt(0).toLocaleUpperCase('tr')}</span>
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] font-semibold text-[#17365D] break-words leading-snug">{q.customerName}</span>
                <span className="block text-[11px] text-[#5E7491] tabular-nums truncate">{quoteNo(q)}{d ? ` · ${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : ''}</span>
              </span>
              <span className="flex flex-col 2xl:flex-row-reverse items-end 2xl:items-center gap-1 2xl:gap-3 shrink-0">
                <span className="text-[13px] font-black text-[#17365D] tabular-nums whitespace-nowrap">{lira(quoteTry(q, rates))}</span>
                <span className={`inline-flex items-center 2xl:justify-center gap-1 2xl:w-24 text-[11px] sm:text-[11px] font-semibold px-2 py-0.5 rounded-full ${cls}`}><Icon className="w-3 h-3" />{label}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
};

/** Halka grafik */
const Donut: React.FC<{ pct: number; size: number; stroke: number; children?: React.ReactNode }> = ({ pct, size, stroke, children }) => {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const len = (Math.min(100, Math.max(0, pct)) / 100) * c;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#E2EAF3" strokeWidth={stroke} />
        {len > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="url(#donut-g)" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${len} ${c - len}`} />}
        <defs><linearGradient id="donut-g" x1="0" x2="1"><stop offset="0" stopColor="#00B49A" /><stop offset="1" stopColor="#009FE3" /></linearGradient></defs>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  );
};

/** Aylık hedef: tahsilat (yoksa satış) halkası, toplam, hedef, ilerleme; hedef buradan konur/değiştirilir */
const TargetCard: React.FC<{ cur: Month; canQuotes: boolean; canMoney: boolean; day: number; dim: number; forecast?: { total: number; expected: number; pendN: number } }> = ({ cur, canQuotes, canMoney, day, dim, forecast }) => {
  const [targets, saveTargets] = useSetting<Targets>('targets', { sales: 0, collection: 0 });
  const [edit, setEdit] = React.useState(false);
  const [draft, setDraft] = React.useState({ sales: '', collection: '' });
  const [err, setErr] = React.useState('');
  const pace = Math.round((day / dim) * 100);
  const num = (v: string) => Number(v.replace(/\./g, '').replace(',', '.')) || 0;
  const open = () => { setDraft({ sales: targets.sales ? String(targets.sales) : '', collection: targets.collection ? String(targets.collection) : '' }); setErr(''); setEdit(true); };
  const save = async () => {
    try { await saveTargets({ sales: num(draft.sales), collection: num(draft.collection) }); setEdit(false); }
    catch { setErr('Kaydedilemedi (yetki gerekli).'); }
  };
  const main = canMoney ? { label: 'Toplam Tahsilat', value: cur.tahsilat, target: targets.collection } : { label: 'Onaylanan Satış', value: cur.onay, target: targets.sales };
  const pct = main.target ? Math.round((main.value / main.target) * 100) : 0;
  const salesPct = targets.sales ? Math.round((cur.onay / targets.sales) * 100) : 0;
  return (
    <div className="px-4 sm:px-6 pb-5 space-y-3">
      <div className="flex items-center gap-4 sm:gap-5">
        <Donut pct={pct} size={96} stroke={13}>
          <span className="text-xl font-black text-[#173F73] tabular-nums">{main.target ? `%${pct}` : '–'}</span>
        </Donut>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-[#5E7491]">{main.label}</p>
          <p className="text-lg font-black text-[#173F73] tabular-nums break-all leading-tight">{lira(main.value)}</p>
          <p className="text-xs text-[#5E7491] mt-1.5">{main.target ? <>Hedef: {lira(main.target)}</> : 'Hedef konmamış'}</p>
          <div className="relative h-3 rounded-full bg-slate-100 overflow-hidden mt-2">
            <div className="h-full rounded-full bg-gradient-to-r from-[#00B49A] to-[#009FE3]" style={{ width: `${Math.min(100, pct)}%` }} />
            {main.target > 0 && <div className="absolute top-0 bottom-0 w-0.5 bg-slate-400" style={{ left: `${pace}%` }} title={`Ayın %${pace}'i geçti`} />}
          </div>
        </div>
      </div>
      {canMoney && canQuotes && targets.sales > 0 && (
        <div className="text-xs">
          <div className="flex justify-between font-semibold text-slate-600">
            <span>Satış hedefi · <b className={salesPct >= pace ? 'text-[#008F79]' : 'text-[#006DBB]'}>%{salesPct}</b></span>
            <span className="tabular-nums">{trNum(Math.round(cur.onay))} / {tl(targets.sales)}</span>
          </div>
          <div className="relative h-2 rounded-full bg-slate-100 overflow-hidden mt-1">
            <div className={`h-full rounded-full ${salesPct >= pace ? 'bg-[#00B49A]' : 'bg-[#009FE3]'}`} style={{ width: `${Math.min(100, salesPct)}%` }} />
            <div className="absolute top-0 bottom-0 w-0.5 bg-slate-400" style={{ left: `${pace}%` }} />
          </div>
        </div>
      )}
      {forecast && forecast.total > 0 && (
        <div className="flex items-center gap-3 rounded-2xl bg-[#F1F6FC] px-3 py-2.5">
          <span className="w-8 h-8 rounded-xl bg-white text-[#006DBB] flex items-center justify-center shrink-0"><TrendingUp className="w-4.5 h-4.5" /></span>
          <span className="flex-1 min-w-0">
            <span className="block text-[11px] text-slate-600">Ay sonu satış tahmini</span>
            <span className="block text-[15px] font-black text-[#173F73] tabular-nums truncate">{lira(forecast.total)}</span>
          </span>
          {targets.sales > 0 && (() => { const p = Math.round((forecast.total / targets.sales) * 100); return (
            <span className={`shrink-0 text-[11px] font-black px-2 py-1 rounded-full ${p >= 100 ? 'bg-[#E6F7F4] text-[#008F79]' : 'bg-[#EAF5FC] text-[#006DBB]'}`}>Hedefin %{p}'i</span>
          ); })()}
        </div>
      )}
      {edit ? (
        <div className="rounded-2xl border border-[#E2EAF3] p-3 space-y-2 text-xs">
          <div className="grid grid-cols-2 gap-2">
            {canQuotes && <label className="space-y-1"><span className="block text-slate-600 font-semibold">Aylık satış (TL)</span>
              <input inputMode="numeric" value={draft.sales} onChange={e => setDraft(d => ({ ...d, sales: e.target.value }))} className="w-full px-2 py-1.5 rounded-lg border border-[#E2EAF3] text-sm" placeholder="ör. 2000000" /></label>}
            {canMoney && <label className="space-y-1"><span className="block text-slate-600 font-semibold">Aylık tahsilat (TL)</span>
              <input inputMode="numeric" value={draft.collection} onChange={e => setDraft(d => ({ ...d, collection: e.target.value }))} className="w-full px-2 py-1.5 rounded-lg border border-[#E2EAF3] text-sm" placeholder="ör. 1500000" /></label>}
          </div>
          {err && <p className="text-red-600 font-semibold">{err}</p>}
          <div className="flex justify-end gap-2">
            <button onClick={() => setEdit(false)} className="px-3 py-1.5 rounded-lg font-bold text-slate-600">Vazgeç</button>
            <button onClick={save} className="px-3 py-1.5 rounded-lg font-bold bg-[#006DBB] text-white">Kaydet</button>
          </div>
        </div>
      ) : (
        <button onClick={open} className="text-xs font-bold text-[#006DBB] hover:text-[#173F73]">{targets.sales || targets.collection ? 'Hedefi değiştir' : '+ Aylık hedef koy'}</button>
      )}
    </div>
  );
};
