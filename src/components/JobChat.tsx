/**
 * İş penceresinin içindeki konuşma (ChatSplit): telefonda "Bilgiler / Konuşma" sekmesi; tablet ve bilgisayarda köşede baloncuk,
 * dokununca küçük mesaj kutusu bilgilerin üstünde açılır (yan panel yok, kullanıcı istemedi).
 * Sağlayıcı (JobChatContext) yoksa yalnız içerik çizilir.
 */
import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Clock, FileSpreadsheet, Loader2, MessageCircle, Paperclip, RotateCcw, Send, X } from 'lucide-react';
import { JobMessage, JobRef, asksSomething, canEditMsg, cariId, isGenel, isAnswered, isOpenQ, isRevise, lastReply, lastTermin, openAsk, openGot, openWait, srcLabel, useJobChat } from '../lib/jobChat';
import { fileUrl } from '../lib/requests';
import { localDay } from '../lib/dates';
import { TalkBubble } from './TalkBubble';
import { sendTyping, stopTyping, useTyping } from '../lib/typing';

/** Hazır sorular (cevap elle yazılır; hazır cevap düğmesi yok, kullanıcı istemedi) */
const ASK: Record<string, string> = {
  termin: 'Termin ne?', stok: 'Stokta var mı?', fiyat: 'Fiyat güncel mi?', muadil: 'Muadili var mı?', yol: 'Yola çıktı mı?', ne_zaman: 'Teklif ne zaman hazır olur?',
};
/** Termin cevabında yazılan süre ("1 hafta", "2-3 gün") tarihe çevrilir */
const dueOf = (t: string) => {
  const m = t.toLocaleLowerCase('tr').match(/(?:(\d{1,3})\s*[-–]\s*)?(\d{1,3})\s*(gün|hafta|ay)/);
  if (!m) return undefined;
  const d = new Date(); d.setDate(d.getDate() + +m[2] * (m[3] === 'gün' ? 1 : m[3] === 'hafta' ? 7 : 30)); return localDay(d);
};
const trDay = (iso: string) => iso.split('-').reverse().join('.');
export const at = (iso: string) => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };

export const pill = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold whitespace-nowrap';

/** Listelerde küçük rozet: cevap ver / cevap bekliyor / mesaj sayısı */
export const ChatTag: React.FC<{ job: JobRef }> = ({ job }) => {
  const chat = useJobChat();
  const l = chat?.of(job);
  if (!chat || !l?.length) return null;
  if (openAsk(l, chat.meId).length) return <span className={`${pill} bg-rose-600 text-white`}><MessageCircle className="w-3 h-3" />Cevap ver</span>;
  if (openGot(l, chat.meId).length) return <span className={`${pill} bg-sky-100 text-sky-800`}><MessageCircle className="w-3 h-3" />Cevap geldi</span>;
  if (openWait(l, chat.meId).length) return <span className={`${pill} bg-amber-100 text-amber-800`}><Clock className="w-3 h-3" />Cevap bekliyor</span>;
  return <span className={`${pill} bg-[#EAF5FC] text-[#025295]`} title={`${l.length} mesaj`}><MessageCircle className="w-3 h-3" />{l.length}</span>;
};

const AskCtx = createContext<((item: string) => void) | null>(null);
/** Kalemin yanında "Sor": konuşma o kalemle açılır */
export const AskItem: React.FC<{ item: string }> = ({ item }) => {
  const ask = useContext(AskCtx);
  if (!ask) return null;
  return (
    <button type="button" onClick={e => { e.stopPropagation(); ask(item); }} aria-label={`${item} için sor`}
      className="shrink-0 inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#cfe3f3] bg-white text-[12px] font-bold text-[#025295] hover:bg-[#EAF5FC]">
      <MessageCircle className="w-3.5 h-3.5" /> Sor
    </button>
  );
};

const WIDE = '(min-width: 1024px)';
export const useWide = (q = WIDE) => {
  const [w, setW] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q), f = () => setW(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, [q]);
  return w;
};

