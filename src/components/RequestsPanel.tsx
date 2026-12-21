import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CheckCircle2, ExternalLink, FileSpreadsheet, FileText, Image as ImageIcon, Inbox, Loader2, Paperclip, Send, Trash2, X } from 'lucide-react';
import type { Customer, Quote } from '../types';
import { listCard, SearchBox, UnderlineTabs, NewButton } from './ListUI';
import { foldTr } from '../lib/materials';
import { findCustomer } from '../lib/customers';
import { SuggestInput } from './SuggestInput';
import { formatQuoteAmount } from '../lib/money';
import type { PurchaseOrder } from '../lib/purchases';
import { FlowBar, FlowTimeline, METRIC_LABEL, Metric, PERIODS, Period, ReqFlow, RequestsStats, buildFlow, hitMetric, metricTime, periodRange } from './RequestsStats';
import {
  Assignee, QuoteRequest, REQUEST_STATUS, RequestStatus, createRequest, fetchAssignees, fileUrl, patchRequest, removeRequest,
} from '../lib/requests';

const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 1) return 'şimdi';
  if (m < 60) return `${m} dk önce`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} saat önce`;
  const d = Math.round(h / 24);
  return d === 1 ? 'dün' : `${d} gün önce`;
};

/** Teklif sisteme girilmeden müşteriye WhatsApp'tan yazıyla gönderilip kapatılan talep (notun sonuna eklenir) */
export const WA_SENT = "WhatsApp'tan gönderildi";
export const isWaSent = (r: Pick<QuoteRequest, 'status' | 'note' | 'quoteId'>) => r.status === 'yuklendi' && !r.quoteId && (r.note || '').includes(WA_SENT);

export const RequestPill: React.FC<{ status: RequestStatus; wa?: boolean }> = ({ status, wa }) => (
  <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold border whitespace-nowrap ${REQUEST_STATUS[status].cls}`}>{wa ? WA_SENT : REQUEST_STATUS[status].label}</span>
);

/** Paylaş menüsünden (WhatsApp) gelen yazı / dosya: Talep gir formu dolu açılır */
export interface SharedRequestInput { text?: string; file?: File }

type Tab = 'open' | 'mine' | 'done' | 'cancel';

