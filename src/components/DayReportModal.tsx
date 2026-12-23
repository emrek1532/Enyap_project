import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronDown, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { listProfiles, type Profile } from '../lib/access';
import { trMoney } from '../lib/num';

/**
 * Gün sonu raporu ("📊 Bugün ekip" bildirimine dokununca): o günün tüm hareketleri, herkes (yöneticiler dahil).
 * Kaynak sunucudaki hareket kaydı (audit_log; yalnız yönetici okur) + girişler. Yalnız açılınca, gün başına tek sorgu.
 */
type Row = { at: string; actor: string | null; actor_name: string | null; entity: string; op: string; title: string | null; record_id: string | null; changes: Record<string, [unknown, unknown]> | null };
type Kind = 'qNew' | 'qEdit' | 'qOk' | 'qProc' | 'qCancel' | 'rNew' | 'rAssign' | 'rDone' | 'rCheck' | 'rCancel' | 'poNew' | 'poShip' | 'poIn'
  | 'col' | 'exp' | 'noteNew' | 'noteDone' | 'cust' | 'rcpt' | 'ret' | 'del' | 'other';
type Ev = { at: string; kind: Kind; title: string; amount?: { v: number; cur: string }; entity: string; id: string | null; who: string; to?: string; gone?: boolean };
export type DayRecord = 'quotes' | 'quote_requests' | 'purchase_orders';

const KIND: Record<Kind, string> = {
  qNew: 'Yeni teklif', qEdit: 'Teklif düzenledi', qOk: 'Teklif onaylandı', qProc: 'Siparişe aldı', qCancel: 'Teklif iptal',
  rNew: 'Talep girdi', rAssign: 'Talep atadı', rDone: 'Talebe teklif yükledi', rCheck: 'Talep teklifini kontrol etti', rCancel: 'Talep iptal',
  poNew: 'Satın alma siparişi', poShip: 'Yola çıktı', poIn: 'Malzeme teslim aldı',
  col: 'Tahsilat', exp: 'Harcama', noteNew: 'Not / görev yazdı', noteDone: 'Görev bitirdi', cust: 'Yeni müşteri',
  rcpt: 'Makbuz verdi', ret: 'İade formu', del: 'Sildi', other: 'Diğer düzenleme',
};
// Üstteki ekip özeti ve kişi çipleri bu sırayla
const TILES: { k: Kind[]; label: string; tone: string }[] = [
  { k: ['rNew'], label: 'Talep girildi', tone: 'text-violet-700 bg-violet-50' },
  { k: ['qNew'], label: 'Teklif hazırlandı', tone: 'text-sky-700 bg-sky-50' },
  { k: ['qOk'], label: 'Onay', tone: 'text-emerald-700 bg-emerald-50' },
  { k: ['qProc'], label: 'Siparişe alındı', tone: 'text-teal-700 bg-teal-50' },
  { k: ['poNew'], label: 'Satın alma', tone: 'text-amber-700 bg-amber-50' },
  { k: ['poIn'], label: 'Malzeme geldi', tone: 'text-lime-700 bg-lime-50' },
  { k: ['col'], label: 'Tahsilat', tone: 'text-green-700 bg-green-50' },
  { k: ['noteDone'], label: 'Görev bitti', tone: 'text-slate-700 bg-slate-100' },
];