export const ChatSplit: React.FC<{ job: JobRef; children: React.ReactNode; className?: string; /** Konuşmada "Kalem seç" listesi */ items?: string[] }> = ({ job, children, className = '', items }) => {
  const chat = useJobChat();
  const big = useWide('(min-width: 640px)');
  const [pane, setPane] = useState<'info' | 'chat'>('info');
  const [item, setItem] = useState('');
  const list = chat?.of(job) || [];
  useEffect(() => { setItem(''); setPane('info'); }, [job.requestId, job.quoteId, job.purchaseId]);
  const ask = useMemo(() => (i: string) => { setItem(i); setPane('chat'); }, []);
  if (!chat) return <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${className}`}>{children}</div>;
  const asks = openAsk(list, chat.meId), got = openGot(list, chat.meId)[0], first = asks[0] || got || openWait(list, chat.meId)[0], termin = lastTermin(list);
  // Baloncuktaki sayı: cevap bekleyen sorular, yoksa okunmamış mesajlar
  const badge = asks.length || list.filter(m => m.toUser === chat.meId && !m.readAt).length;
  return (
    <AskCtx.Provider value={ask}>
      {!big && (
        <div className="flex border-b border-slate-200 bg-white shrink-0" role="tablist">
          {(['info', 'chat'] as const).map(p => (
            <button key={p} type="button" role="tab" aria-selected={pane === p} onClick={() => setPane(p)}
              className={`relative flex-1 h-11 text-sm font-bold inline-flex items-center justify-center gap-1.5 ${pane === p ? 'text-[#006DBB]' : 'text-slate-500'}`}>
              {p === 'info' ? 'Bilgiler' : <>Konuşma {asks.length ? <span className="min-w-5 h-5 px-1.5 rounded-full bg-rose-600 text-white text-[11px] flex items-center justify-center">{asks.length}</span> : list.length ? `(${list.length})` : ''}</>}
              {pane === p && <span className="absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-[#006DBB]" />}
            </button>
          ))}
        </div>
      )}
      <div className="relative flex-1 min-h-0 flex sm:min-h-[min(480px,62vh)]">
        {(big || pane === 'info') && (
          <div className="flex-1 min-w-0 flex flex-col min-h-0">
            <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${className}`}>
              {!big && first && (
                <button type="button" onClick={() => setPane('chat')} className="w-full text-left flex items-center gap-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 px-3 py-2.5 text-[13px]">
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span className="flex-1 min-w-0 break-words"><b>{asks.length ? `${first.authorName} sordu` : got ? 'Cevap geldi' : 'Cevap bekliyor'}:</b> {first.item ? `${first.item} · ` : ''}{first.body}</span>
                  <b className="shrink-0">{asks.length ? 'Cevapla' : 'Aç'}</b>
                </button>
              )}
              {termin && (
                <div className="flex items-center gap-2 rounded-xl bg-[#E6F7F4] text-[#064e43] px-3 py-2.5 text-[13px]">
                  <Clock className="w-4 h-4 shrink-0" />
                  <span className="flex-1 min-w-0 break-words"><b>Termin: {termin.body}</b>{termin.due ? ` · ${trDay(termin.due)}` : ''}<span className="block text-[11.5px] opacity-80">{termin.authorName} yazdı, {at(termin.createdAt)}</span></span>
                </div>
              )}
              {children}
              {/* Son satır baloncuğun altında kalmasın */}
              {big && <div className="h-12" aria-hidden />}
            </div>
            {!big && (
              <div className="shrink-0 border-t border-slate-200 bg-white px-3 pt-2 pb-safe">
                <button type="button" onClick={() => setPane('chat')} className="mb-2 w-full h-11 rounded-full bg-slate-100 text-slate-600 text-sm px-4 flex items-center gap-2"><MessageCircle className="w-4 h-4" /> Bu iş hakkında sor…</button>
              </div>
            )}
          </div>
        )}
        {big && pane === 'info' && (
          <button type="button" onClick={() => setPane('chat')} aria-label="Bu iş hakkında mesaj yaz" title="Mesaj yaz"
            className="absolute right-4 bottom-4 z-20 w-14 h-14 rounded-full bg-[#006DBB] hover:bg-[#025295] text-white shadow-lg flex items-center justify-center">
            <MessageCircle className="w-6 h-6" />
            {badge > 0 && <span className="absolute -top-1 -right-1 min-w-6 h-6 px-1.5 rounded-full bg-rose-600 border-2 border-white text-[11px] font-bold flex items-center justify-center">{badge}</span>}
          </button>
        )}
        {pane === 'chat' && (
          <div role={big ? 'dialog' : undefined} aria-label={big ? 'Mesaj' : undefined}
            className={`flex flex-col min-h-0 ${big ? 'absolute right-3 bottom-3 z-20 w-[380px] max-w-[calc(100%-24px)] h-[min(460px,calc(100%-24px))] rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden' : 'flex-1 min-w-0'}`}>
            {big && (
              <div className="shrink-0 flex items-center gap-2 bg-[#025295] text-white pl-4 pr-1 h-11">
                <MessageCircle className="w-4 h-4" /><b className="flex-1 text-sm">Mesaj</b>
                <button type="button" onClick={() => { setPane('info'); setItem(''); }} aria-label="Mesajı kapat" className="w-10 h-10 flex items-center justify-center rounded-xl hover:bg-white/15"><X className="w-4 h-4" /></button>
              </div>
            )}
            <Conversation key={`${job.requestId || ''}${job.quoteId || ''}${job.purchaseId || ''}`} job={job} list={list} item={item} setItem={setItem} items={items} />
          </div>
        )}
      </div>
    </AskCtx.Provider>
  );
};