export const RequestsPanel: React.FC<{
  requests: QuoteRequest[];
  customers: Customer[];
  quotes: Quote[];
  /** Satın alma siparişleri (teklife bağlı sipariş verildiyse "Siparişe alındı" sayılır) */
  purchases?: PurchaseOrder[];
  meId: string;
  assignees: Assignee[];
  canEdit: boolean;
  /** Talep silme yalnız yönetici */
  canDelete?: boolean;
  onSaved: (r: QuoteRequest, opts?: { created?: boolean }) => void;
  onDraft: (draft: Partial<Quote>, req: QuoteRequest) => void;
  onOpenQuote: (quoteId: string) => void;
  /** Excel teklif yükle: dosya talebe eklenir, teklif no'suz teklif açılır (tutar isteğe bağlı) */
  onExcelQuote: (req: QuoteRequest, file: File, amount: number, currency: 'TRY' | 'USD' | 'EUR') => Promise<void>;
  /** Bildirimden açılacak talep */
  openId?: string | null;
  onOpenedId?: () => void;
  /** Sayfa başlığındaki "Talep gir" düğmesi sayacı */
  newRequest?: number;
  shared?: SharedRequestInput | null;
  onSharedUsed?: () => void;
}> = ({ requests, customers, quotes, purchases = [], meId, assignees: given, canEdit, canDelete, onSaved, onDraft, onOpenQuote, onExcelQuote, openId, onOpenedId, newRequest, shared, onSharedUsed }) => {
  const [tab, setTab] = useState<Tab>('open');
  const [q, setQ] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  // Liste açılışta oturum hazır olmadan boş gelebilir: başka kimse yoksa bir kez yeniden iste
  const [fetched, setFetched] = useState<Assignee[] | null>(null);
  const assignees = fetched && fetched.length > given.length ? fetched : given;
  const needAssignees = (formOpen || !!detailId) && !assignees.some(a => a.id !== meId);
  useEffect(() => { if (needAssignees) fetchAssignees().then(setFetched, () => undefined); }, [needAssignees]);
  const names = useMemo(() => new Map(assignees.map(a => [a.id, a.fullName])), [assignees]);

  useEffect(() => { if (newRequest) setFormOpen(true); }, [newRequest]);
  useEffect(() => { if (shared) setFormOpen(true); }, [shared]);
  useEffect(() => {
    if (!openId) return;
    if (requests.some(r => r.id === openId)) { setDetailId(openId); onOpenedId?.(); }
  }, [openId, requests]); // eslint-disable-line react-hooks/exhaustive-deps

  const isOpen = (r: QuoteRequest) => r.status === 'yeni' || r.status === 'hazirlaniyor';
  const counts = {
    open: requests.filter(isOpen).length,
    mine: requests.filter(r => isOpen(r) && r.assignedTo === meId).length,
    done: requests.filter(r => r.status === 'yuklendi').length,
    cancel: requests.filter(r => r.status === 'iptal').length,
  };
  // Özet: dönem + ölçü (kart) + kişi süzgeci; aşama zamanları bellekteki teklif/siparişten
  const [period, setPeriod] = useState<Period>('today');
  const [metric, setMetric] = useState<Metric | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const flows = useMemo(() => {
    const qm = new Map(quotes.map(x => [x.id, x]));
    const po = new Map<string, number[]>();
    for (const o of purchases) if (o.quoteId && o.status !== 'iptal') po.set(o.quoteId, [...(po.get(o.quoteId) || []), Date.parse(o.createdAt)]);
    return new Map<string, ReqFlow>(requests.map(r => [r.id, buildFlow(r, qm, po)]));
  }, [requests, quotes, purchases]);
  const rows = useMemo(() => requests.map(r => ({ r, f: flows.get(r.id)! })), [requests, flows]);
  const range = periodRange(period);
  const matchQ = (r: QuoteRequest) => !q.trim() || foldTr(`${r.customerName} ${r.note || ''} ${r.rawText || ''} ${flows.get(r.id)?.quote?.quoteNumber || ''}`).includes(foldTr(q));
  const byPerson = (r: QuoteRequest) => person === null || (r.assignedTo || '') === person;
  const list = metric
    ? rows.filter(x => hitMetric(metric, x.r, x.f, range) && byPerson(x.r) && matchQ(x.r)).sort((a, b) => metricTime(metric, b.f) - metricTime(metric, a.f)).map(x => x.r)
    : requests.filter(r => (tab === 'open' ? isOpen(r) : tab === 'mine' ? isOpen(r) && r.assignedTo === meId : tab === 'done' ? r.status === 'yuklendi' : r.status === 'iptal'))
      .filter(r => byPerson(r) && matchQ(r));
  const detail = detailId ? requests.find(r => r.id === detailId) || null : null;
  const hhmm = (t: number) => new Date(t).toLocaleString('tr-TR', period === 'today' || period === 'yesterday' ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const STEP: Partial<Record<Metric, string>> = { done: 'Yüklendi', approved: 'Onay', ordered: 'Sipariş', cancel: 'İptal' };

  return (
    <div className={`${listCard} p-3 sm:p-5 space-y-3`}>
      <div className="flex gap-2 items-center">
        <SearchBox value={q} onChange={setQ} placeholder="Firma ya da talepte ara…" className="flex-1" />
        {canEdit && <NewButton label="Talep gir" onClick={() => setFormOpen(true)} />}
      </div>
      <RequestsStats rows={rows} names={names} period={period} onPeriod={setPeriod} metric={metric} onMetric={setMetric} person={person} onPerson={setPerson} />
      {metric || person !== null ? (
        <div className="flex items-center gap-2 flex-wrap rounded-xl bg-[#EAF5FC] px-3 py-2 text-xs text-[#173F73]">
          <b className="text-sm">{metric ? METRIC_LABEL[metric] : 'Talepler'}</b>
          {metric && metric !== 'open' && <span>· {PERIODS.find(p => p.key === period)!.label}</span>}
          {person !== null && <span>· {person ? names.get(person) || '—' : 'Atanmadı'}</span>}
          <span className="font-bold">({list.length})</span>
          <span className="flex-1" />
          <button onClick={() => { setMetric(null); setPerson(null); }} className="px-2.5 py-1 rounded-lg bg-white border border-[#cfe3f3] font-bold inline-flex items-center gap-1"><X className="w-3 h-3" /> Süzgeci kaldır</button>
        </div>
      ) : null}
      {!metric && (
        <UnderlineTabs<Tab> value={tab} onChange={setTab} items={[
          { key: 'open', label: `Açık (${counts.open})` },
          { key: 'mine', label: `Bana atanan (${counts.mine})` },
          { key: 'done', label: `Teklifi yüklenen (${counts.done})` },
          { key: 'cancel', label: `İptal (${counts.cancel})` },
        ]} />
      )}
      {!list.length && (
        <div className="py-10 text-center text-sm text-slate-500">
          <Inbox className="w-8 h-8 mx-auto mb-2 text-slate-300" />
          {metric ? 'Bu dönemde kayıt yok.' : tab === 'open' ? 'Açık talep yok.' : 'Bu bölümde talep yok.'}
          {canEdit && !metric && tab === 'open' && <div className="mt-3"><button onClick={() => setFormOpen(true)} className="px-4 py-2 rounded-xl bg-brand-600 text-white text-sm font-bold">Talep gir</button></div>}
        </div>
      )}
      <div className="divide-y divide-slate-100">
        {list.map(r => {
          const f = flows.get(r.id)!;
          return (
            <button key={r.id} onClick={() => setDetailId(r.id)} className="w-full text-left py-3 px-1 sm:px-2 flex items-start gap-3 hover:bg-brand-50/40 rounded-xl">
              <span className="w-10 h-10 rounded-2xl bg-[#EAF5FC] text-[#006DBB] flex items-center justify-center shrink-0">
                {r.files.some(f => f.type.startsWith('image/')) ? <ImageIcon className="w-5 h-5" /> : r.files.length ? <FileSpreadsheet className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
              </span>
              <span className="flex-1 min-w-0">
                <span className="flex items-center gap-2 flex-wrap">
                  <span className="font-black text-slate-900 break-words leading-snug">{r.customerName}</span>
                  <RequestPill status={r.status} wa={isWaSent(r)} />
                </span>
                {(r.note || r.rawText) && <span className="block text-xs text-slate-600 line-clamp-1">{r.note || r.rawText}</span>}
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  {ago(r.createdAt)} · {names.get(r.createdBy || '') || 'Ekip'}{r.assignedTo ? ` → ${names.get(r.assignedTo) || '—'}` : ''}
                  {r.files.length ? ` · ${r.files.length} dosya` : ''}
                  {metric && STEP[metric] ? ` · ${STEP[metric]} ${hhmm(metricTime(metric, f))}` : ''}
                </span>
                <FlowBar r={r} f={f} />
              </span>
              {f.quote && (
                <span className="text-right shrink-0">
                  {f.quote.quoteNumber && f.quote.quoteNumber !== '-' && <span className="block text-[11px] font-bold text-slate-500">No {f.quote.quoteNumber}</span>}
                  {f.quote.totalAmount > 0 && <span className="block text-sm font-black text-slate-900 tabular-nums whitespace-nowrap">{formatQuoteAmount(f.quote)}</span>}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {formOpen && (
        <RequestForm customers={customers} assignees={assignees} meId={meId} shared={shared || null}
          onClose={() => { setFormOpen(false); onSharedUsed?.(); }}
          onSaved={r => { setFormOpen(false); onSharedUsed?.(); onSaved(r, { created: true }); setDetailId(r.id); }} />
      )}
      {detail && (
        <RequestDetail req={detail} flow={flows.get(detail.id)!} customers={customers} assignees={assignees} names={names} canEdit={canEdit} canDelete={!!canDelete}
          onSaved={r => onSaved(r)} onDraft={d => { setDetailId(null); onDraft(d, detail); }} onOpenQuote={onOpenQuote}
          onExcelQuote={(f, a, c) => onExcelQuote(detail, f, a, c)}
          onClose={() => setDetailId(null)} />
      )}
    </div>
  );
};

/** Pencere kabuğu (koyu lacivert başlık bandı) */
const Modal: React.FC<{ title: string; sub?: string; onClose: () => void; children: React.ReactNode }> = ({ title, sub, onClose, children }) => (
  /* Telefonda tam ekran (müşteri kartı gibi): dosyalar yüklendikçe pencere uzayıp yukarı büyümesin */
  <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-stretch sm:items-center justify-center sm:p-4" onClick={onClose}>
    <div onClick={e => e.stopPropagation()} className="bg-white w-full sm:max-w-2xl sm:rounded-3xl shadow-2xl h-full sm:h-auto sm:max-h-[92vh] overflow-y-auto overscroll-contain">
      <div className="sticky top-0 z-10 bg-gradient-to-r from-[#0B2343] to-[#006DBB] text-white px-4 sm:px-5 py-3.5 pt-safe-3 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-black text-lg break-words leading-snug">{title}</h3>
          {sub && <p className="text-xs text-sky-200/80 truncate">{sub}</p>}
        </div>
        <button onClick={onClose} aria-label="Kapat" className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0"><X className="w-4 h-4" /></button>
      </div>
      <div className="p-4 sm:p-5 space-y-4 text-sm pb-safe">{children}</div>
    </div>
  </div>
);

/** "12.500,50" / "12500.5" → sayı; boşsa 0 */
const parseNum = (s: string) => {
  const t = s.trim().replace(/\s|tl|₺/gi, '');
  if (!t) return 0;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const label = 'block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5';
const input = 'w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-200';

/** Talep gir: müşteri, WhatsApp yazısı / fotoğraf / Excel, kime */
const RequestForm: React.FC<{
  customers: Customer[]; assignees: Assignee[]; meId: string; shared: SharedRequestInput | null;
  onClose: () => void; onSaved: (r: QuoteRequest) => void;
}> = ({ customers, assignees, meId, shared, onClose, onSaved }) => {
  const others = assignees.filter(a => a.id !== meId);
  const [customer, setCustomer] = useState('');
  const [text, setText] = useState(shared?.text || '');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>(shared?.file ? [shared.file] : []);
  const [to, setTo] = useState<string>(others[0]?.id || meId);
  // Kişiler sonradan yüklenirse varsayılanı ilk kişiye çevir (kullanıcı seçim yapmadıysa)
  const picked = useRef(false);
  useEffect(() => { if (!picked.current && others[0] && to === meId) setTo(others[0].id); }, [others, to, meId]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const match = findCustomer(customers, customer);
  // Teklif formundaki gibi: yazdıkça carilerden öneri (kelimelerin hepsi geçen, baştan eşleşen önce), Enter / Tab ile seçilir
  const suggestions = useMemo(() => {
    const q = foldTr(customer.trim());
    if (!q || customers.some(c => foldTr(c.name) === q)) return [];
    const toks = q.split(/\s+/);
    return customers
      .map(c => ({ c, f: foldTr(c.name) }))
      .filter(x => toks.every(t => x.f.includes(t)))
      .sort((a, b) => Number(b.f.startsWith(q)) - Number(a.f.startsWith(q)) || a.f.localeCompare(b.f, 'tr'))
      .slice(0, 8)
      .map(x => x.c);
  }, [customers, customer]);
  // Seçilen dosyalar hemen diziye alınır (input sıfırlanınca liste boşalmasın)
  const add = (l: FileList | null) => { const picked = l ? Array.from(l) : []; if (picked.length) setFiles(f => [...f, ...picked].slice(0, 6)); };

  const save = async () => {
    if (!customer.trim()) { setErr('Müşteriyi seçin.'); return; }
    if (!text.trim() && !files.length) { setErr('Talep yazısı ya da dosya ekleyin.'); return; }
    setErr(''); setBusy(files.length ? 'Dosyalar yükleniyor…' : 'Kaydediliyor…');
    try {
      const r = await createRequest({ customerName: match?.name || customer, note, rawText: text, files, assignedTo: to, status: 'yeni' });
      onSaved(r);
    } catch (e) {
      setErr((e as Error)?.message || 'Kaydedilemedi'); setBusy('');
    }
  };

  return (
    <Modal title="Talep gir" sub="Müşterinin talebini yükleyin; atanan kişiye bildirim gider." onClose={onClose}>
      <div>
        <label className={label}>Müşteri</label>
        <SuggestInput<Customer>
          value={customer}
          placeholder="Yazın, Enter / Tab ile seçin"
          onChange={setCustomer}
          onPick={c => setCustomer(c.name)}
          suggestions={suggestions}
          getKey={c => c.id}
          inputClassName={input}
          autoFocus
          dataAttrs={{ 'data-req-customer': '1' }}
          renderItem={c => (
            <span className="flex items-center justify-between gap-2 text-sm">
              <span className="font-semibold text-slate-800 break-words leading-snug">{c.name}</span>
              <span className="text-xs text-slate-500 shrink-0">{c.city}</span>
            </span>
          )}
        />
        {match && match.status && match.status !== 'aktif' && (
          <p className={`mt-1 text-[11px] font-bold rounded-md px-2 py-1 ${match.status === 'kara_liste' ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-600'}`}>
            {match.status === 'kara_liste' ? '⚠ Bu firma kara listede' : 'Bu firma pasif'}{match.statusNote ? `: ${match.statusNote}` : ''}
          </p>
        )}
        {customer.trim() && !match && !suggestions.length && <p className="text-[11px] text-amber-700 mt-1">Carilerde bu ad yok; doğru yazıldığından emin olun.</p>}
      </div>
      <div>
        <label className={label}>Talep (WhatsApp yazısı)</label>
        <textarea value={text} onChange={e => setText(e.target.value)} rows={5} placeholder={'Müşterinin mesajını yapıştırın (her satıra bir ürün)\nÖr. 10 adet 2" küresel vana\n2 adet 500 lt genleşme tankı'} className={`${input} resize-y`} />
      </div>
      <div>
        <label className={label}>Dosyalar</label>
        <div className="flex flex-wrap gap-2">
          <label className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer hover:bg-slate-50">
            <Camera className="w-4 h-4" /> Fotoğraf çek / seç
            <input type="file" accept="image/*" multiple className="hidden" onChange={e => { add(e.target.files); e.target.value = ''; }} />
          </label>
          <label className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer hover:bg-slate-50">
            <Paperclip className="w-4 h-4" /> Excel / PDF
            <input type="file" accept=".xlsx,.xls,.pdf,application/pdf" multiple className="hidden" onChange={e => { add(e.target.files); e.target.value = ''; }} />
          </label>
        </div>
        {files.length > 0 && (
          <ul className="mt-2 space-y-1">
            {files.map((f, i) => (
              <li key={i} className="flex items-center gap-2 text-xs bg-slate-50 rounded-lg px-2.5 py-1.5">
                {f.type.startsWith('image/') ? <ImageIcon className="w-3.5 h-3.5 text-sky-600" /> : <FileSpreadsheet className="w-3.5 h-3.5 text-[#008F79]" />}
                <span className="flex-1 min-w-0 truncate">{f.name}</span>
                <span className="text-slate-500 tabular-nums">{Math.max(1, Math.round(f.size / 1024))} KB</span>
                <button onClick={() => setFiles(files.filter((_, k) => k !== i))} aria-label="Kaldır" className="p-0.5 text-slate-500 hover:text-rose-600"><X className="w-3.5 h-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <label className={label}>Not (isteğe bağlı)</label>
        <input value={note} onChange={e => setNote(e.target.value)} placeholder="Ör. acil, proje fiyatı, peşin" className={input} />
      </div>
      <div>
        <label className={label}>Kim hazırlasın?</label>
        <div className="flex flex-wrap gap-2">
          {others.map(a => (
            <button key={a.id} type="button" onClick={() => { picked.current = true; setTo(a.id); }}
              className={`px-3 py-2 rounded-xl border text-sm font-bold ${to === a.id ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-700 border-slate-200'}`}>{a.fullName}</button>
          ))}
          <button type="button" onClick={() => { picked.current = true; setTo(meId); }}
            className={`px-3 py-2 rounded-xl border text-sm font-bold ${to === meId ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-700 border-slate-200'}`}>Ben hazırlayacağım</button>
        </div>
      </div>
      {err && <div className="text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
      <button onClick={save} disabled={!!busy} className="w-full py-2.5 rounded-xl bg-brand-600 text-white font-bold flex items-center justify-center gap-2 disabled:opacity-50">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} {busy || (to === meId ? 'Kaydet' : 'Kaydet ve gönder')}
      </button>
    </Modal>
  );
};

/** Talep detayı: dosyalar, not; "Teklif gir" ile müşteri dolu teklif formu açılır (PDF'ten / yazıdan doldurulabilir) */
const RequestDetail: React.FC<{
  req: QuoteRequest; flow: ReqFlow; customers: Customer[]; assignees: Assignee[]; names: Map<string, string>; canEdit: boolean; canDelete: boolean;
  onSaved: (r: QuoteRequest) => void; onDraft: (d: Partial<Quote>) => void;
  onOpenQuote: (id: string) => void; onClose: () => void;
  onExcelQuote: (file: File, amount: number, currency: 'TRY' | 'USD' | 'EUR') => Promise<void>;
}> = ({ req, flow, customers, assignees, names, canEdit, canDelete, onSaved, onDraft, onOpenQuote, onExcelQuote, onClose }) => {
  // Excel teklif yükle: dosya + isteğe bağlı tutar
  const [xlsOpen, setXlsOpen] = useState(false);
  const [xls, setXls] = useState<File | null>(null);
  const [amount, setAmount] = useState('');
  const [cur, setCur] = useState<'TRY' | 'USD' | 'EUR'>('TRY');
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  // Dosya bağlantıları yalnız detay açılınca alınır
  useEffect(() => {
    let off = false;
    Promise.all(req.files.map(async f => [f.path, await fileUrl(f.path).catch(() => '')] as const))
      .then(list => { if (!off) setUrls(Object.fromEntries(list)); });
    return () => { off = true; };
  }, [req.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<void>, msg: string) => {
    setErr(''); setBusy(msg);
    try { await fn(); } catch (e) { setErr((e as Error)?.message || 'Olmadı'); } finally { setBusy(''); }
  };
  const patch = (p: Parameters<typeof patchRequest>[1], msg = 'Kaydediliyor…') => run(async () => onSaved(await patchRequest(req.id, p)), msg);
  const city = customers.find(c => c.name === req.customerName)?.city;
  // Müşteri + not dolu teklif formu (kaydedince talebe bağlanır)
  const manualQuote = () => {
    onDraft({ customerName: req.customerName, ...(city ? { city } : {}), ...(req.note ? { notes: `Talep notu: ${req.note}` } : {}) });
    if (req.status === 'yeni') patchRequest(req.id, { status: 'hazirlaniyor' }).then(r => onSaved(r), () => undefined);
  };
  const closed = req.status === 'yuklendi' || req.status === 'iptal';

  return (
    <Modal title={req.customerName} sub={`${names.get(req.createdBy || '') || 'Ekip'} · ${new Date(req.createdAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}`} onClose={onClose}>
      <div className="flex items-center gap-2 flex-wrap">
        <RequestPill status={req.status} wa={isWaSent(req)} />
        {req.quoteId && <button onClick={() => onOpenQuote(req.quoteId!)} className="text-xs font-bold text-brand-700 inline-flex items-center gap-1 hover:underline">Teklifi aç <ExternalLink className="w-3 h-3" /></button>}
        <span className="flex-1" />
        {canEdit && !closed && (
          <select value={req.assignedTo || ''} onChange={e => patch({ assignedTo: e.target.value || null })} className="px-2 py-1.5 rounded-lg border border-slate-200 text-xs bg-white" aria-label="Kim hazırlasın">
            <option value="">— atanmadı —</option>
            {assignees.map(a => <option key={a.id} value={a.id}>{a.fullName}</option>)}
          </select>
        )}
      </div>
      <FlowTimeline r={req} f={flow} names={names} />
      {req.note && <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-amber-900"><b>Not:</b> {req.note}</div>}
      {req.rawText && (
        <div>
          <div className={label}>Talep yazısı</div>
          <pre className="whitespace-pre-wrap font-sans text-sm bg-slate-50 rounded-xl px-3 py-2 max-h-48 overflow-y-auto">{req.rawText}</pre>
        </div>
      )}
      {req.files.length > 0 && (
        <div>
          <div className={label}>Dosyalar</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {req.files.map(f => (
              <a key={f.path} href={urls[f.path] || undefined} target="_blank" rel="noopener noreferrer"
                className="block rounded-xl border border-slate-200 overflow-hidden hover:border-brand-300">
                {f.type.startsWith('image/')
                  ? (urls[f.path] ? <img src={urls[f.path]} alt={f.name} className="w-full h-32 object-cover" /> : <div className="h-32 flex items-center justify-center"><Loader2 className="w-4 h-4 animate-spin text-slate-400" /></div>)
                  : <div className="h-32 flex flex-col items-center justify-center gap-1 text-slate-600"><FileSpreadsheet className="w-7 h-7 text-[#008F79]" /><span className="text-[11px] px-2 truncate max-w-full">{f.name}</span></div>}
              </a>
            ))}
          </div>
        </div>
      )}

      {err && <div className="text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
      {canEdit && !closed && (
        <div className="space-y-2">
          <button onClick={manualQuote} disabled={!!busy}
            className="w-full py-2.5 rounded-xl bg-brand-600 text-white font-bold flex items-center justify-center gap-2 disabled:opacity-40">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            {busy || 'Teklif gir'}
          </button>
          <button onClick={() => setXlsOpen(o => !o)} disabled={!!busy}
            className="w-full py-2.5 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-800 font-bold flex items-center justify-center gap-2 disabled:opacity-40">
            <FileSpreadsheet className="w-4 h-4" /> Excel teklif yükle
          </button>
          {xlsOpen && (
            <div className="rounded-2xl border border-emerald-200 bg-white p-3 space-y-2.5">
              <label className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 w-fit">
                <Paperclip className="w-4 h-4" /> {xls ? 'Dosyayı değiştir' : 'Excel dosyasını seç'}
                <input type="file" accept=".xlsx,.xls,.csv,.pdf,application/pdf" className="hidden" onChange={e => { setXls(e.target.files?.[0] || null); e.target.value = ''; }} />
              </label>
              {xls && <div className="flex items-center gap-2 text-xs bg-slate-50 rounded-lg px-2.5 py-1.5"><FileSpreadsheet className="w-3.5 h-3.5 text-[#008F79]" /><span className="flex-1 min-w-0 truncate">{xls.name}</span></div>}
              <div>
                <div className="text-[11px] font-bold text-slate-600 mb-1">Teklif tutarı (isteğe bağlı, KDV dahil)</div>
                <div className="flex gap-2">
                  <input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" placeholder="Boş bırakılabilir" className={`${input} flex-1`} />
                  <select value={cur} onChange={e => setCur(e.target.value as 'TRY')} className="px-2 rounded-xl border border-slate-200 text-sm bg-white">
                    <option value="TRY">TL</option><option value="USD">USD</option><option value="EUR">EUR</option>
                  </select>
                </div>
              </div>
              <button disabled={!xls || !!busy} onClick={() => xls && run(async () => { await onExcelQuote(xls, parseNum(amount), cur); onClose(); }, 'Yükleniyor…')}
                className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-bold flex items-center justify-center gap-2 disabled:opacity-40">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />} {busy || 'Yükle ve talebi kapat'}
              </button>
              <p className="text-[11px] text-slate-500">Teklif no verilmez; teklif Teklifler'de görünür, Excel dosyası bu talepte saklanır.</p>
            </div>
          )}
          <div className="flex gap-2 text-xs">
            {req.status === 'yeni' && <button onClick={() => patch({ status: 'hazirlaniyor' })} disabled={!!busy} className="px-3 py-1.5 rounded-lg border border-slate-200 font-bold">Hazırlıyorum</button>}
            <button onClick={() => { if (confirm('Talep iptal edilsin mi?')) patch({ status: 'iptal' }); }} disabled={!!busy} className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 font-bold">Talebi iptal et</button>
          </div>
          <p className="text-[11px] text-slate-500">Teklif gir: müşteri ve talep notu dolu teklif formu açılır. Formda "PDF'ten doldur" kullanılabilir. Kaydedince talep "Teklif yüklendi" olur. Teklifi müşteriye Excel olarak gönderdiyseniz "Excel teklif yükle" ile dosyayı yükleyin; teklif no'suz teklif açılır.</p>
        </div>
      )}
      {(canEdit || canDelete) && (
        <div className="flex items-center justify-between gap-2">
          {canEdit && req.status === 'iptal' ? <button onClick={() => patch({ status: 'yeni' })} className="text-xs font-bold text-brand-700">Talebi yeniden aç</button>
            : canEdit && isWaSent(req) ? <button onClick={() => patch({ status: 'hazirlaniyor', note: (req.note || '').replace(` · ${WA_SENT}`, '').replace(WA_SENT, '') })} className="text-xs font-bold text-brand-700">Talebi yeniden aç</button> : <span />}
          {canDelete && <button onClick={() => { if (confirm(`"${req.customerName}" talebi silinsin mi?`)) run(async () => { onSaved(await removeRequest(req.id)); onClose(); }, 'Siliniyor…'); }}
            disabled={!!busy} className="text-xs font-bold text-rose-700 inline-flex items-center gap-1"><Trash2 className="w-3.5 h-3.5" /> Talebi sil</button>}
        </div>
      )}
    </Modal>
  );
};
