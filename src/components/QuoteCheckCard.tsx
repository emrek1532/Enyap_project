import { useEffect, useState } from 'react';
import { Quote } from '../types';
import { AlertTriangle, CheckCircle2, ChevronDown, Info, Link2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { CheckLevel, CheckRow, Suggestion, checkSavedQuote, isFixable, isUnchecked } from '../lib/quoteCheck';
import { SuggestMatchBox } from './SuggestMatchBox';

const pct = (v: number) => `%${v.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`;
const money = (v: number, cur?: string) => `${v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${!cur || cur === 'TRY' ? 'TL' : cur}`;
const day = (iso: string) => (iso || '').slice(0, 10).split('-').reverse().join('.');

const LOOK: Record<CheckLevel, { label: string; edge: string; pill: string; text: string; rank: number }> = {
  red: { label: 'Kritik', edge: 'border-l-rose-600', pill: 'bg-rose-600 text-white', text: 'text-rose-800', rank: 0 },
  warn: { label: 'Bakılmalı', edge: 'border-l-amber-500', pill: 'bg-amber-100 text-amber-800', text: 'text-amber-900', rank: 1 },
  info: { label: 'Bilgi', edge: 'border-l-slate-300', pill: 'bg-slate-100 text-slate-600', text: 'text-slate-600', rank: 2 },
  ok: { label: 'Uyumlu', edge: 'border-l-emerald-500', pill: 'bg-emerald-100 text-emerald-700', text: 'text-emerald-800', rank: 3 },
};
const LevelIcon = ({ level }: { level: CheckLevel }) => (level === 'ok' ? <CheckCircle2 size={13} className="mt-0.5 shrink-0" /> : level === 'info'
  ? <Info size={13} className="mt-0.5 shrink-0" /> : <AlertTriangle size={13} className="mt-0.5 shrink-0" />);

/** Ölçü ve bu teklifin iskontosu: telefonda "%55 → %60", geniş ekranda yazılı */
const Rates = ({ r }: { r: CheckRow }) => {
  const ref = r.prev ? r.prev.discount : r.list && r.list.discount > 0 ? r.list.discount : null;
  const now = <b className={r.level === 'red' ? 'text-rose-700' : 'text-slate-900'}>{pct(r.item.discount || 0)}</b>;
  return (
    <>
      <span className="shrink-0 whitespace-nowrap tabular-nums text-slate-500 sm:hidden">{ref !== null && <>{pct(ref)} → </>}{now}</span>
      <span className="hidden w-24 shrink-0 whitespace-nowrap tabular-nums text-slate-500 sm:inline">Bu teklif {now}</span>
      <span className="hidden w-24 shrink-0 whitespace-nowrap tabular-nums text-slate-500 sm:inline">{!r.prev && ref !== null ? 'Liste' : 'Önceki'} <b className="text-slate-900">{ref !== null ? pct(ref) : '–'}</b></span>
    </>
  );
};

/** Teklif kontrolü: her kalem tek satır (ürün, bu teklif, önceki, seviye); ayrıntı ve bağlama önerileri dokununca açılır */
export function QuoteCheckCard({ rows, linking, onLink, onFix }: {
  rows: CheckRow[];
  linking: number | null;
  onLink: (row: CheckRow, s: Suggestion) => void;
  onFix: (rows: CheckRow[]) => void;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [showOk, setShowOk] = useState(false);
  const toggle = (id: string) => setOpen(s => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });

  const red = rows.filter(r => r.level === 'red').length;
  const warn = rows.filter(r => r.level === 'warn').length;
  const unchecked = rows.filter(isUnchecked).length;
  const okRows = rows.filter(r => r.level === 'ok');
  const rest = rows.filter(r => r.level !== 'ok').sort((a, b) => LOOK[a.level].rank - LOOK[b.level].rank);
  const infos = rows.filter(r => r.level === 'info').length;
  const fixable = rows.filter(isFixable);
  const tone = red ? 'border-rose-200 bg-rose-50 text-rose-900' : warn ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900';

  const line = (r: CheckRow) => {
    const look = LOOK[r.level], on = open.has(r.item.id);
    return (
      <div key={r.item.id} className={`border-l-4 ${look.edge} bg-white ${r.level === 'info' && !showOk ? 'max-sm:hidden' : ''}`}>
        <button type="button" onClick={() => toggle(r.item.id)} aria-expanded={on}
          className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13px] sm:gap-3">
          <span className={`min-w-0 flex-1 font-semibold text-slate-900 ${on ? 'break-words' : 'truncate'}`}>{r.item.productName}</span>
          <Rates r={r} />
          <span className="hidden justify-end sm:flex sm:w-20"><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${look.pill}`}>{look.label}</span></span>
          <ChevronDown size={16} className={`shrink-0 text-slate-400 ${on ? 'rotate-180' : ''}`} />
        </button>
        {on && (
          <div className="space-y-1.5 px-3 pb-3 text-[12px]">
            {r.issues.map(x => <div key={x.text} className={`flex items-start gap-1.5 ${LOOK[x.level].text}`}><LevelIcon level={x.level} /><span>{x.text}</span></div>)}
            {!r.issues.length && <div className={`flex items-start gap-1.5 ${LOOK.ok.text}`}><LevelIcon level="ok" /><span>Fiyat ve iskontoda fark bulunmadı.</span></div>}
            {r.list && <div className="text-slate-500">Fiyat listesi: <b className="text-slate-700">{r.list.name}</b> · {money(r.list.price, r.list.currency)}</div>}
            <div className="text-slate-500">
              {r.history
                ? <>Bu ürün en son: <b className="text-slate-700">{pct(r.history.discount)}{r.history.price ? ` · ${money(r.history.price, r.history.currency)}` : ''}</b> · {r.history.own ? 'bu firma' : r.history.customer}{r.history.otherTerm ? ` · ${r.history.otherTerm}` : ''} · {day(r.history.date)} · No {r.history.quoteNumber}</>
                : 'Bu ürün ilk kez teklif ediliyor.'}
            </div>
            {r.linked && <div className="flex items-start gap-1.5 text-emerald-800"><Link2 size={13} className="mt-0.5 shrink-0" /><span>Fiyat listesine bağlandı: <b>{r.linked}</b></span></div>}
            {!r.linked && r.code && r.issues.some(x => x.kind === 'nolist') && (
              <SuggestMatchBox productName={r.item.productName} suggest={r.suggest || []} busyId={linking} onLink={s => onLink(r, s)} />
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className={`flex flex-wrap items-center gap-x-2 gap-y-2 border-b px-3 py-2 sm:gap-x-3 sm:py-2.5 ${tone}`}>
        {red || warn ? <ShieldAlert size={18} className="shrink-0" /> : <ShieldCheck size={18} className="shrink-0" />}
        <div className="min-w-0 flex-1 text-[13px]">
          <b className="max-sm:hidden">Teklif kontrolü</b>
          <div className="sm:hidden">{red || warn ? <b>{[red ? `${red} kritik` : '', warn ? `${warn} bakılmalı` : ''].filter(Boolean).join(', ')}</b> : <b>İskontolar uygun</b>}{unchecked ? ` · ${unchecked} kontrol edilemedi` : ''}</div>
          <div className="max-sm:hidden">{[`${rows.length - unchecked} kalem kontrol edildi`, `${red} kritik`, warn ? `${warn} bakılmalı` : '', unchecked ? `${unchecked} kontrol edilemedi` : ''].filter(Boolean).join(', ')}</div>
        </div>
        {fixable.length > 0 && (
          <button type="button" onClick={() => onFix(fixable)} className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-[12px] font-bold text-slate-800">
            <span className="sm:hidden">Düzelt ({fixable.length})</span><span className="max-sm:hidden">İskontoları önerilene göre düzelt ({fixable.length})</span>
          </button>
        )}
      </div>
      <div className="divide-y divide-slate-100">
        {rest.map(line)}
        {/* Telefonda gri (bilgi) kalemler de burada toplanır */}
        {okRows.length + infos > 0 && (
          <button type="button" onClick={() => setShowOk(v => !v)} aria-expanded={showOk}
            className={`flex w-full items-center justify-between bg-white px-3 py-2.5 text-[13px] font-semibold text-slate-600 ${okRows.length ? '' : 'sm:hidden'}`}>
            <span className="sm:hidden">{[okRows.length ? `${okRows.length} uyumlu` : '', infos ? `${infos} bilgi` : ''].filter(Boolean).join(', ')}</span>
            <span className="max-sm:hidden">{okRows.length} kalem uyumlu</span>
            <ChevronDown size={16} className={showOk ? 'rotate-180' : ''} />
          </button>
        )}
        {showOk && okRows.map(line)}
      </div>
    </div>
  );
}

/** Kritik iskontoyla kaydetmeden önce: ya önerilene çekilir ya da sebep yazılarak kaydedilir */
export function DiscountConfirm({ rows, onFix, onSave, onClose }: { rows: CheckRow[]; onFix: () => void; onSave: (reason: string) => void; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const ok = reason.trim().length >= 3;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/60 sm:items-center sm:p-4" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="discConfirmTitle" className="flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:max-w-2xl sm:rounded-2xl">
        <div className="border-b border-rose-200 bg-rose-50 px-4 py-3 text-rose-900">
          <h3 id="discConfirmTitle" className="flex items-center gap-2 text-base font-black"><ShieldAlert size={18} />{rows.length} kalemin iskontosu kontrol edilmeli</h3>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <table className="w-full text-left text-[13px]">
            <thead><tr className="text-[11px] text-slate-500"><th className="py-1 pr-2 font-semibold">Marka / ürün</th><th className="px-2 py-1 text-right font-semibold">Bu teklif</th><th className="px-2 py-1 text-right font-semibold">Önceki</th><th className="py-1 pl-2 text-right font-semibold">Önerilen</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(r => (
                <tr key={r.item.id} className="align-top">
                  <td className="py-2 pr-2"><b className="text-slate-900">{r.list?.name || 'Listesiz'}</b><div className="break-words text-[12px] text-slate-600">{r.item.productName}</div></td>
                  <td className="px-2 py-2 text-right font-black tabular-nums text-rose-700">{pct(r.item.discount || 0)}</td>
                  <td className="px-2 py-2 text-right font-semibold tabular-nums text-slate-900">{r.prev ? pct(r.prev.discount) : '–'}</td>
                  <td className="py-2 pl-2 text-right font-semibold tabular-nums text-slate-900">{r.expected !== undefined ? pct(r.expected) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <label className="mt-3 block text-[12px] font-bold text-slate-700" htmlFor="discReason">Bu iskontolarla kaydetmek için sebep yazın</label>
          <textarea id="discReason" rows={2} maxLength={300} value={reason} onChange={e => setReason(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" />
        </div>
        <div className="flex flex-col-reverse gap-2 border-t sm:flex-row sm:justify-end border-slate-200 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={onClose} className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 sm:mr-auto">Vazgeç</button>
          <button type="button" disabled={!ok} onClick={() => onSave(reason.trim())} className="rounded-xl border border-rose-300 bg-white px-4 py-2.5 text-sm font-bold text-rose-700 disabled:opacity-50">Bu iskontolarla kaydet</button>
          <button type="button" onClick={onFix} className="rounded-xl bg-[#006DBB] px-4 py-2.5 text-sm font-bold text-white">Önerilene göre düzelt</button>
        </div>
      </div>
    </div>
  );
}

/** Teklif penceresinde iskonto kontrolü + fazla iskonto sebebi: tek satır özet, dokununca bütün kalemler işaretiyle (uyumlular dahil) */
export function SavedDiscountAlert({ quote: q, quotes }: { quote: Quote; quotes: Quote[] }) {
  // undefined: bakılıyor, null: bakılamadı
  const [rows, setRows] = useState<CheckRow[] | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const wanted = q.status !== 'iptal' && !!q.items?.length;
  useEffect(() => { setRows(undefined); setOpen(false); }, [q.id, q.updatedAt, q.status]);
  useEffect(() => {
    let alive = true;
    // Pencere açılış animasyonu bitsin; iptal teklifte bakılmaz
    const t = wanted ? setTimeout(() => { checkSavedQuote(q, quotes).then(r => { if (alive) setRows(r); }); }, 350) : undefined;
    return () => { alive = false; clearTimeout(t); };
  }, [q.id, q.updatedAt, wanted, quotes.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!wanted && !q.discountNote) return null;
  const list = (wanted && rows) || [];
  const n = (l: CheckLevel) => list.filter(r => r.level === l).length;
  const red = n('red'), warn = n('warn'), info = n('info'), ok = n('ok');
  const hot = red > 0 || !!q.discountNote;
  const tone = hot ? ['border-2 border-rose-300', 'bg-rose-50 text-rose-700'] : warn ? ['border-2 border-amber-300', 'bg-amber-100 text-amber-950']
    : ok ? ['border border-emerald-200', 'bg-emerald-50 text-emerald-800'] : ['border border-slate-200', 'bg-slate-50 text-slate-600'];
  const title = red || warn ? `İskonto: ${[red ? `${red} kritik` : '', warn ? `${warn} bakılmalı` : ''].filter(Boolean).join(', ')}`
    : q.discountNote ? 'Fazla iskonto' : ok ? 'İskontolar uygun' : rows === undefined ? 'İskontolar kontrol ediliyor…' : rows === null ? 'İskontolar kontrol edilemedi' : 'İskonto karşılaştırılamadı';
  const rest = [ok ? `${ok} ${hot || warn ? 'uygun' : 'kalem'}` : '', info && (ok || red || warn) ? `${info} bilgi` : ''].filter(Boolean).join(', ');
  const Icon = hot || warn ? AlertTriangle : ok ? ShieldCheck : Info;
  const by = [q.discountNoteBy, q.discountNoteAt && new Date(q.discountNoteAt).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ');
  const can = list.length > 0 || !!q.discountNote;
  return (
    <div className={`overflow-hidden rounded-xl text-[13px] ${tone[0]}`}>
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} disabled={!can}
        className={`flex w-full items-center gap-2.5 px-3 text-left ${hot || warn ? 'py-3' : 'py-2.5'} ${tone[1]}`}>
        <Icon size={hot || warn ? 20 : 18} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          <b className={hot || warn ? 'text-[15px]' : ''}>{title}</b>
          {rest && <span className="font-semibold"> · {rest}</span>}
          {q.discountNote && ` · ${q.discountNote}`}
        </span>
        {can && <ChevronDown size={16} className={`shrink-0 ${open ? 'rotate-180' : ''}`} />}
      </button>
      {open && can && (
        <div className="divide-y divide-slate-100 bg-white">
          {q.discountNote && <div className="px-3 py-2 break-words text-slate-700"><b>Sebep:</b> {q.discountNote}{by && <div className="text-[11px] text-slate-500">{by}</div>}</div>}
          {[...list].sort((a, b) => LOOK[a.level].rank - LOOK[b.level].rank).map(r => (
            <div key={r.item.id} className={`border-l-4 px-3 py-2 ${LOOK[r.level].edge}`}>
              <div className="flex items-start gap-2">
                <span className={`mt-0.5 ${r.level === 'red' ? 'text-rose-600' : r.level === 'warn' ? 'text-amber-600' : r.level === 'ok' ? 'text-emerald-600' : 'text-slate-400'}`} role="img" aria-label={LOOK[r.level].label}><LevelIcon level={r.level} /></span>
                <span className={`min-w-0 flex-1 break-words text-slate-900 ${r.level === 'red' || r.level === 'warn' ? 'font-semibold' : ''}`}>{r.item.productName}</span>
                <Rates r={r} />
              </div>
              {r.issues.map(x => <div key={x.text} className="mt-0.5 pl-[21px] text-[12px] text-slate-600">{x.text}</div>)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