const isImg = (t?: string) => !!t?.startsWith('image/');
export const FileLink: React.FC<{ f: NonNullable<JobMessage['file']> }> = ({ f }) => {
  const [url, setUrl] = useState('');
  useEffect(() => { let off = false; fileUrl(f.path).then(u => { if (!off) setUrl(u); }, () => undefined); return () => { off = true; }; }, [f.path]);
  return (
    <a href={url || undefined} target="_blank" rel="noopener noreferrer" className="block mt-1">
      {isImg(f.type) && url ? <img src={url} alt={f.name} className="max-h-52 rounded-xl" /> : (
        <span className="flex items-center gap-1.5 rounded-lg bg-slate-900/5 px-2.5 py-2 text-[12.5px] font-semibold text-[#025295]"><FileSpreadsheet className="w-4 h-4 shrink-0" /><span className="min-w-0 break-all">{f.name}</span></span>
      )}
    </a>
  );
};

/** Silmeden önce yerinde sorulur (yalnız yönetici) */
export const RemoveAsk: React.FC<{ text: string; onYes: () => Promise<void>; onNo: () => void; onError: (s: string) => void }> = ({ text, onYes, onNo, onError }) => {
  const [busy, setBusy] = useState(false);
  return (
    <div className="mt-2 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-left">
      <div className="text-[12.5px] font-bold text-rose-800">{text}</div>
      <div className="mt-1.5 flex gap-1.5">
        <button type="button" disabled={busy} onClick={e => { e.stopPropagation(); setBusy(true); onYes().catch(() => { setBusy(false); onError('Silinemedi, internet bağlantınızı kontrol edip tekrar deneyin.'); }); }} className="h-9 px-3 rounded-full bg-rose-600 text-white text-[12.5px] font-bold disabled:opacity-50">{busy ? 'Siliniyor…' : 'Evet, sil'}</button>
        <button type="button" disabled={busy} onClick={e => { e.stopPropagation(); onNo(); }} className="h-9 px-3 rounded-full bg-white border border-slate-200 text-slate-700 text-[12.5px] font-bold">Vazgeç</button>
      </div>
    </div>
  );
};

