import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Copy, FileUp, Loader2, Plus, X } from 'lucide-react';
import { Customer, Quote } from '../types';
import { trMoney } from '../lib/num';
import { quoteNo, viewStatus } from '../lib/quoteRules';
import { BossMark, MikroCompare, MikroQuoteRow, compareMikroQuotes, fetchBossMarks, fetchLastMikroCheck, readMikroQuotes, saveMikroCheck, setBossMark } from '../lib/mikroQuotes';

const dmy = (d?: string) => (d ? d.split('-').reverse().join('.') : '');
const info = (r: MikroQuoteRow) => [dmy(r.date), r.amount != null ? `${trMoney(r.amount)}${r.currency ? ` ${r.currency}` : ''}` : '', r.by].filter(Boolean).join(' · ');
const stateText = (r: MikroQuoteRow) => (r.closed ? 'Siparişe alınmış' : r.partial ? 'Bir kısmı siparişe alınmış' : r.closed === false ? 'Beklemede' : '');
/** Kısa özette bölüm başına gösterilen teklif */
const BRIEF = 5;
const when = (d: string) => new Date(d).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace('/', '.');
const SYS: Record<string, string> = { gonderildi: 'Beklemede', pasif: 'Pasif', iptal: 'İptal' };

/** Mikro teklif listesini sistemle karşılaştırır: girilmemiş teklifleri gösterir (teklifleri değiştirmez; son liste saklanır) */
export const MikroQuoteCheck: React.FC<{
  /** Tüm teklifler (kontrol bekleyen ve iptaller dahil) */
  quotes: Quote[];
  customers: Customer[];
  /** Bildirimden açıldı: bugün kontrol yapıldıysa önce kısa özet gösterilir */
  brief?: boolean;
  /** Son kontrolü kimin yaptığını yazmak için */
  meId: string;
  /** Teklif formunu bu müşteriyle açar (yetki yoksa verilmez) */
  onNewQuote?: (c: Customer) => void;
  onOpenQuote: (q: Quote) => void;
  onClose: () => void;
}> = ({ quotes, customers, meId, brief, onNewQuote, onOpenQuote, onClose }) => {
  const [rows, setRows] = useState<MikroQuoteRow[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  /** Ekrandaki sonuç daha önce yüklenen listeden mi */
  const [last, setLast] = useState<{ by: string; at: string } | null>(null);
  const [saveErr, setSaveErr] = useState(false);
  const touched = useRef(false);
  const [short, setShort] = useState(!!brief);
  /** Son liste gelene kadar (yalnız bildirimden açılışta beklenir) */
  const [marks, setMarks] = useState<BossMark[]>([]);
  /** "Patron verdi" seçenekleri açık olan teklif */
  const [asking, setAsking] = useState('');
  const [markErr, setMarkErr] = useState('');
  const [wait, setWait] = useState(!!brief);
  // Son yüklenen liste bugünkü tekliflerle yeniden karşılaştırılır (kaldığı yerden devam; yönetici de sonucu görür)
  useEffect(() => {
    let on = true;
    const boss = fetchBossMarks().then(m => { if (on) setMarks(m); }, () => { if (on) setMarkErr('"Patron verdi" işaretleri alınamadı, onlar da eksik görünebilir. Pencereyi kapatıp yeniden açın.'); });
    Promise.all([fetchLastMikroCheck(), boss]).then(([c]) => { if (on && c && !touched.current) { setRows(c.rows); setFileName(c.fileName); setLast(c); } if (on && (!c || new Date(c.at).toDateString() !== new Date().toDateString())) setShort(false); })
      .catch(() => { if (on) setShort(false); }).finally(() => { if (on) setWait(false); });
    return () => { on = false; };
  }, []);
  const save = (name: string, r: MikroQuoteRow[]) => {
    setSaveErr(false);
    saveMikroCheck(name, r, compareMikroQuotes(r, quotes, customers, marks)).catch(() => setSaveErr(true));
  };
  // Pencere açıkken teklif girilince listeden kendiliğinden düşer
  const res = useMemo(() => (rows ? compareMikroQuotes(rows, quotes, customers, marks) : null), [rows, quotes, customers, marks]);

  const read = async (f: File) => {
    touched.current = true; setLast(null); setSaveErr(false);
    setBusy(true); setErr(''); setRows(null); setCopied(false); setFileName(f.name);
    try { const r = await readMikroQuotes(f, quotes, customers); setRows(r); save(f.name, r); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Dosya okunamadı.'); }
    finally { setBusy(false); }
  };

  const span = useMemo(() => {
    const d = (rows || []).map(r => r.date).filter(Boolean).sort() as string[];
    return d.length ? (d[0] === d[d.length - 1] ? dmy(d[0]) : `${dmy(d[0])} – ${dmy(d[d.length - 1])}`) : '';
  }, [rows]);

  const copy = async () => {
    const text = `Sisteme girilmemiş teklifler${span ? ` (${span})` : ''}\n${res!.missing.map(m => [m.row.no, m.customer.name, info(m.row), stateText(m.row)].filter(Boolean).join(' · ')).join('\n')}`;
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setErr('Kopyalanamadı.'); }
  };

  const line = (r: MikroQuoteRow, name: string, extra?: React.ReactNode, right?: React.ReactNode) => (
    <div key={r.no} className="p-3 flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <div className="text-sm leading-snug break-words"><b className="text-[#173F73] tabular-nums">{r.no}</b> <span className="font-semibold text-slate-800">{name}</span></div>
        {info(r) && <div className="text-xs text-slate-500 tabular-nums">{info(r)}</div>}
        {stateText(r) && <span className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[11px] font-bold ${r.closed ? 'bg-emerald-50 text-emerald-700' : 'bg-sky-50 text-sky-700'}`}>Mikro: {stateText(r)}</span>}
        {extra}
      </div>
      {right}
    </div>
  );
  const enter = (c: Customer) => onNewQuote && (
    <button onClick={() => onNewQuote(c)} className="shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold"><Plus className="w-3.5 h-3.5" />Teklif gir</button>
  );
  const open = (q: Quote) => <button onClick={() => onOpenQuote(q)} className="shrink-0 px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700">Aç</button>;
  const loading = short && (wait || !quotes.length);
  const summary = (r: MikroCompare, total: number) => {
    const orders = [...r.notApproved, ...r.notProcessed];
    const clean = !r.missing.length && !orders.length && !r.amountOff.length;
    // Listede "Brüt fiyat" yoksa (ya da liste v1.68'den önce yüklendiyse) tutar karşılaştırılmamıştır
    const priced = !!rows?.some(x => x.gross);
    const cards: [string, number | string, string][] = [
      ['Listede', total, 'bg-slate-50 text-slate-700'],
      ['Sistemde var', r.found, 'bg-emerald-50 text-emerald-700'],
      ['Eksik', r.missing.length, r.missing.length ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'],
      ['Tutar farklı', priced ? r.amountOff.length : '–', !priced ? 'bg-slate-50 text-slate-500' : r.amountOff.length ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'],
      ['Siparişe alınmamış', orders.length, orders.length ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'],
    ];
    const more = (n: number) => n > BRIEF && <button onClick={() => setShort(false)} className="w-full p-3 text-xs font-bold text-brand-700 text-center">+{n - BRIEF} teklif daha</button>;
    return (
      <>
        <p className={`text-sm font-bold rounded-xl border p-3 flex items-center gap-2 ${clean ? 'text-emerald-800 bg-emerald-50 border-emerald-200' : 'text-rose-800 bg-rose-50 border-rose-200'}`}>
          {clean ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <AlertCircle className="w-5 h-5 shrink-0" />}
          {clean ? 'Eksik teklif yok, Mikro\'da kapalı olanların hepsi siparişe alınmış.'
            : [r.missing.length ? `${r.missing.length} teklif sisteme girilmemiş` : '', orders.length ? `${orders.length} teklif siparişe alınmamış` : '', r.amountOff.length ? `${r.amountOff.length} teklifte tutar farklı` : ''].filter(Boolean).join(', ') + '.'}
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {cards.map(([t, n, c]) => <div key={t} className={`rounded-xl p-3 max-sm:first:col-span-2 ${c}`}><div className="text-2xl font-black tabular-nums leading-tight">{n}</div><div className="text-xs font-bold">{t}</div></div>)}
        </div>
        {last && <p className="text-xs text-slate-500">Listeyi yükleyen: <b>{last.by === meId ? 'siz' : 'ekip'}</b> · {new Date(last.at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}{span ? ` · ${span} teklifleri` : ''} · sonuç şu anki duruma göre</p>}
        {r.missing.length > 0 && (
          <section>
            <h4 className="text-sm font-black text-rose-700 mb-1.5">Sistemde yok · {r.missing.length}</h4>
            <div className={`${box} border-rose-200`}>{r.missing.slice(0, BRIEF).map(m => line(m.row, m.customer.name, ask(m.row, m.customer), acts(m.row, m.customer)))}{more(r.missing.length)}</div>
          </section>
        )}
        {amountList(r.amountOff, BRIEF)}
        {orders.length > 0 && (
          <section>
            <h4 className="text-sm font-black text-amber-800 mb-1.5">Mikro'da kapalı, siparişe alınmamış · {orders.length}</h4>
            <div className={`${box} border-amber-200`}>{orders.slice(0, BRIEF).map(m => line(m.row, m.quote.customerName, undefined, open(m.quote)))}{more(orders.length)}</div>
          </section>
        )}
        {bossList(r.boss, BRIEF)}
        {r.unsure.length > 0 && <p className="text-xs font-semibold text-amber-800">{r.unsure.length} teklifte müşteri kesin değil; tüm listede bakabilirsiniz.</p>}
        <button onClick={() => setShort(false)} className="w-full rounded-xl border border-brand-200 bg-brand-50 text-brand-700 text-sm font-bold py-3">Tüm listeyi aç / yeni liste yükle</button>
      </>
    );
  };
  // İşaret hemen uygulanır; kaydedilemezse geri alınır
  const mark = (b: BossMark, on: boolean) => {
    const m = on ? { ...b, by: meId, at: new Date().toISOString() } : b;
    const same = (x: BossMark) => x.kind === m.kind && x.key === m.key;
    const put = (yes: boolean) => setMarks(l => (yes ? [...l.filter(x => !same(x)), m] : l.filter(x => !same(x))));
    setAsking(''); setMarkErr(''); put(on);
    setBossMark(m, on).catch(() => { put(!on); setMarkErr('Kaydedilemedi, tekrar deneyin.'); });
  };
  /** Eksik satırının düğmeleri */
  const acts = (r: MikroQuoteRow, c: Customer) => (
    <div className="shrink-0 flex flex-col sm:flex-row-reverse gap-1.5">
      {enter(c)}
      <button onClick={() => setAsking(asking === r.no ? '' : r.no)} aria-expanded={asking === r.no} className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50">Patron verdi</button>
    </div>
  );
  /** `firm`: müşteri kesinse firma tümden işaretlenebilir */
  const ask = (r: MikroQuoteRow, c: Customer, firm = true) => asking === r.no && (
    <div className="mt-2 flex flex-wrap gap-1.5">
      <button onClick={() => mark({ kind: 'quote', key: r.no, name: c.name, title: r.title }, true)} className="px-3 py-2 rounded-xl bg-slate-100 text-xs font-bold text-slate-800">Yalnız bu teklif</button>
      {firm && <button onClick={() => mark({ kind: 'firm', key: c.id, name: c.name, title: r.title }, true)} className="px-3 py-2 rounded-xl bg-slate-100 text-xs font-bold text-slate-800">Bu firma hep patronun</button>}
    </div>
  );
  /** Var olan teklifte iskontosuz toplam Mikro'yu tutmuyor */
  const amountList = (list: MikroCompare['amountOff'], max = Infinity) => list.length > 0 && (
    <section>
      <h4 className="text-sm font-black text-rose-700 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" />Tutar farklı · {list.length} teklif</h4>
      <p className="text-xs text-slate-500 mb-1.5">İskontosuz toplamlar karşılaştırılır; kur farkı karışmaz. %5'ten büyük farklar gösterilir.</p>
      <div className={`${box} border-rose-200`}>
        {list.slice(0, max).map(m => line(m.row, m.quote.customerName,
          <div className="mt-1 text-xs font-bold text-rose-700 tabular-nums">
            Mikro {trMoney(m.row.gross!)} · Sistem {trMoney(m.sys)} · {m.sys > m.row.gross! ? 'sistemde fazla' : 'sistemde eksik'}: {trMoney(Math.abs(m.sys - m.row.gross!))}
            {!!m.row.lines && m.row.lines !== m.quote.items.length && <div>Kalem sayısı: Mikro {m.row.lines}, sistem {m.quote.items.length}</div>}
          </div>, open(m.quote)))}
        {list.length > max && <button onClick={() => setShort(false)} className="w-full p-3 text-xs font-bold text-brand-700 text-center">+{list.length - max} teklif daha</button>}
      </div>
    </section>
  );
  /** İşaretlenenler katlanmaz: yanlış basılan görülüp geri alınabilsin */
  const bossList = (list: MikroCompare['boss'], max = Infinity) => list.length > 0 && (
    <section>
      <h4 className="text-sm font-black text-slate-700">Patron verdi denenler · {list.length}</h4>
      <p className="text-xs text-slate-500 mb-1.5">Sistemde yok, eksik sayılmadı. Yanlış işaretlendiyse geri alın.</p>
      <div className={`${box} border-slate-200`}>
        {list.slice(0, max).map(m => line(m.row, m.customer.name,
          <div className="text-xs font-semibold text-slate-500">
            <span className={m.mark.by === meId ? '' : 'text-amber-800'}>{m.mark.by === meId ? 'Siz işaretlediniz' : `${m.mark.byName || 'Ekip'} işaretledi`}</span>
            {m.mark.at && ` · ${when(m.mark.at)}`} · {m.mark.kind === 'firm' ? 'firma hep patronun' : 'yalnız bu teklif'}
          </div>,
          <button onClick={() => mark(m.mark, false)} className="shrink-0 px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700">Geri al</button>))}
        {list.length > max && <button onClick={() => setShort(false)} className="w-full p-3 text-xs font-bold text-brand-700 text-center">+{list.length - max} teklif daha</button>}
      </div>
    </section>
  );
  const box = 'rounded-xl border divide-y divide-slate-100 bg-white';

  return (
    <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-stretch sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-white w-full sm:max-w-4xl sm:rounded-3xl shadow-2xl h-full sm:h-auto sm:max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-br from-[#173F73] to-[#204D84] text-white flex items-center gap-3 pt-safe-4">
          <div className="flex-1 min-w-0">
            <div className="text-[11px] text-sky-200/80 font-bold uppercase tracking-wide">Mikro</div>
            <h3 className="font-black">{short ? 'Teklif kontrolü sonucu' : 'Eksik teklif kontrolü'}</h3>
          </div>
          <button onClick={onClose} className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center" aria-label="Kapat"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto flex-1">
          {markErr && <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">{markErr}</p>}
          {loading ? (
            <div className="py-16 flex items-center justify-center gap-2 text-sm font-semibold text-slate-500"><Loader2 className="w-5 h-5 animate-spin" />Sonuç hazırlanıyor…</div>
          ) : short && res && rows ? summary(res, rows.length) : (<>
          <label className="cursor-pointer rounded-xl border-2 border-dashed border-brand-200 bg-brand-50/50 hover:bg-brand-50 px-4 py-3 flex items-center gap-2 text-sm font-bold text-brand-700">
            {busy ? <Loader2 className="w-5 h-5 animate-spin shrink-0" /> : <FileUp className="w-5 h-5 shrink-0" />}
            <span className="min-w-0 break-words">{busy ? 'Okunuyor…' : fileName || 'Mikro teklif listesini seçin (Excel veya PDF)'}</span>
            <input type="file" accept=".pdf,.xlsx,.xls" disabled={busy} className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ''; }} />
          </label>
          {err && <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{err}</p>}
          {last && <p className="text-xs text-slate-500">Son kontrol: <b>{last.by === meId ? 'siz' : 'ekip'}</b> · {new Date(last.at).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · sonuç şu anki tekliflere göre. Yeni liste için yukarıdan dosya seçin.</p>}
          {saveErr && rows && <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">Sonuç kaydedilemedi, cumartesi bildirimi bunu görmez. <button onClick={() => save(fileName, rows)} className="font-bold underline">Tekrar dene</button></p>}
          {!res && !err && (
            <p className="text-xs text-slate-500 leading-relaxed">
              Mikro'dan istediğiniz tarihlerin (ör. bu haftanın) teklif listesini alıp yükleyin. Listede <b>teklif no</b>, <b>cari ünvanı</b> ve varsa <b>cari kodu, tarih, durum</b> olsun.
              Teklif numaraları sistemle karşılaştırılır, yalnız sistemdeki müşterilerin eksik teklifleri gösterilir. "Durum" sütunu varsa siparişe alınanlar (Kapalı) da onaylılarla karşılaştırılır. Teklifler değişmez.
            </p>
          )}

          {res && rows && (
            <>
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-full bg-slate-100 font-bold text-slate-700">Listede {rows.length} teklif{span ? ` · ${span}` : ''}</span>
                <span className="px-2.5 py-1 rounded-full bg-emerald-50 font-bold text-emerald-700">{res.found} sistemde var</span>
                <span className={`px-2.5 py-1 rounded-full font-bold ${res.missing.length ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>{res.missing.length} eksik</span>
                {res.notApproved.length + res.notProcessed.length > 0 && <span className="px-2.5 py-1 rounded-full bg-amber-50 font-bold text-amber-800">{res.notApproved.length + res.notProcessed.length} siparişe alınmamış</span>}
                {res.amountOff.length > 0 && <span className="px-2.5 py-1 rounded-full bg-rose-50 font-bold text-rose-700">{res.amountOff.length} tutar farklı</span>}
                {res.unsure.length > 0 && <span className="px-2.5 py-1 rounded-full bg-amber-50 font-bold text-amber-800">{res.unsure.length} emin değil</span>}
              </div>

              {res.missing.length > 0 ? (
                <section>
                  <div className="flex items-center gap-2 mb-1.5">
                    <h4 className="flex-1 text-sm font-black text-rose-700 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" />Sistemde yok · {res.missing.length} teklif</h4>
                    <button onClick={copy} className="inline-flex items-center gap-1 text-xs font-bold text-brand-700 px-2 py-1.5 rounded-lg hover:bg-brand-50"><Copy className="w-3.5 h-3.5" />{copied ? 'Kopyalandı' : 'Listeyi kopyala'}</button>
                  </div>
                  <div className={`${box} border-rose-200`}>
                    {res.missing.map(m => line(m.row, m.customer.name, <>{m.maybe && (
                      <button onClick={() => onOpenQuote(m.maybe!)} className="text-xs text-left font-semibold text-amber-800 underline underline-offset-2">Bu tarihlerde Mikro numarasız bir teklifi var ({quoteNo(m.maybe) === '-' ? 'no\'suz' : quoteNo(m.maybe)}, {dmy(m.maybe.createdAt.slice(0, 10))}), o olabilir</button>
                    )}{ask(m.row, m.customer)}</>, acts(m.row, m.customer)))}
                  </div>
                </section>
              ) : (
                <p className="text-sm font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-center gap-2"><CheckCircle2 className="w-5 h-5 shrink-0" />{res.unsure.length ? 'Kesin eşleşen müşterilerde eksik teklif yok; aşağıdakilere bakın.' : 'Eksik teklif yok, takip edilen müşterilerin teklifleri girilmiş.'}</p>
              )}

              {amountList(res.amountOff)}

              {bossList(res.boss)}

              {res.unsure.length > 0 && (
                <section>
                  <h4 className="text-sm font-black text-amber-800">Bizim müşteri mi? · {res.unsure.length}</h4>
                  <p className="text-xs text-slate-500 mb-1.5">Teklif sistemde yok. Ad benziyor ama kesin değil, siz karar verin.</p>
                  <div className={`${box} border-amber-200`}>
                    {res.unsure.map(m => line(m.row, m.row.title, <div className="text-xs font-semibold text-amber-800">Sistemde benzeyen: {m.customer.name}{ask(m.row, m.customer, false)}</div>, acts(m.row, m.customer)))}
                  </div>
                </section>
              )}

              {res.notApproved.length > 0 && (
                <section>
                  <h4 className="text-sm font-black text-amber-800">Siparişe alınmış, sistemde onaylı değil · {res.notApproved.length}</h4>
                  <p className="text-xs text-slate-500 mb-1.5">Mikro'da Kapalı. Teklifi açıp Onaylandı yapabilirsiniz; işaretlenince listeden düşer.</p>
                  <div className={`${box} border-amber-200`}>
                    {res.notApproved.map(m => line(m.row, m.quote.customerName, <span className="ml-1 text-[11px] font-bold text-amber-800">Sistem: {SYS[viewStatus(m.quote)] || m.quote.status}</span>, open(m.quote)))}
                  </div>
                </section>
              )}

              {res.notProcessed.length > 0 && (
                <section>
                  <h4 className="text-sm font-black text-amber-800">Onaylı ama siparişe alınmamış · {res.notProcessed.length}</h4>
                  <p className="text-xs text-slate-500 mb-1.5">Mikro'da Kapalı, sistemde "Siparişe aldım" denmemiş. Teklifi açıp işaretleyin.</p>
                  <div className={`${box} border-amber-200`}>
                    {res.notProcessed.map(m => line(m.row, m.quote.customerName, undefined, open(m.quote)))}
                  </div>
                </section>
              )}

              {res.stillOpen.length > 0 && (
                <section>
                  <h4 className="text-sm font-black text-sky-800">Sistemde onaylı, Mikro'da açık · {res.stillOpen.length}</h4>
                  <p className="text-xs text-slate-500 mb-1.5">Sipariş Mikro'ya henüz işlenmemiş ya da bir kısmı kalmış olabilir.</p>
                  <div className={`${box} border-sky-200`}>
                    {res.stillOpen.map(m => line(m.row, m.quote.customerName, undefined, open(m.quote)))}
                  </div>
                </section>
              )}

              {res.otherFirm.length > 0 && (
                <section>
                  <h4 className="text-sm font-black text-amber-800">Numara başka müşteride · {res.otherFirm.length}</h4>
                  <p className="text-xs text-slate-500 mb-1.5">Teklif no sistemde yanlış yazılmış ya da müşteri yanlış seçilmiş olabilir.</p>
                  <div className={`${box} border-amber-200`}>
                    {res.otherFirm.map(m => line(m.row, m.row.title, <div className="text-xs font-semibold text-amber-800">Sistemde: {m.quote.customerName}</div>, open(m.quote)))}
                  </div>
                </section>
              )}

              {res.untracked.length > 0 && (
                <details className="rounded-xl border border-slate-200">
                  <summary className="cursor-pointer p-3 text-xs font-bold text-slate-600">Sistemde hiç teklifi olmayan müşteriler · {res.untracked.length} teklif (eksik sayılmadı)</summary>
                  <p className="px-3 pb-2 text-xs text-slate-500">Müşteri listesinde var ama teklifleri sistemde tutulmuyor. Bir teklifi girilirse sonraki teklifleri eksik kontrolüne katılır.</p>
                  <div className="divide-y divide-slate-100 border-t border-slate-100">{res.untracked.map(m => line(m.row, m.customer.name, undefined, enter(m.customer)))}</div>
                </details>
              )}

              {res.foreign.length > 0 && (
                <details className="rounded-xl border border-slate-200">
                  <summary className="cursor-pointer p-3 text-xs font-bold text-slate-600">Sistemde olmayan müşteriler · {res.foreign.length} teklif (sayılmadı)</summary>
                  <div className="divide-y divide-slate-100 border-t border-slate-100">{res.foreign.map(r => line(r, r.title || r.code || ''))}</div>
                </details>
              )}
            </>
          )}
          </>)}
        </div>
      </div>
    </div>
  );
};
