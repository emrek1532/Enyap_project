/**
 * İş penceresinin içindeki konuşma: ChatSplit pencereyi ikiye böler (telefonda "Bilgiler / Konuşma" sekmesi, geniş ekranda yan yana).
 * Sağlayıcı (JobChatContext) yoksa yalnız içerik çizilir.
 */
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckCheck, Clock, FileSpreadsheet, Loader2, MessageCircle, Paperclip, Send, X } from 'lucide-react';
import { JobMessage, JobRef, SRC_LABEL, Thread, lastTermin, openAsk, openWait, useJobChat } from '../lib/jobChat';
import { fileUrl } from '../lib/requests';
import { localDay } from '../lib/dates';
import { listCard } from './ListUI';

/** Hazır sorular ve tek dokunuşluk cevapları */
const ASK: Record<string, { q: string; a: string[] }> = {
  termin: { q: 'Termin ne?', a: ['Stokta', '2-3 gün', '1 hafta', '2 hafta', '1 ay'] },
  stok: { q: 'Stokta var mı?', a: ['Var', 'Yok', 'Bir kısmı var'] },
  fiyat: { q: 'Fiyat güncel mi?', a: ['Evet, güncel', 'Zam geldi, düzelteceğim'] },
  muadil: { q: 'Muadili var mı?', a: ['Yok', 'Var, ekliyorum'] },
  yol: { q: 'Yola çıktı mı?', a: ['Çıktı', 'Henüz çıkmadı'] },
  ne_zaman: { q: 'Teklif ne zaman hazır olur?', a: ['1 saate hazır', 'Bugün', 'Yarın'] },
};
const DAYS: Record<string, number> = { '2-3 gün': 3, '1 hafta': 7, '2 hafta': 14, '1 ay': 30 };
const dueOf = (a: string) => { if (!(a in DAYS)) return undefined; const d = new Date(); d.setDate(d.getDate() + DAYS[a]); return localDay(d); };
const trDay = (iso: string) => iso.split('-').reverse().join('.');
const at = (iso: string) => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };

const pill = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold whitespace-nowrap';