const nv = (c: Row['changes'], f: string) => c?.[f]?.[1];
function classify(r: Row): Ev[] {
  const t = r.title || '';
  const c = r.changes;
  const amt = (f = 'amount'): Ev['amount'] => { const v = Number(nv(c, f)); return isFinite(v) && v ? { v, cur: String(nv(c, 'currency') || 'TRY') } : undefined; };
  const base = { at: r.at, title: t, entity: r.entity, id: r.record_id, who: '' };
  if (r.op === 'sil') return [{ ...base, kind: 'del' }];
  const ins = r.op === 'ekle';
  const out: Ev[] = [];
  const add = (kind: Kind, amount?: Ev['amount']) => out.push({ ...base, kind, amount });
  switch (r.entity) {
    case 'quotes':
      if (ins) add('qNew', amt('total_amount'));
      else {
        if (nv(c, 'status') === 'onaylandi') add('qOk');
        if (nv(c, 'status') === 'iptal') add('qCancel');
        if (c?.processed_at && nv(c, 'processed_at')) add('qProc');
        if (!out.length) add('qEdit');
      }
      break;
    case 'quote_requests':
      if (ins) add('rNew');
      else if (nv(c, 'deleted_at')) add('del');
      else {
        if (nv(c, 'status') === 'yuklendi' && nv(c, 'check_state') !== 'onaylandi') add('rDone');
        if (nv(c, 'check_state') === 'onaylandi') add('rCheck');
        if (nv(c, 'status') === 'iptal') add('rCancel');
        if (!out.length && (c?.quote_id || nv(c, 'check_state') === 'bekliyor')) add('rDone');
        if (!out.length && nv(c, 'assigned_to')) add('rAssign');
      }
      break;
    case 'purchase_orders':
      if (ins) add('poNew');
      else if (nv(c, 'deleted_at')) add('del');
      else {
        if (nv(c, 'status') === 'geldi') add('poIn');
        if (c?.shipped_at && nv(c, 'shipped_at')) add('poShip');
      }
      break;
    case 'collections': if (ins) add('col', amt()); break;
    case 'expenses': if (ins) add('exp', amt()); break;
    case 'notes':
      if (ins) add('noteNew');
      else if (nv(c, 'done') === true) add('noteDone');
      break;
    case 'customers': if (ins) add('cust'); break;
    case 'collection_receipts': if (ins) add('rcpt'); break;
    case 'return_forms': if (ins) add('ret'); break;
  }
  if (!out.length && !ins) add('other');
  return out;
}

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseDay = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const hm = (iso: string) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
const first = (n: string) => n.split(' ')[0];