/** İş konuşmasında tek mesaj: Sohbet balonu (kaydırarak cevap, basılı tutunca menü, tikler) + soru takibi */
export const Bubble: React.FC<{ m: JobMessage; list: JobMessage[]; name?: boolean; first?: boolean; answering?: boolean; onAnswer?: () => void; onReply: (m: JobMessage) => void; onError: (s: string) => void }> = ({ m, list, name = true, first, answering, onAnswer, onReply, onError }) => {
  const chat = useJobChat()!;
  const me = m.createdBy === chat.meId, q = m.replyTo ? list.find(x => x.id === m.replyTo) : undefined, open = m.isQuestion && !m.doneAt, rev = isRevise(m);
  const got = open && !rev && isAnswered(list, m);
  // Son cevabın altında karar soranda: soru ancak "Tamam, bitti" ile kapanır
  const decide = !me && isOpenQ(q) && q!.createdBy === chat.meId && lastReply(list, q!) === m;
  const [busy, setBusy] = useState(false);
  const act = async (f: () => Promise<unknown>) => { if (busy) return; setBusy(true); try { await f(); } catch { onError('Olmadı, internet bağlantınızı kontrol edip tekrar deneyin.'); } finally { setBusy(false); } };
  const top = (rev || m.item) && <>
    {rev && <div className="text-[12px] font-extrabold text-rose-700 flex items-center gap-1"><RotateCcw className="w-3 h-3" />{m.isQuestion ? 'Revize istendi' : 'Revize'}</div>}
    {m.item && <div className="text-[12px] rounded-lg bg-slate-900/5 text-slate-700 px-2 py-1 my-1">Kalem: {m.item}</div>}
  </>;
  const foot = (m.isQuestion || decide) && <>
    {m.isQuestion && (
      <div className="mt-1.5 flex items-center gap-2 flex-wrap">
        {got ? <span className={`${pill} bg-sky-100 text-sky-800`}><MessageCircle className="w-3 h-3" />{me ? 'Cevap geldi' : 'Cevap yazıldı'}</span> : open ? <span className={`${pill} bg-amber-100 text-amber-800`}><Clock className="w-3 h-3" />{rev ? 'Düzeltme bekliyor' : 'Cevap bekliyor'}</span>
          : <span className={`${pill} bg-emerald-100 text-emerald-800`}><Check className="w-3 h-3" />{rev ? 'Tamamlandı' : list.some(x => x.replyTo === m.id && x.createdBy !== m.createdBy) ? 'Cevaplandı' : 'Kapandı'}</span>}
        {open && me && !rev && !got && !m.local && <button type="button" onClick={() => { chat.close(m.id).catch(() => onError('Kapatılamadı, tekrar deneyin.')); }} className="text-[12.5px] font-bold text-[#025295] py-1">Gerek kalmadı</button>}
        {open && onAnswer && !answering && <button type="button" onClick={onAnswer} className="text-[12.5px] font-bold text-[#025295] py-1">Cevapla</button>}
      </div>
    )}
    {decide && (
      <div className="mt-2 flex gap-1.5 flex-wrap">
        <button type="button" disabled={busy} onClick={() => act(() => chat.close(q!.id))} className="h-9 px-3 rounded-full bg-emerald-600 text-white text-[12.5px] font-bold inline-flex items-center gap-1 disabled:opacity-50"><Check className="w-3.5 h-3.5" />Tamam, bitti</button>
        <button type="button" disabled={busy} onClick={() => { chat.say({ requestId: m.requestId, quoteId: m.quoteId, purchaseId: m.purchaseId, src: m.src }, { body: 'Hâlâ bekliyorum', replyTo: q!.id }); }} className="h-9 px-3 rounded-full bg-amber-100 text-amber-900 text-[12.5px] font-bold inline-flex items-center gap-1 disabled:opacity-50"><Clock className="w-3.5 h-3.5" />Hâlâ bekliyorum</button>
      </div>
    )}
  </>;
  return <TalkBubble m={m} q={q} meId={chat.meId} name={name} first={first} top={top} foot={foot} tail={m.due && <span className="text-slate-600"> · {trDay(m.due)}</span>} time={`${srcLabel(m)} · ${at(m.createdAt)}`}
    onReply={onReply} edit={canEditMsg(m, q) ? chat.edit : undefined} retry={chat.retry} remove={chat.remove} onError={onError} />;
};

