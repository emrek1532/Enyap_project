import React, { useState } from 'react';
import { BarChart3, ChevronDown, ChevronRight, Cpu, MessageSquareText, Sparkles } from 'lucide-react';
import { Quote, QuoteStatus } from '../types';
import { dayOf } from '../lib/dates';
import { supabase } from '../lib/supabase';
import { quoteTry, useRates } from '../lib/rates';
import { AskLine, AskResult, Rank, Stat, computeAsk, findAsk, fmtMoney, lineCur, lineNet, lineText } from '../lib/askQuery';
import { STATUS_LABEL } from '../lib/constants';

const statusLabel = (s: QuoteStatus) => STATUS_LABEL[s]?.label || s;
const fmtDay = (s: string) => dayOf(s).split('-').reverse().join('.');

// Örnek sorular: hepsi cihazda hesaplanır (yapay zekâya gitmez), sonuncusu hariç
export const EXAMPLES = [
  'Bu ay kaç teklif verdik?',
  'Geçen ay kaç teklif onaylandı?',
  'Bekleyen tekliflerin toplamı ne kadar?',
  'Son 3 ayda kaç adet küresel vana sattık?',
  '2" küresel vanayı en ucuz kaça verdik?',
  'Bu yıl en çok hangi ürünleri teklif ettik?',
  'Bu yıl en çok hangi firmaya teklif verdik?',
];

export type Answer = {
  text: string;
  local: boolean;      // cihazda hesaplandı (yapay zekâ kullanılmadı)
  found: boolean;      // tekliflerde eşleşen kayıt var mı
  lines: AskLine[];    // kaynak satırlar
  quotes: Quote[];     // kaynak teklifler (satır yoksa)
  used: number;        // bakılan satır/teklif sayısı
  chips: string[];     // uygulanan süzgeçler
  price?: string;      // fiyat sorusu: "En son" / "En düşük" / "En yüksek" (cevap kart olarak gösterilir)
  picked?: number;     // baştaki seçilen satır sayısı
  rank?: Rank;         // "en çok" sıralaması (çubuklu liste)
  stats?: Stat[];      // özet kutuları
};

/**
 * Tekliflere soru sorma (RAG): soru cihazda çözülür (tarih, durum, firma, ürün); sayı soruları (kaç teklif, toplam,
 * kaç adet, en son/en düşük/en yüksek fiyat) cihazda hesaplanır, yapay zekâya gidilmez. Serbest sorularda süzülmüş
 * teklif satırları soruyla birlikte yapay zekâya gider (yalnız `ai` izni varsa); cevap yalnızca bu satırlara dayanır.
 */
export function useAsk(quotes: Quote[], customers: string[], ai: boolean) {
  const rates = useRates(quotes);
  const [busy, setBusy] = useState(false);
  const [ans, setAns] = useState<Answer | null>(null);

  const run = async (raw: string): Promise<Answer | null> => {
    const question = raw.trim();
    if (!question || busy) return null;
    setBusy(true); setAns(null);
    const r: AskResult = findAsk(question, quotes, customers);
    const chips = [r.filter.period, r.customer, r.filter.status && statusLabel(r.filter.status)].filter(Boolean) as string[];
    const base = { lines: r.lines.slice(0, 10), quotes: [] as Quote[], used: r.lines.length || r.quotes.length, chips, found: true };
    let out: Answer;
    try {
      // Sayı soruları cihazda hesaplanır
      const c = computeAsk(r, statusLabel, x => quoteTry(x, rates));
      if (c) out = { ...base, text: c.text, local: true, lines: c.lines.slice(0, 10), quotes: c.quotes.slice(0, 10), price: c.price, picked: c.picked, rank: c.rank, stats: c.stats };
      // Eşleşen satır yoksa yapay zekâya hiç gidilmez
      else if (!r.lines.length) out = { ...base, found: false, text: 'Eski tekliflerde eşleşen kayıt yok.', local: true };
      else if (!ai) out = { ...base, text: 'Eski tekliflerde bulduklarım:', local: true };
      else {
        const scope = chips.length ? `SÜZGEÇ (satırlar buna göre seçildi): ${chips.join(' · ')}\n` : '';
        const context = scope + r.lines.slice(0, 80).map(l => lineText(l, statusLabel)).join('\n');
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        const res = await fetch('/api/ai/ask', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ question, context }),
        });
        const o = await res.json().catch(() => null);
        out = res.ok && o?.answer
          ? { ...base, text: o.answer, local: false, used: Math.min(80, r.lines.length) }
          // Kota dolu ya da yapay zekâ cevap veremedi: cihazda bulunan en ilgili satırlar listelenir
          : { ...base, local: true, text: res.status === 429 ? "Yapay zekâ kotası dolu (her gece 03:00'te yenilenir). Kayıtlarda bulduklarım:" : 'Yapay zekâ şu an cevap veremedi. Kayıtlarda bulduklarım:' };
      }
    } catch {
      out = { ...base, text: 'Bağlantı kurulamadı. Kayıtlarda bulduklarım:', local: true };
    }
    setAns(out); setBusy(false);
    return out;
  };

  return { busy, ans, run, clear: () => setAns(null) };
}