export const DayReportModal: React.FC<{ day?: string; onClose: () => void; onOpenRecord?: (e: DayRecord, id: string) => void }> = ({ day: day0, onClose, onOpenRecord }) => {
  const [day, setDay] = useState(day0 && /^\d{4}-\d{2}-\d{2}$/.test(day0) ? day0 : dayKey(new Date()));
  const [rows, setRows] = useState<Row[] | null>(null);
  const [visits, setVisits] = useState<{ user_id: string; at: string }[]>([]);
  const [people, setPeople] = useState<Profile[]>([]);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [tile, setTile] = useState<string | null>(null);

  useEffect(() => { listProfiles().then(setPeople).catch(() => undefined); }, []);
  useEffect(() => {
    let off = false;
    setRows(null); setErr('');
    const d0 = parseDay(day), d1 = new Date(d0); d1.setDate(d1.getDate() + 1);
    const a = d0.toISOString(), b = d1.toISOString();
    Promise.all([
      supabase.from('audit_log').select('at, actor, actor_name, entity, op, title, record_id, changes').gte('at', a).lt('at', b).order('at').limit(3000),
      supabase.from('profile_visits').select('user_id, at').gte('at', a).lt('at', b).limit(2000),
    ]).then(([au, vi]) => {
      if (off) return;
      if (au.error) { setErr('Rapor alınamadı.'); setRows([]); return; }
      setRows((au.data || []) as Row[]);
      setVisits((vi.data || []) as { user_id: string; at: string }[]);
    }, () => { if (!off) { setErr('Rapor alınamadı.'); setRows([]); } });
    return () => { off = true; };
  }, [day]);

  const rep = useMemo(() => {
    if (!rows) return null;
    const by = new Map<string, { id: string; name: string; evs: Ev[]; visits: number; last?: string }>();
    const nameOf = (id: string | null, fb: string | null) => people.find(p => p.id === id)?.fullName || fb || 'Sistem';
    const assignee = (r: Row) => { const v = nv(r.changes, 'assigned_to'); return typeof v === 'string' && v.length > 30 ? people.find(p => p.id === v)?.fullName || 'bir kişi' : undefined; };
    const get = (id: string | null, fb: string | null) => {
      const k = id || fb || 'sistem';
      let p = by.get(k);
      if (!p) { p = { id: k, name: nameOf(id, fb), evs: [], visits: 0 }; by.set(k, p); }
      return p;
    };
    // Gün içinde sonradan atananlar da "kime"ye girer (son atama)
    const lastTo = new Map<string, string>();
    for (const r of rows) { const v = assignee(r); if (v && r.record_id) lastTo.set(`${r.entity}|${r.record_id}`, v); }
    // Gün içinde silinen kayıtlar (eklenip silinen talep/teklif/sipariş sayılmaz)
    const gone = new Set(rows.filter(r => r.op === 'sil').map(r => `${r.entity}|${r.record_id}`));
    // Aynı kayıtta aynı iş gün içinde bir kez sayılır (ör. teklif iki kez "onaylandı" yazıldıysa); düzenlemeler kişi başına bir kez
    const seenEdit = new Set<string>();
    for (const r of rows) {
      const p = get(r.actor, r.actor_name);
      for (const e of classify(r)) {
        if (r.record_id && e.kind !== 'del') {
          const k = e.kind === 'qEdit' || e.kind === 'other' ? `${p.id}|${r.entity}|${r.record_id}` : `${e.kind}|${r.entity}|${r.record_id}`;
          if (seenEdit.has(k)) continue;
          seenEdit.add(k);
        }
        if (e.kind !== 'del' && gone.has(`${r.entity}|${r.record_id}`)) e.gone = true;
        e.who = p.name;
        if (r.op === 'ekle') e.to = lastTo.get(`${r.entity}|${r.record_id}`) || assignee(r);
        else if (e.kind === 'other' || e.kind === 'rAssign') e.to = assignee(r);
        p.evs.push(e);
        if (!p.last || r.at > p.last) p.last = r.at;
      }
    }
    for (const v of visits) {
      const p = get(v.user_id, null);
      p.visits += 1;
      if (!p.last || v.at > p.last) p.last = v.at;
    }
    const active = [...by.values()].filter(p => p.evs.length || p.visits).sort((x, y) => y.evs.length - x.evs.length);
    const quiet = people.filter(p => p.status === 'active' && !by.get(p.id)?.evs.length && !by.get(p.id)?.visits).map(p => p.fullName || p.email);
    const all = active.flatMap(p => p.evs);
    const count = (ks: Kind[], evs = all) => evs.filter(e => ks.includes(e.kind) && !e.gone).length;
    const colSum = new Map<string, number>();
    for (const e of all) if (e.kind === 'col' && e.amount) colSum.set(e.amount.cur, (colSum.get(e.amount.cur) || 0) + e.amount.v);
    all.sort((x, y) => x.at.localeCompare(y.at));
    return { active, quiet, all, count, colSum };
  }, [rows, visits, people]);

  const isToday = day === dayKey(new Date());
  const shift = (n: number) => { const d = parseDay(day); d.setDate(d.getDate() + n); setDay(dayKey(d)); setOpen(null); setTile(null); };
  const label = parseDay(day).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' });

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-stretch sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-[#F1F6FC] w-full sm:max-w-4xl sm:rounded-3xl shadow-2xl h-full sm:h-auto sm:max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-4 sm:px-6 py-3.5 pt-safe-3 sm:pt-3.5 bg-gradient-to-r from-[#0B2343] to-[#006DBB] text-white flex items-center gap-2 shrink-0">
          <div className="flex-1 min-w-0">
            <h3 className="font-black text-lg leading-tight">📊 Gün sonu raporu</h3>
            <p className="text-xs text-white/75">{label}{isToday ? ' · bugün' : ''}</p>
          </div>
          <button onClick={() => shift(-1)} aria-label="Önceki gün" className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 border border-white/15"><ChevronLeft className="w-4 h-4" /></button>
          <button onClick={() => shift(1)} disabled={isToday} aria-label="Sonraki gün" className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 border border-white/15 disabled:opacity-30"><ChevronRight className="w-4 h-4" /></button>
          <button onClick={onClose} aria-label="Kapat" className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 border border-white/15"><X className="w-4 h-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain p-3 sm:p-5 pb-safe space-y-4">
          {!rep ? <p className="text-sm text-slate-500 text-center py-10">Yükleniyor…</p> : <>
            {err && <p className="text-sm text-rose-600">{err}</p>}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {TILES.map(t => (
                <button key={t.label} onClick={() => setTile(tile === t.label ? null : t.label)} disabled={!rep.count(t.k)}
                  className={`text-left bg-white rounded-2xl border px-3 py-2.5 disabled:opacity-60 ${tile === t.label ? 'border-[#006DBB] ring-2 ring-[#006DBB]/20' : 'border-[#E2EAF3]'}`}>
                  <div className="text-2xl font-black text-slate-800 tabular-nums">{rep.count(t.k)}</div>
                  <div className="text-xs font-semibold text-slate-500">{t.label}</div>
                  {t.k[0] === 'col' && rep.colSum.size > 0 && (
                    <div className="text-[11px] text-green-700 font-semibold tabular-nums mt-0.5">{[...rep.colSum].map(([c, v]) => `${trMoney(v)} ${c === 'TRY' ? 'TL' : c}`).join(' · ')}</div>
                  )}
                </button>
              ))}
            </div>
            {tile && (() => {
              const t = TILES.find(x => x.label === tile)!;
              const evs = rep.all.filter(e => t.k.includes(e.kind));
              const tally = (f: (e: Ev) => string | undefined) => { const m = new Map<string, number>(); for (const e of evs) { const k = f(e); if (k) m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
              const from = tally(e => e.who), to = tally(e => e.to);
              return <DetailList title={t.label} evs={evs} from={from} to={to} onClose={() => setTile(null)} onOpenRecord={onOpenRecord} />;
            })()}

            {rep.active.length === 0 && <p className="text-sm text-slate-500 text-center py-6">Bu gün kayıtlı işlem yok.</p>}
            <div className="space-y-2">
              {rep.active.map(p => {
                const isOpen = open === p.id;
                const chips = TILES.map(t => ({ ...t, n: rep.count(t.k, p.evs) })).filter(t => t.n > 0);
                const rest = p.evs.filter(e => !TILES.some(t => t.k.includes(e.kind)));
                const restBy = new Map<Kind, number>();
                for (const e of rest) restBy.set(e.kind, (restBy.get(e.kind) || 0) + 1);
                return (
                  <div key={p.id} className="bg-white rounded-2xl border border-[#E2EAF3] overflow-hidden">
                    <button onClick={() => setOpen(isOpen ? null : p.id)} className="w-full text-left px-3.5 py-3 flex items-start gap-3">
                      <div className="w-9 h-9 rounded-full bg-[#E8F1FB] text-[#0B2343] font-black flex items-center justify-center shrink-0">{first(p.name).charAt(0)}</div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <span className="font-bold text-slate-800 break-words">{p.name}</span>
                          <span className="text-xs text-slate-500">{p.visits ? `${p.visits} giriş · ` : ''}{p.last ? `son ${hm(p.last)}` : ''} · {p.evs.length} işlem</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                          {chips.map(t => <span key={t.label} className={`text-xs font-semibold px-2 py-0.5 rounded-full ${t.tone}`}>{t.n} {t.label.toLocaleLowerCase('tr')}</span>)}
                          {[...restBy].map(([k, n]) => <span key={k} className="text-xs font-semibold px-2 py-0.5 rounded-full text-slate-600 bg-slate-100">{n} {KIND[k].toLocaleLowerCase('tr')}</span>)}
                          {!p.evs.length && <span className="text-xs text-slate-400">Uygulamaya girdi, işlem yok</span>}
                        </div>
                      </div>
                      {p.evs.length > 0 && <ChevronDown className={`w-4 h-4 text-slate-400 mt-2 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />}
                    </button>
                    {isOpen && p.evs.length > 0 && (
                      <ul className="border-t border-[#E2EAF3] divide-y divide-[#EEF2F7] text-sm">
                        {p.evs.map((e, i) => <EvLine key={i} e={e} onOpenRecord={onOpenRecord} />)}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
            {rep.quiet.length > 0 && (
              <p className="text-xs text-slate-500"><b className="text-slate-600">Hiç girmeyen:</b> {rep.quiet.join(', ')}</p>
            )}
          </>}
        </div>
      </div>
    </div>
  );
};

const OPENABLE = new Set(['quotes', 'quote_requests', 'purchase_orders']);
const cur = (c: string) => (c === 'TRY' ? 'TL' : c);

/** Tek işlem satırı: saat · ne · kayıt (→ kime) · tutar; teklif/talep/sipariş dokununca açılır */
const EvLine: React.FC<{ e: Ev; showWho?: boolean; onOpenRecord?: (e: DayRecord, id: string) => void }> = ({ e, showWho, onOpenRecord }) => {
  const can = !!onOpenRecord && !!e.id && OPENABLE.has(e.entity) && e.kind !== 'del';
  const body = <>
    <span className="text-xs text-slate-400 tabular-nums w-10 shrink-0 pt-0.5">{hm(e.at)}</span>
    <span className="flex-1 min-w-0">
      <span className="block break-words"><span className={e.gone ? 'text-slate-400 line-through' : 'text-slate-800'}>{e.title || '—'}</span>{e.gone && <span className="ml-1.5 text-[11px] font-semibold text-rose-500">silindi</span>}</span>
      <span className="block text-xs text-slate-500">
        {showWho ? <b className="font-semibold text-slate-600">{e.who}</b> : <span className="font-semibold text-slate-600">{KIND[e.kind]}</span>}
        {showWho && <> · {KIND[e.kind].toLocaleLowerCase('tr')}</>}
        {e.to && <> → <b className="font-semibold text-[#006DBB]">{e.to}</b></>}
      </span>
    </span>
    {e.amount && <span className="text-xs font-semibold tabular-nums text-slate-700 shrink-0 pt-0.5">{trMoney(e.amount.v)} {cur(e.amount.cur)}</span>}
    {can && <ChevronRight className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />}
  </>;
  return <li>{can
    ? <button onClick={() => onOpenRecord!(e.entity as DayRecord, e.id!)} className="w-full text-left px-3.5 py-2 flex items-start gap-3 text-sm hover:bg-slate-50">{body}</button>
    : <div className="px-3.5 py-2 flex items-start gap-3 text-sm">{body}</div>}</li>;
};

/** Özet kartına dokununca: o işin tüm kayıtları, kimden / kime dağılımı */
const DetailList: React.FC<{ title: string; evs: Ev[]; from: [string, number][]; to: [string, number][]; onClose: () => void; onOpenRecord?: (e: DayRecord, id: string) => void }> = ({ title, evs, from, to, onClose, onOpenRecord }) => {
  const sums = new Map<string, number>();
  for (const e of evs) if (e.amount) sums.set(e.amount.cur, (sums.get(e.amount.cur) || 0) + e.amount.v);
  const chips = (l: [string, number][], tone: string) => l.map(([n, c]) => <span key={n} className={`text-xs font-semibold px-2 py-0.5 rounded-full ${tone}`}>{first(n)} {c}</span>);
  return (
    <div className="bg-white rounded-2xl border border-[#006DBB]/40 overflow-hidden">
      <div className="px-3.5 py-2.5 flex items-center gap-2 border-b border-[#E2EAF3]">
        <span className="flex-1 font-black text-slate-800">{title} · {evs.length}</span>
        {sums.size > 0 && <span className="text-xs font-semibold text-slate-600 tabular-nums">{[...sums].map(([c, v]) => `${trMoney(v)} ${cur(c)}`).join(' · ')}</span>}
        <button onClick={onClose} aria-label="Kapat" className="w-7 h-7 flex items-center justify-center rounded-lg bg-slate-100 text-slate-500"><X className="w-3.5 h-3.5" /></button>
      </div>
      <div className="px-3.5 py-2 space-y-1.5 border-b border-[#E2EAF3] text-xs">
        <div className="flex flex-wrap items-center gap-1.5"><span className="text-slate-500 w-12">Yapan</span>{chips(from, 'bg-slate-100 text-slate-700')}</div>
        {to.length > 0 && <div className="flex flex-wrap items-center gap-1.5"><span className="text-slate-500 w-12">Kime</span>{chips(to, 'bg-[#E8F1FB] text-[#006DBB]')}</div>}
      </div>
      <ul className="divide-y divide-[#EEF2F7] max-h-[50vh] overflow-y-auto">{evs.map((e, i) => <EvLine key={i} e={e} showWho onOpenRecord={onOpenRecord} />)}</ul>
    </div>
  );
};