/** Kaydırılan mesaj bana sorulan açık soruysa (ya da onun "Hâlâ bekliyorum"uysa) o soru cevaplanır; değilse mesaj alıntılanır */
export const replyTarget = (m: JobMessage, asks: JobMessage[]) => asks.find(q => q.id === m.id || (q.id === m.replyTo && m.createdBy === q.createdBy));

const REVISE_CHIPS = ['Fiyat yanlış', 'Eksik ürün', 'Yanlış ürün', 'İskonto', 'Vade / ödeme', 'Adet / birim'];

/** "yazıyor…" için konuşmanın anahtarları; düz sohbetin hepsi tek konuşmadır */
export const typingKeys = (j: Pick<JobRef, 'quoteId' | 'requestId' | 'purchaseId'>) => (isGenel(j.quoteId) ? ['genel'] : [j.quoteId, j.requestId, j.purchaseId].filter((x): x is string => !!x));
/** Biri yazıyorsa "Sıla yazıyor…", değilse verilen içerik */
export const TypingOr: React.FC<{ keys: string[]; children?: React.ReactNode }> = ({ keys, children }) => {
  const who = useTyping(keys);
  return who ? <span className="font-bold text-emerald-700" aria-live="polite">{who} yazıyor<span className="typing-dots" aria-hidden><i>.</i><i>.</i><i>.</i></span></span> : <>{children}</>;
};
/** Konuşmanın sonunda, gelecek mesajın yerinde üç noktalı balon (WhatsApp gibi). Sondaysak görünsün diye liste aşağı iner; yukarıda okuyanı oynatmaz */
export const TypingBubble: React.FC<{ keys: string[] }> = ({ keys }) => {
  const who = useTyping(keys);
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const b = el.current?.parentElement;
    if (b && b.scrollHeight - b.scrollTop - b.clientHeight < el.current!.offsetHeight + 90) b.scrollTop = b.scrollHeight;
  }, [who]);
  if (!who) return null;
  return (
    <div ref={el} role="status" aria-label={`${who} yazıyor`} className="chat-in self-start rounded-2xl rounded-bl-md bg-white border border-slate-100 px-3 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.08)]">
      <div className="text-[11.5px] font-extrabold text-[#025295]">{who}</div>
      <div className="typing-bubble flex items-center gap-1 h-5" aria-hidden><i /><i /><i /></div>
    </div>
  );
};
/** Tarayıcı kutuyu kendi büyütüyorsa her harfte ölçüm yapılmaz (uzun konuşmada yazarken takılıyordu) */
const GROWS = typeof CSS !== 'undefined' && !!CSS.supports?.('field-sizing', 'content');