const STATUS_DOT: Partial<Record<QuoteStatus, string>> = { onaylandi: 'bg-emerald-500', gonderildi: 'bg-amber-500', iptal: 'bg-slate-400' };
const money2 = (v: number, c: string) => fmtMoney(Math.round(v * 100) / 100, c);

/** Fiyat cevabındaki tek satır: solda ürün ve kime/ne zaman, sağda net fiyat */
const PriceCard: React.FC<{ l: AskLine; tag?: string; strong?: boolean; onOpen?: (q: Quote) => void }> = ({ l, tag, strong, onOpen }) => {
  const cur = lineCur(l);
  const d = l.item.discount || 0;
  return (
    <button type="button" disabled={!onOpen} onClick={() => onOpen?.(l.quote)}
      className={`w-full text-left rounded-xl border px-3 py-2.5 flex items-start gap-3 disabled:cursor-default ${strong ? 'bg-white border-violet-200 shadow-sm' : 'bg-white/60 border-slate-200'} active:bg-violet-50`}>
      <div className="min-w-0 flex-1">
        {tag && <div className="text-[10px] font-black uppercase tracking-wide text-violet-600">{tag}</div>}
        <div className={`leading-snug ${strong ? 'font-bold text-slate-900' : 'font-semibold text-slate-800'} line-clamp-2`}>{l.item.productName}</div>
        <div className="mt-1 text-xs text-slate-600 flex items-center gap-1.5 min-w-0">
          <span className={`w-2 h-2 rounded-full shrink-0 ${STATUS_DOT[l.quote.status] || 'bg-slate-400'}`} title={statusLabel(l.quote.status)} />
          <span className="font-semibold text-slate-700 break-words leading-snug">{l.quote.customerName}</span>
        </div>
        <div className="text-[11px] text-slate-500 tabular-nums">{fmtDay(l.quote.createdAt)} · No {l.quote.quoteNumber} · {statusLabel(l.quote.status)} · {l.item.quantity} {l.item.unit}</div>
      </div>
      <div className="shrink-0 text-right">
        <div className={`tabular-nums ${strong ? 'text-base font-black text-slate-900' : 'text-sm font-bold text-slate-800'}`}>{money2(lineNet(l.item), cur)}</div>
        {d > 0 && <div className="text-[11px] text-slate-500 tabular-nums">liste {money2(l.item.unitPrice, cur)}</div>}
        {d > 0 && <div className="text-[11px] font-bold text-emerald-700">%{d} iskonto</div>}
      </div>
      {onOpen && <ChevronRight className="w-4 h-4 text-slate-300 shrink-0 self-center" />}
    </button>
  );
};