/** Listelerde küçük rozet: cevap ver / cevap bekliyor / mesaj sayısı */
export const ChatTag: React.FC<{ job: JobRef }> = ({ job }) => {
  const chat = useJobChat();
  const l = chat?.of(job);
  if (!chat || !l?.length) return null;
  if (openAsk(l, chat.meId).length) return <span className={`${pill} bg-rose-600 text-white`}><MessageCircle className="w-3 h-3" />Cevap ver</span>;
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
const useWide = () => {
  const [w, setW] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => { const m = matchMedia(WIDE), f = () => setW(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return w;
};

/** Pencere kutusuna eklenen boyut sınıfı: geniş ekranda iki sütun sığsın */
export const chatBox = 'lg:max-w-6xl lg:h-[90vh]';

export const ChatSplit: React.FC<{ job: JobRef; children: React.ReactNode; className?: string }> = ({ job, children, className = '' }) => {
  const chat = useJobChat();
  const wide = useWide();
  const [pane, setPane] = useState<'info' | 'chat'>('info');
  const [item, setItem] = useState('');
  const list = chat?.of(job) || [];
  const key = list[0]?.thread;
  useEffect(() => { setItem(''); }, [job.requestId, job.quoteId, job.purchaseId]);
  // Bildirimden ya da Mesajlar'dan gelindiyse doğrudan konuşma
  const focus = chat?.focus, clearFocus = chat?.clearFocus;
  useEffect(() => {
    if (focus && [key, job.quoteId, job.requestId, job.purchaseId].includes(focus)) { setPane('chat'); clearFocus?.(); }
  }, [focus, key, job.quoteId, job.requestId, job.purchaseId, clearFocus]);
  const ask = useMemo(() => (i: string) => { setItem(i); setPane('chat'); }, []);
  if (!chat) return <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${className}`}>{children}</div>;
  const asks = openAsk(list, chat.meId), first = asks[0] || openWait(list, chat.meId)[0], termin = lastTermin(list);
  return (
    <AskCtx.Provider value={ask}>
      {!wide && (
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
      <div className="flex-1 min-h-0 flex">
        {(wide || pane === 'info') && (
          <div className="flex-1 min-w-0 flex flex-col min-h-0">
            <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${className}`}>
              {!wide && first && (
                <button type="button" onClick={() => setPane('chat')} className="w-full text-left flex items-center gap-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 px-3 py-2.5 text-[13px]">
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span className="flex-1 min-w-0 break-words"><b>{asks.length ? `${first.authorName} sordu` : 'Cevap bekliyor'}:</b> {first.item ? `${first.item} · ` : ''}{first.body}</span>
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
            </div>
            {!wide && (
              <div className="shrink-0 border-t border-slate-200 bg-white px-3 pt-2 pb-safe">
                <button type="button" onClick={() => setPane('chat')} className="mb-2 w-full h-11 rounded-full bg-slate-100 text-slate-600 text-sm px-4 flex items-center gap-2"><MessageCircle className="w-4 h-4" /> Bu iş hakkında sor…</button>
              </div>
            )}
          </div>
        )}
        {(wide || pane === 'chat') && (
          <div className={`flex flex-col min-h-0 ${wide ? 'w-[400px] shrink-0 border-l border-slate-200' : 'flex-1 min-w-0 sm:min-h-[62vh]'}`}>
            <Conversation key={`${job.requestId || ''}${job.quoteId || ''}${job.purchaseId || ''}`} job={job} list={list} item={item} setItem={setItem} />
          </div>
        )}
      </div>
    </AskCtx.Provider>
  );
};

const isImg = (t?: string) => !!t?.startsWith('image/');
const FileLink: React.FC<{ f: NonNullable<JobMessage['file']> }> = ({ f }) => {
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

const Conversation: React.FC<{ job: JobRef; list: JobMessage[]; item: string; setItem: (s: string) => void }> = ({ job, list, item, setItem }) => {
  const chat = useJobChat()!;
  const { meId, load, markRead } = chat;
  const [text, setText] = useState('');
  // Cevaplanacak soru: '' = ilk açık soru, 'yeni' = yeni soru/mesaj
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { load(job).catch(() => setErr('Eski mesajlar alınamadı; internet bağlantınızı kontrol edin.')); }, [job.requestId, job.quoteId, job.purchaseId]); // eslint-disable-line react-hooks/exhaustive-deps
  const thread = list[0]?.thread, unread = list.filter(m => m.toUser === meId && !m.readAt).length;
  useEffect(() => {
    if (!thread || !unread) return;
    const f = () => { if (document.visibilityState === 'visible') markRead(thread); };
    f(); document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [thread, unread, markRead]);
  useEffect(() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight; }, [list.length]);

  const asks = openAsk(list, meId);
  const target = item || reply === 'yeni' ? null : asks.find(m => m.id === reply) || asks[0] || null;
  const kinds = item ? ['termin', 'stok', 'muadil', 'fiyat'] : job.src === 'siparis' ? ['yol', 'termin'] : job.quoteId ? ['termin', 'stok', 'fiyat'] : ['ne_zaman', 'termin', 'stok'];
  const byId = new Map(list.map(m => [m.id, m]));
  const lastMine = [...list].reverse().find(m => m.createdBy === meId);

  const go = async (body: string, extra: { qkind?: string; due?: string; file?: File } = {}) => {
    const b = body.trim();
    if (busy || (!b && !extra.file)) return;
    setBusy(true); setErr('');
    try {
      await chat.send(job, { body: b || extra.file!.name, item: target ? undefined : item || undefined, replyTo: target?.id, isQuestion: !target && (!!extra.qkind || b.includes('?')), ...extra });
      setText(t => (t === body ? '' : t)); setItem(''); setReply('');
      if (ta.current) ta.current.style.height = '';
    } catch (e) { setErr(`Gönderilemedi: ${(e as Error)?.message || 'tekrar deneyin'}`); } finally { setBusy(false); }
  };

  return (
    <>
      <div ref={box} role="log" aria-label="Konuşma" className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[#F1F6FC] px-3 py-3 flex flex-col gap-2">
        {!list.length && (
          <div className="m-auto text-center text-[13px] text-slate-500 px-6">
            <MessageCircle className="w-8 h-8 mx-auto mb-2 text-slate-300" />
            Bu işte henüz soru yok. Aşağıdan sorun; ilgili kişiye bildirim gider.
          </div>
        )}
        {list.map((m, i) => {
          const me = m.createdBy === meId, q = m.replyTo ? byId.get(m.replyTo) : undefined, open = m.isQuestion && !m.doneAt;
          return (
            <div key={m.id} className={`max-w-[86%] rounded-2xl px-3 py-2 text-[14px] leading-snug break-words shadow-[0_1px_2px_rgba(15,23,42,0.08)] ${i === 0 ? 'mt-auto' : ''} ${me ? 'self-end bg-[#D6E9F8] rounded-br-md' : 'self-start bg-white rounded-bl-md'}`}>
              {!me && <div className="text-[11.5px] font-extrabold text-[#025295]">{m.authorName}</div>}
              {m.item && <div className="text-[12px] rounded-lg bg-slate-900/5 text-slate-700 px-2 py-1 my-1">Kalem: {m.item}</div>}
              {q && <div className="text-[12px] rounded-lg bg-slate-900/5 text-slate-700 px-2 py-1 my-1">Cevap: {q.item ? `${q.item} · ` : ''}{q.body}</div>}
              {!(m.file && m.body === m.file.name) && <div className="whitespace-pre-wrap text-slate-900">{m.body}{m.due && <span className="text-slate-600"> · {trDay(m.due)}</span>}</div>}
              {m.file && <FileLink f={m.file} />}
              {m.isQuestion && (
                <div className="mt-1.5 flex items-center gap-2 flex-wrap">
                  {open ? <span className={`${pill} bg-amber-100 text-amber-800`}><Clock className="w-3 h-3" />Cevap bekliyor</span> : <span className={`${pill} bg-emerald-100 text-emerald-800`}><Check className="w-3 h-3" />{list.some(x => x.replyTo === m.id) ? 'Cevaplandı' : 'Kapandı'}</span>}
                  {open && me && <button type="button" onClick={() => chat.close(m.id).catch(() => setErr('Kapatılamadı, tekrar deneyin.'))} className="text-[12.5px] font-bold text-[#025295] py-1">Gerek kalmadı</button>}
                  {open && asks.includes(m) && target?.id !== m.id && <button type="button" onClick={() => { setItem(''); setReply(m.id); ta.current?.focus(); }} className="text-[12.5px] font-bold text-[#025295] py-1">Cevapla</button>}
                </div>
              )}
              <div className="text-[11px] text-slate-500 text-right mt-0.5">{SRC_LABEL[m.src]} · {at(m.createdAt)}{m === lastMine && <> · {m.readAt ? <span className="text-[#025295] font-semibold whitespace-nowrap"><CheckCheck className="w-3 h-3 inline -mt-0.5" /> {m.toName} gördü</span> : m.toName ? `${m.toName} henüz görmedi` : ''}</>}</div>
            </div>
          );
        })}
      </div>
      <div className="shrink-0 bg-white border-t border-slate-200 pb-safe">
        {err && <div className="mx-3 mt-2 text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
        {(target || item) && (
          <div className="px-3 pt-2 flex items-center gap-2 text-[12.5px]">
            <span className="flex-1 min-w-0 break-words rounded-lg bg-slate-100 px-2.5 py-1.5"><b>{target ? 'Cevap' : 'Kalem'}:</b> {target ? `${target.item ? `${target.item} · ` : ''}${target.body}` : item}</span>
            {target ? <button type="button" onClick={() => setReply('yeni')} className="font-bold text-[#025295] shrink-0 h-8">Yeni soru</button>
              : <button type="button" onClick={() => setItem('')} aria-label="Kalemi kaldır" className="w-8 h-8 flex items-center justify-center text-slate-500 shrink-0"><X className="w-4 h-4" /></button>}
          </div>
        )}
        {!target && !item && reply === 'yeni' && asks.length > 0 && <div className="px-3 pt-2 text-[12.5px]"><button type="button" onClick={() => setReply('')} className="font-bold text-[#025295]">Bekleyen soruyu cevapla</button></div>}
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar px-3 pt-2">
          {target ? (ASK[target.qkind || '']?.a || ['Evet', 'Hayır', 'Bakıp döneceğim']).map(a => (
            <button key={a} type="button" disabled={busy} onClick={() => go(a, { due: target.qkind === 'termin' ? dueOf(a) : undefined })} className="shrink-0 h-9 px-3.5 rounded-full bg-[#E0F5F0] text-[#065f50] text-[13px] font-bold disabled:opacity-50">{a}</button>
          )) : kinds.map(k => (
            <button key={k} type="button" disabled={busy} onClick={() => go(ASK[k].q, { qkind: k })} className="shrink-0 h-9 px-3.5 rounded-full bg-[#EAF5FC] text-[#025295] text-[13px] font-bold disabled:opacity-50">{ASK[k].q}</button>
          ))}
        </div>
        <form onSubmit={e => { e.preventDefault(); go(text); }} className="flex items-end gap-1 px-2 py-2">
          <label className="w-11 h-11 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0" aria-label="Dosya ya da fotoğraf ekle">
            <Paperclip className="w-5 h-5" />
            <input type="file" className="hidden" accept="image/*,.pdf,.xlsx,.xls,.csv,.doc,.docx" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) go(text, { file: f }); }} />
          </label>
          <textarea ref={ta} value={text} rows={1} aria-label="Mesaj" placeholder={target ? 'Cevabınızı yazın' : 'Sorunuzu yazın'}
            onChange={e => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(110, e.target.scrollHeight + 2)}px`; }}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); go(text); } }}
            className="flex-1 min-w-0 resize-none rounded-3xl border border-slate-300 px-4 py-2.5 text-[16px] sm:text-[14px] leading-snug focus:outline-none focus:border-[#006DBB]" />
          <button type="submit" disabled={busy || !text.trim()} aria-label="Gönder" className="w-11 h-11 rounded-full bg-[#006DBB] text-white flex items-center justify-center shrink-0 disabled:opacity-40">{busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}</button>
        </form>
      </div>
    </>
  );
};

/** Mesajlar sayfası: sizden cevap bekleyen / cevap beklediğiniz / diğer */
export const MessagesPanel: React.FC<{ onOpen: (t: Thread) => void; quoteNoOf: (quoteId: string) => string | undefined }> = ({ onOpen, quoteNoOf }) => {
  const chat = useJobChat();
  useEffect(() => { chat?.refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const t = chat?.threads || [];
  const groups: [string, Thread[]][] = [
    ['Sizden cevap bekleyen', t.filter(x => x.ask.length)],
    ['Cevap beklediğiniz', t.filter(x => !x.ask.length && x.wait.length)],
    ['Diğer', t.filter(x => !x.ask.length && !x.wait.length)],
  ];
  return (
    <div className="max-w-4xl space-y-4">
      {!t.length && (
        <div className={`${listCard} py-12 px-6 text-center text-sm text-slate-500`}>
          <MessageCircle className="w-9 h-9 mx-auto mb-2 text-slate-300" />
          Son 14 günde mesaj yok. Soru sormak için bir talebi, teklifi ya da siparişi açıp "Konuşma"ya dokunun.
        </div>
      )}
      {groups.filter(g => g[1].length).map(([g, l]) => (
        <section key={g}>
          <h3 className="px-1 mb-1.5 text-[13px] font-black text-[#173F73]">{g} ({l.length})</h3>
          <div className={`${listCard} divide-y divide-slate-100 px-1.5 py-1`}>
            {l.map(x => {
              const m = x.ask[0] || x.wait[0] || x.last, no = m.quoteId ? quoteNoOf(m.quoteId) : undefined;
              return (
                <button key={x.key} type="button" onClick={() => onOpen(x)} className="w-full text-left px-2 py-2.5 flex items-start gap-2.5 rounded-xl hover:bg-brand-50/40">
                  <span className="w-9 h-9 rounded-xl bg-[#EAF5FC] text-[#006DBB] flex items-center justify-center shrink-0"><MessageCircle className="w-4 h-4" /></span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-2 flex-wrap"><span className="text-sm font-black text-slate-900 leading-snug break-words">{x.title}</span><ChatTag job={m} /></span>
                    <span className={`block text-[13px] mt-0.5 break-words line-clamp-2 ${x.unread ? 'font-bold text-slate-900' : 'text-slate-600'}`}>{m.createdBy === chat!.meId ? 'Siz' : m.authorName}: {m.item ? `${m.item} · ` : ''}{m.body}</span>
                    <span className="block text-[11px] text-slate-500 mt-0.5">{at(m.createdAt)} · {SRC_LABEL[m.src]}{no && no !== '-' ? ` · Teklif ${no}` : ''}{x.msgs.length > 1 ? ` · ${x.msgs.length} mesaj` : ''}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
};