/** Yazma kutusu: hazır sorular, dosya, (Mesajlar'da) revize */
export const Composer: React.FC<{
  job: JobRef; list: JobMessage[]; item: string; setItem: (s: string) => void; reply: string; setReply: (s: string) => void;
  /** Hazır sorular gösterilsin (konu seçili) */
  quick?: boolean; placeholder?: string; err: string; setErr: (s: string) => void; onSent?: (m?: JobMessage) => void;
  /** Alıntılanan (cevap verilen) mesaj */
  quote?: JobMessage | null; onQuoteClear?: () => void;
  /** Revize iste: talebi revizeye çevirir (yoksa düğme çıkmaz) */
  revise?: { hint: string; run: (note: string) => Promise<void> };
}> = ({ job, list, item, setItem, reply, setReply, quick = true, placeholder, err, setErr, onSent, revise, quote, onQuoteClear }) => {
  const chat = useJobChat()!;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  // Düz sohbet: soru/cevap takibi yok, yazılan düz mesajdır
  const plain = isGenel(job.quoteId);
  const asks = plain ? [] : openAsk(list, chat.meId);
  const target = item || rev || quote || reply === 'yeni' ? null : asks.find(m => m.id === reply) || asks[0] || null;
  const topic = !!cariId(job.quoteId) || isGenel(job.quoteId);
  const kinds = topic ? [] : item ? ['termin', 'stok', 'muadil', 'fiyat'] : job.src === 'siparis' ? ['yol', 'termin'] : job.quoteId ? ['termin', 'stok', 'fiyat'] : ['ne_zaman', 'termin', 'stok'];
  useEffect(() => { setRev(false); }, [job.quoteId, job.requestId, job.purchaseId]);

  useEffect(() => stopTyping, []);
  useLayoutEffect(() => { if (quote) { setRev(false); ta.current?.focus(); } }, [quote]);
  useLayoutEffect(() => { if (reply && reply !== 'yeni') ta.current?.focus(); }, [reply]);

  const done = (sent: string) => {
    stopTyping();
    setText(t => (t === sent ? '' : t)); setItem(''); setReply(''); setRev(false);
    if (ta.current) ta.current.style.height = '';
  };
  const go = async (body: string, extra: { qkind?: string; file?: File } = {}) => {
    const b = body.trim();
    if (busy || (!b && !extra.file)) return;
    // Açık soruya yazılan cevaptır; başka mesaj alıntılanıp soru da sorulabilir
    const isAsk = !plain && !target && !isOpenQ(quote) && (!!extra.qkind || asksSomething(b));
    // Soruya bir kez cevap yazılınca sonraki mesajlar düz mesajdır (her satır aynı soruyu alıntılıyordu); yalnız termine sonradan yazılan süre o soruya bağlanır
    const to = target || quote || (plain || isAsk || item || reply === 'yeni' || !dueOf(b) ? null : [...list].reverse().find(q => isOpenQ(q) && q.qkind === 'termin' && q.toUser === chat.meId) || null);
    const msg = { body: b || extra.file?.name || '', item: target ? undefined : item || undefined, replyTo: to?.id, isQuestion: isAsk, qkind: extra.qkind, due: to?.qkind === 'termin' ? dueOf(b) : undefined };
    // Yazı beklemeden ekrana düşer, kutu hemen boşalır (hazır soruda yazılmakta olan metin kalır)
    if (!extra.file && !rev) { setErr(''); const m = chat.say(job, msg); done(extra.qkind ? '' : body); onQuoteClear?.(); onSent?.(m); return; }
    setBusy(true); setErr('');
    try {
      if (rev && revise && !extra.file) { await revise.run(b); done(body); return; }
      const m = await chat.send(job, { ...msg, file: extra.file });
      done(body); onQuoteClear?.(); onSent?.(m);
    } catch (e) { setErr(`Gönderilemedi: ${(e as Error)?.message || 'tekrar deneyin'}`); } finally { setBusy(false); }
  };
  const chip = 'shrink-0 h-9 px-3.5 rounded-full text-[13px] font-bold disabled:opacity-50';
  const quickBtn = (k: string) => <button key={k} type="button" disabled={busy} onClick={() => go(ASK[k], { qkind: k })} className={`${chip} bg-[#EAF5FC] text-[#025295]`}>{ASK[k]}</button>;

  return (
    <>
      {err && <div className="mx-3 mt-2 text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
      {quote && (
        <div className="px-3 pt-2 flex items-center gap-2 text-[12.5px]">
          <span className="flex-1 min-w-0 rounded-lg bg-slate-100 border-l-[3px] border-[#006DBB] px-2.5 py-1.5"><b className="block text-[#025295]">{quote.createdBy === chat.meId ? 'Siz' : quote.authorName}</b><span className="line-clamp-2 break-words">{quote.item ? `${quote.item} · ` : ''}{quote.body}</span></span>
          <button type="button" onClick={onQuoteClear} aria-label="Cevabı bırak" className="w-9 h-9 flex items-center justify-center text-slate-500 shrink-0"><X className="w-4 h-4" /></button>
        </div>
      )}
      {(target || item || rev) && (
        <div className="px-3 pt-2 flex items-center gap-2 text-[12.5px]">
          <span className={`flex-1 min-w-0 break-words rounded-lg px-2.5 py-1.5 ${rev ? 'bg-rose-50 text-rose-800' : 'bg-slate-100'}`}>{rev ? <><b>Revize iste:</b> {revise?.hint}</> : <><b>{target ? 'Cevap' : 'Kalem'}:</b> {target ? `${target.item ? `${target.item} · ` : ''}${target.body}` : item}</>}</span>
          {target ? <button type="button" onClick={() => setReply('yeni')} className="font-bold text-[#025295] shrink-0 h-8">Yeni soru</button>
            : <button type="button" onClick={() => { setItem(''); setRev(false); }} aria-label="Vazgeç" className="w-8 h-8 flex items-center justify-center text-slate-500 shrink-0"><X className="w-4 h-4" /></button>}
        </div>
      )}
      {!target && !item && !rev && !quote && reply === 'yeni' && asks.length > 0 && <div className="px-3 pt-2 text-[12.5px]"><button type="button" onClick={() => setReply('')} className="font-bold text-[#025295]">Bekleyen soruyu cevapla</button></div>}
      {quick && !target && !quote && (rev || !!revise || kinds.length > 0) && (
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar px-3 pt-2">
          {rev ? REVISE_CHIPS.map(c => (
            <button key={c} type="button" onClick={() => { setText(t => (t.includes(c) ? t : `${t.trim()}${t.trim() ? ', ' : ''}${c}`)); ta.current?.focus(); }} className={`${chip} bg-rose-50 text-rose-700`}>{c}</button>
          )) : <>
            {kinds.slice(0, 1).map(quickBtn)}
            {revise && !item && <button type="button" onClick={() => { setRev(true); ta.current?.focus(); }} className={`${chip} bg-rose-50 text-rose-700 inline-flex items-center gap-1`}><RotateCcw className="w-3.5 h-3.5" />Revize iste</button>}
            {kinds.slice(1).map(quickBtn)}
          </>}
        </div>
      )}
      <form onSubmit={e => { e.preventDefault(); go(text); }} className="flex items-end gap-1 px-2 py-2">
        <label className="w-11 h-11 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0" aria-label="Dosya ya da fotoğraf ekle">
          <Paperclip className="w-5 h-5" />
          <input type="file" className="hidden" accept="image/*,.pdf,.xlsx,.xls,.csv,.doc,.docx" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) go(text, { file: f }); }} />
        </label>
        <textarea ref={ta} value={text} rows={1} aria-label="Mesaj" placeholder={rev ? 'Ne düzeltilsin?' : target || quote ? 'Cevabınızı yazın' : placeholder || 'Sorunuzu yazın'}
          onChange={e => { 
            const v = e.target.value; setText(v);
            if (v.trim() && !rev) sendTyping(typingKeys(job)); else stopTyping();
            if (!GROWS) { e.target.style.height = 'auto'; e.target.style.height = `${Math.min(110, e.target.scrollHeight + 2)}px`; }
          }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); go(text); } }}
          className="flex-1 min-w-0 max-h-[110px] [field-sizing:content] resize-none rounded-3xl border border-slate-300 px-4 py-2.5 text-[16px] sm:text-[14px] leading-snug focus:outline-none focus:border-[#006DBB]" />
        <button type="submit" onMouseDown={e => e.preventDefault()} disabled={busy || !text.trim()} aria-label="Gönder" className="w-11 h-11 rounded-full bg-[#006DBB] text-white flex items-center justify-center shrink-0 disabled:opacity-40">{busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}</button>
      </form>
    </>
  );
};