const STAT_TONE: Record<NonNullable<Stat['tone']>, string> = {
  total: 'bg-sky-50 border-sky-100 text-sky-900',
  ok: 'bg-emerald-50 border-emerald-100 text-emerald-800',
  wait: 'bg-amber-50 border-amber-100 text-amber-800',
  off: 'bg-slate-50 border-slate-200 text-slate-600',
};
const STATUS_PILL: Partial<Record<QuoteStatus, string>> = {
  onaylandi: 'bg-emerald-50 text-emerald-700', gonderildi: 'bg-amber-50 text-amber-700', iptal: 'bg-slate-100 text-slate-500',
};

/** "En çok" sıralaması: sıra rozeti, ad, ana değer ve oransal çubuk */
const RankList: React.FC<{ rank: Rank }> = ({ rank }) => {
  const max = Math.max(...rank.rows.map(r => r.v), 1);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <BarChart3 className="w-4 h-4 text-violet-600" />
        <div className="font-extrabold text-slate-900">{rank.title}</div>
        <span className="ml-auto text-[11px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-700">{rank.unit}</span>
      </div>
      <ol className="space-y-1.5">
        {rank.rows.map((r, i) => (
          <li key={r.name} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
            <div className="flex items-start gap-2.5">
              <span className={`mt-0.5 w-6 h-6 shrink-0 rounded-full grid place-items-center text-[11px] font-black ${i === 0 ? 'bg-violet-600 text-white' : i < 3 ? 'bg-violet-100 text-violet-700' : 'bg-slate-100 text-slate-500'}`}>{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-slate-900 leading-snug line-clamp-2">{r.name}</div>
                <div className="text-[11px] text-slate-500 tabular-nums">{r.sub}</div>
              </div>
              <div className="shrink-0 text-right font-black text-slate-900 tabular-nums">{r.main}</div>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 overflow-hidden">
              <div className={`h-full rounded-full ${i === 0 ? 'bg-violet-600' : 'bg-violet-300'}`} style={{ width: `${Math.max(3, (r.v / max) * 100)}%` }} />
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
};

/** Cevap kutusu: süzgeçler, cevap, kaynak teklifler (dokununca açılır) */
export const AskAnswer: React.FC<{ ans: Answer; onOpenQuote?: (q: Quote) => void }> = ({ ans, onOpenQuote }) => {
  const [all, setAll] = useState(false);
  const foot = (
    <p className="text-[11px] text-slate-500 flex items-center gap-1">
      {ans.local ? <><Cpu className="w-3 h-3" /> Cihazda hesaplandı · </> : <><Sparkles className="w-3 h-3" /> Yapay zekâ · </>}
      {ans.used} {ans.lines.length || !ans.quotes.length ? 'teklif satırına' : 'teklife'} bakıldı
    </p>
  );
  const chips = ans.chips.length > 0 && (
    <div className="flex flex-wrap gap-1">
      {ans.chips.map(c => <span key={c} className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white border border-violet-200 text-violet-700">{c}</span>)}
    </div>
  );
  // Fiyat sorusu: aynı bilgi bir kez, kart olarak (yazı + liste tekrarı yok)
  if (ans.price && ans.lines.length) {
    const top = ans.lines.slice(0, ans.picked || 1);
    const rest = ans.lines.slice(top.length);
    return (
      <div className="text-sm space-y-2">
        <div className="flex items-center gap-1.5 flex-wrap px-0.5">
          <span className="text-[11px] font-black uppercase tracking-wide text-violet-700">{ans.price} verilen fiyat</span>
          {ans.chips.map(c => <span key={c} className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-violet-50 border border-violet-200 text-violet-700">{c}</span>)}
        </div>
        <div className="space-y-1.5">
          {top.map(l => <PriceCard key={`${l.quote.id}-${l.item.id}`} l={l} strong onOpen={onOpenQuote} />)}
        </div>
        {rest.length > 0 && (
          <>
            <div className="text-[11px] font-black uppercase tracking-wide text-slate-500 px-0.5 pt-1">Diğer teklifler</div>
            <div className="space-y-1.5">
              {rest.map(l => <PriceCard key={`${l.quote.id}-${l.item.id}`} l={l} onOpen={onOpenQuote} />)}
            </div>
          </>
        )}
        {foot}
      </div>
    );
  }
  const quotes = all ? ans.quotes : ans.quotes.slice(0, 5);
  const lines = all ? ans.lines : ans.lines.slice(0, 5);
  const hidden = ans.quotes.length - quotes.length + ans.lines.length - lines.length;
  return (
    <div className="text-sm rounded-2xl border border-violet-100 bg-white shadow-sm overflow-hidden">
      {/* Başlık: ne sorulduğu (süzgeçler) */}
      <div className="bg-gradient-to-r from-violet-50 to-sky-50 px-3 py-2.5 space-y-1.5 border-b border-violet-100">
        <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-violet-700">
          <MessageSquareText className="w-3.5 h-3.5" /> Eski tekliflerden cevap
        </div>
        {chips}
      </div>
      <div className="p-3 space-y-3">
        {ans.rank ? <RankList rank={ans.rank} />
          : ans.stats ? (
            <div className="grid grid-cols-2 gap-1.5">
              {ans.stats.map((x, i) => (
                <div key={x.label} className={`rounded-xl border px-2.5 py-2 ${STAT_TONE[x.tone || 'total']} ${i === ans.stats!.length - 1 && ans.stats!.length % 2 ? 'col-span-2' : ''}`}>
                  <div className="text-[10px] font-bold uppercase tracking-wide opacity-70">{x.label}</div>
                  <div className="text-lg font-black tabular-nums leading-tight">{x.value}</div>
                </div>
              ))}
            </div>
          )
          : <div className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-800">{ans.text}</div>}
        {(lines.length > 0 || quotes.length > 0) && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-black uppercase tracking-wide text-slate-500">
              {ans.lines.length ? 'Kime kaça verdik' : ans.stats ? 'Son teklifler' : 'Teklifler'}
              {onOpenQuote && <span className="normal-case font-semibold tracking-normal"> · açmak için dokunun</span>}
            </div>
            {lines.map(l => (
              <button key={`${l.quote.id}-${l.item.id}`} type="button" disabled={!onOpenQuote} onClick={() => onOpenQuote?.(l.quote)}
                className="w-full text-left rounded-xl border border-slate-200 bg-white px-3 py-2 flex items-center gap-2 active:bg-violet-50 disabled:cursor-default">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900 break-words leading-snug">{l.quote.customerName}</div>
                  <div className="text-xs text-slate-600 truncate">{l.item.productName}</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">{fmtDay(l.quote.createdAt)} · No {l.quote.quoteNumber} · {l.item.quantity} {l.item.unit}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-bold text-slate-900 tabular-nums">{fmtMoney(l.item.unitPrice, lineCur(l))}</div>
                  {l.item.discount ? <div className="text-[11px] font-bold text-emerald-700">%{l.item.discount} iskonto</div> : null}
                </div>
                {onOpenQuote && <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />}
              </button>
            ))}
            {quotes.map(x => (
              <button key={x.id} type="button" disabled={!onOpenQuote} onClick={() => onOpenQuote?.(x)}
                className="w-full text-left rounded-xl border border-slate-200 bg-white px-3 py-2 flex items-center gap-2 active:bg-violet-50 disabled:cursor-default">
                <span className={`w-2 h-2 rounded-full shrink-0 ${STATUS_DOT[x.status] || 'bg-slate-400'}`} />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900 break-words leading-snug">{x.customerName}</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">{fmtDay(x.createdAt)} · No {x.quoteNumber}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-bold text-slate-900 tabular-nums">{fmtMoney(Math.round(x.totalAmount || 0), x.currency)}</div>
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${STATUS_PILL[x.status] || 'bg-slate-100 text-slate-500'}`}>{statusLabel(x.status)}</span>
                </div>
                {onOpenQuote && <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />}
              </button>
            ))}
            {hidden > 0 && (
              <button type="button" onClick={() => setAll(true)} className="w-full flex items-center justify-center gap-1 rounded-xl border border-dashed border-violet-200 py-1.5 text-xs font-bold text-violet-700">
                {hidden} tane daha göster <ChevronDown className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
        {foot}
      </div>
    </div>
  );
};
