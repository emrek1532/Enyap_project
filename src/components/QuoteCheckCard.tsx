import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, Info, Link2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { CheckLevel, CheckRow, Suggestion, isFixable, isUnchecked } from '../lib/quoteCheck';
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
  const fixable = rows.filter(isFixable);
  const tone = red ? 'border-rose-200 bg-rose-50 text-rose-900' : warn ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900';

  const line = (r: CheckRow) => {
    const look = LOOK[r.level], on = open.has(r.item.id);
    return (
      <div key={r.item.id} className={`border-l-4 ${look.edge} bg-white`}>
        <button type="button" onClick={() => toggle(r.item.id)} aria-expanded={on}
          className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left text-[13px] sm:flex-nowrap">
          <span className={`min-w-0 basis-full font-semibold text-slate-900 sm:flex-1 sm:basis-0 ${on ? 'break-words' : 'truncate'}`} title={r.item.productName}>{r.item.productName}</span>
          <span className="whitespace-nowrap text-slate-500 sm:w-24">Bu teklif <b className={`tabular-nums ${r.level === 'red' ? 'text-rose-700' : 'text-slate-900'}`}>{pct(r.item.discount || 0)}</b></span>
          <span className="whitespace-nowrap text-slate-500 sm:w-24">{!r.prev && r.list && r.list.discount > 0 ? 'Liste' : 'Önceki'} <b className="tabular-nums text-slate-900">{r.prev ? pct(r.prev.discount) : r.list && r.list.discount > 0 ? pct(r.list.discount) : '–'}</b></span>
          <span className="ml-auto flex items-center justify-end gap-1.5 sm:ml-0 sm:w-28">
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${look.pill}`}>{look.label}</span>
            <ChevronDown size={16} className={`shrink-0 text-slate-400 ${on ? 'rotate-180' : ''}`} />
          </span>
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
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2.5 ${tone}`}>
        {red || warn ? <ShieldAlert size={18} className="shrink-0" /> : <ShieldCheck size={18} className="shrink-0" />}
        <div className="min-w-0 flex-1 basis-[70%] text-[13px] sm:basis-0">
          <b>Teklif kontrolü</b>
          <div>{[`${rows.length - unchecked} kalem kontrol edildi`, `${red} kritik`, warn ? `${warn} bakılmalı` : '', unchecked ? `${unchecked} kontrol edilemedi` : ''].filter(Boolean).join(', ')}</div>
        </div>
        {fixable.length > 0 && (
          <button type="button" onClick={() => onFix(fixable)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-[12px] font-bold text-slate-800">
            İskontoları önerilene göre düzelt ({fixable.length})
          </button>
        )}
      </div>
      <div className="divide-y divide-slate-100">
        {rest.map(line)}
        {okRows.length > 0 && (
          <button type="button" onClick={() => setShowOk(v => !v)} aria-expanded={showOk}
            className="flex w-full items-center justify-between border-l-4 border-l-emerald-500 bg-white px-3 py-2.5 text-[13px] font-semibold text-emerald-800">
            {okRows.length} kalem uyumlu
            <span className="flex items-center gap-1">{showOk ? 'Gizle' : 'Göster'}<ChevronDown size={16} className={showOk ? 'rotate-180' : ''} /></span>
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
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={onClose} className="mr-auto rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-600">Vazgeç</button>
          <button type="button" disabled={!ok} onClick={() => onSave(reason.trim())} className="rounded-xl border border-rose-300 bg-white px-4 py-2.5 text-sm font-bold text-rose-700 disabled:opacity-50">Bu iskontolarla kaydet</button>
          <button type="button" onClick={onFix} className="rounded-xl bg-[#006DBB] px-4 py-2.5 text-sm font-bold text-white">Önerilene göre düzelt</button>
        </div>
      </div>
    </div>
  );
}