const Conversation: React.FC<{ job: JobRef; list: JobMessage[]; item: string; setItem: (s: string) => void; items?: string[] }> = ({ job, list, item, setItem, items = [] }) => {
  const [picking, setPicking] = useState(false);
  const { meId, load, markRead } = useJobChat()!;
  // Cevaplanacak soru: '' = ilk açık soru, 'yeni' = yeni soru/mesaj
  const [reply, setReply] = useState('');
  const [quote, setQuote] = useState<JobMessage | null>(null);
  const [err, setErr] = useState('');
  const box = useRef<HTMLDivElement>(null);
  // Mesajlar inene kadar "henüz soru yok" yazılmaz
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let on = true;
    setLoading(true);
    load(job).catch(() => { if (on) setErr('Eski mesajlar alınamadı; internet bağlantınızı kontrol edin.'); }).finally(() => { if (on) setLoading(false); });
    return () => { on = false; };
  }, [job.requestId, job.quoteId, job.purchaseId]); // eslint-disable-line react-hooks/exhaustive-deps
  const thread = list[0]?.thread, unread = list.filter(m => m.toUser === meId && !m.readAt).length;
  useEffect(() => {
    if (!thread || !unread) return;
    const f = () => { if (document.visibilityState === 'visible') markRead(thread); };
    f(); document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [thread, unread, markRead]);
  useEffect(() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight; }, [list.length]);
  const asks = openAsk(list, meId);
  const onReply = (m: JobMessage) => { const a = replyTarget(m, asks); setItem(''); setReply(a?.id || ''); setQuote(a ? null : m); };
  const target = item || quote || reply === 'yeni' ? null : asks.find(m => m.id === reply) || asks[0];
  return (
    <>
      <div ref={box} role="log" aria-label="Konuşma" data-chat={thread} className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[#F1F6FC] px-3 py-3 flex flex-col gap-2">
        {!list.length && !loading && !err && (
          <div className="m-auto text-center text-[13px] text-slate-500 px-6">
            <MessageCircle className="w-8 h-8 mx-auto mb-2 text-slate-300" />
            Bu işte henüz soru yok. Aşağıdan sorun; ilgili kişiye bildirim gider, Mesajlar sayfasında da görünür.
          </div>
        )}
        {list.map((m, i) => (
          <Bubble key={m.id} m={m} list={list} first={i === 0} answering={target?.id === m.id} onError={setErr} onReply={onReply}
            onAnswer={asks.includes(m) ? () => onReply(m) : undefined} />
        ))}
        <TypingBubble keys={typingKeys(job)} />
      </div>
      <div className="shrink-0 bg-white border-t border-slate-200 pb-safe">
        {items.length > 0 && !item && !quote && (
          <div className="px-3 pt-2">
            <button type="button" onClick={() => setPicking(v => !v)} aria-expanded={picking} className="h-9 px-3 rounded-lg border border-[#cfe3f3] bg-white text-[12.5px] font-bold text-[#025295]">{picking ? 'Vazgeç' : 'Kalem seç'}</button>
            {picking && (
              <div className="mt-2 max-h-44 overflow-y-auto overscroll-contain rounded-xl border border-slate-200 divide-y divide-slate-100">
                {items.map((x, i) => <button key={i} type="button" onClick={() => { setItem(x); setPicking(false); }} className="w-full text-left px-3 py-2.5 text-[13px] break-words hover:bg-slate-50">{x}</button>)}
              </div>
            )}
          </div>
        )}
        <Composer job={job} list={list} item={item} setItem={setItem} reply={reply} setReply={setReply} err={err} setErr={setErr} quote={quote} onQuoteClear={() => setQuote(null)} />
      </div>
    </>
  );
};
