/**
 * Mesaj balonu (WhatsApp gibi; Sohbet ve iş konuşmaları): sağa kaydırınca cevap, basılı tutunca menü (Cevapla / Düzenle / Kopyala / Sil), tikler.
 * Kaydırma React'i çizdirmeden doğrudan transform ile yapılır; balon yalnız kendi mesajı değişince çizilir (memo).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Check, CheckCheck, Clock, Copy, PencilLine, Reply, Trash2 } from 'lucide-react';
import type { JobMessage } from '../lib/jobChat';
import { FileLink, RemoveAsk } from './JobChat';

const HOLD = 450, TRIGGER = 52, MAX = 76;
const btn = 'h-10 px-2 inline-flex items-center gap-1 text-[12.5px] font-bold rounded-xl hover:bg-slate-100 active:bg-slate-100';

/** Tek tik: gönderildi · çift tik: karşı telefona ulaştı · kırmızı çift tik: okundu */
export const Ticks: React.FC<{ m: JobMessage; cls?: string }> = ({ m, cls = 'w-3.5 h-3.5 ml-1' }) => {
  const c = `${cls} inline -mt-0.5`;
  if (m.local) return <Clock role="img" aria-label="Gönderiliyor" className={c} />;
  if (m.readAt) return <CheckCheck role="img" aria-label="Okundu" strokeWidth={2.75} className={`${c} text-red-600`} />;
  if (m.deliveredAt) return <CheckCheck role="img" aria-label="İletildi" className={c} />;
  return <Check role="img" aria-label="Gönderildi" className={c} />;
};

export interface TalkActions {
  onReply?: (m: JobMessage) => void; edit?: (id: string, body: string) => Promise<void>; retry: (id: string) => void;
  remove?: (x: { id: string }) => Promise<void>; onError: (s: string) => void;
}

export const TalkBubble = React.memo<{ m: JobMessage; q?: JobMessage; meId: string; name: boolean;
  /** İş konuşması ekleri: üstte revize/kalem, metin sonunda termin tarihi, altta soru durumu ve düğmeleri, saat yazısı */
  top?: React.ReactNode; tail?: React.ReactNode; foot?: React.ReactNode; time?: string; first?: boolean;
  /** Konuşma açıkken gelen/yazılan mesaj: hafif belirerek girer */
  fresh?: boolean;
} & TalkActions>(({ m, q, meId, name, top, tail, foot, time, first, fresh, onReply, edit, retry, remove, onError }) => {
  const me = m.createdBy === meId, onlyFile = !!m.file && m.body === m.file.name;
  const [mode, setMode] = useState<'' | 'menu' | 'edit' | 'sil'>('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const row = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), icon = useRef<HTMLSpanElement>(null);
  const armed = useRef(false);
  const g = useRef<{ x: number; y: number; dx: number; swipe: boolean; hold: number } | null>(null);

  const move = (dx: number, anim: boolean) => {
    if (box.current) { box.current.style.transition = anim ? 'transform .18s ease-out' : 'none'; box.current.style.transform = dx ? `translateX(${dx}px)` : ''; }
    if (icon.current) { icon.current.style.transition = anim ? 'opacity .18s ease-out' : 'none'; icon.current.style.opacity = String(Math.min(1, dx / TRIGGER)); }
  };
  const end = (reply: boolean) => {
    const s = g.current; g.current = null;
    if (!s) return;
    clearTimeout(s.hold);
    if (s.dx) move(0, true);
    if (reply && s.dx >= TRIGGER) onReply?.(m);
  };
  const down = (e: React.PointerEvent) => {
    if (mode || m.local || !e.isPrimary || e.button || (e.target as Element).closest('a,button')) return;
    g.current = { x: e.clientX, y: e.clientY, dx: 0, swipe: false, hold: window.setTimeout(() => { if (g.current && !g.current.swipe) { g.current = null; navigator.vibrate?.(15); setMode('menu'); } }, HOLD) };
  };
  const drag = (e: React.PointerEvent) => {
    const s = g.current;
    if (!s) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (!s.swipe) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      clearTimeout(s.hold);
      if (!onReply || e.pointerType === 'mouse' || dx < Math.abs(dy) * 1.2) { g.current = null; return; }
      s.swipe = true; box.current?.setPointerCapture(e.pointerId);
    }
    const d = Math.max(0, Math.min(MAX, dx - 8));
    if (d >= TRIGGER && s.dx < TRIGGER) navigator.vibrate?.(10);
    s.dx = d; move(d, false);
  };
  useEffect(() => () => clearTimeout(g.current?.hold), []);
  // Menü dışına dokununca kapanır; açılan menü yazma kutusunun arkasında kalmasın
  useEffect(() => {
    armed.current = false;
    if (!mode) return;
    row.current?.scrollIntoView({ block: 'nearest' });
    if (mode !== 'menu') return;
    const f = (e: Event) => { if (!row.current?.querySelector('[role=menu]')?.contains(e.target as Node)) setMode(''); };
    document.addEventListener('pointerdown', f); return () => document.removeEventListener('pointerdown', f);
  }, [mode]);
  const save = async () => {
    const b = text.trim();
    if (!b || busy || !edit) return;
    if (b === m.body) { setMode(''); return; }
    setBusy(true);
    try { await edit(m.id, b); setMode(''); } catch { onError('Düzenlenemedi, internet bağlantınızı kontrol edip tekrar deneyin.'); } finally { setBusy(false); }
  };
  const copy = () => { setMode(''); navigator.clipboard?.writeText(m.body).catch(() => onError('Kopyalanamadı.')); };

  return (
    <div ref={row} data-mid={m.id} className={`relative flex flex-col ${fresh ? 'chat-in' : ''} ${first ? 'mt-auto' : ''} ${me ? 'items-end' : 'items-start'}`}>
      <span ref={icon} aria-hidden style={{ opacity: 0 }} className="absolute left-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-slate-100 text-[#025295] flex items-center justify-center"><Reply className="w-4 h-4" /></span>
      <div ref={box} onPointerDown={down} onPointerMove={drag} onPointerUp={() => end(true)} onPointerCancel={() => end(false)}
        onContextMenu={e => { if ((e.target as Element).closest('a,textarea')) return; e.preventDefault(); if (!mode && !m.local) { end(false); setMode('menu'); } }}
        style={{ touchAction: 'pan-y', WebkitTouchCallout: 'none' }}
        className={`relative ${mode === 'edit' ? 'w-[86%]' : 'max-w-[86%] select-none'} rounded-2xl px-3 py-2 text-[14px] leading-snug break-words shadow-[0_1px_2px_rgba(15,23,42,0.08)] ${me ? 'bg-[#D6E9F8] rounded-br-md' : 'bg-white border border-slate-100 rounded-bl-md'}`}>
        {!me && name && <div className="text-[11.5px] font-extrabold text-[#025295]">{m.authorName}</div>}
        {top}
        {q && (
          <button type="button" onClick={() => row.current?.parentElement?.querySelector(`[data-mid="${q.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })}
            className="block w-full text-left text-[12.5px] rounded-lg bg-slate-900/5 border-l-[3px] border-[#006DBB] px-2 py-1 my-1">
            <span className="block font-extrabold text-[#025295]">{q.createdBy === meId ? 'Siz' : q.authorName}</span>
            <span className="line-clamp-2 text-slate-700 break-words">{q.item ? `${q.item} · ` : ''}{q.body}</span>
          </button>
        )}
        {mode === 'edit' ? (
          <form onSubmit={e => { e.preventDefault(); save(); }}>
            <textarea autoFocus value={text} rows={Math.min(6, text.split('\n').length + 1)} maxLength={4000} aria-label="Mesajı düzenle" onChange={e => setText(e.target.value)} onFocus={e => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
              onKeyDown={e => { if (e.key === 'Escape') setMode(''); }}
              className="w-full resize-none rounded-xl border border-slate-300 bg-white px-3 py-2 text-[16px] sm:text-[14px] leading-snug focus:outline-none focus:border-[#006DBB]" />
            <div className="mt-1.5 flex gap-1.5 justify-end">
              <button type="button" onClick={() => setMode('')} className="h-9 px-3 rounded-full bg-white border border-slate-200 text-slate-700 text-[12.5px] font-bold">Vazgeç</button>
              <button type="submit" disabled={busy || !text.trim()} className="h-9 px-3 rounded-full bg-[#006DBB] text-white text-[12.5px] font-bold disabled:opacity-50">{busy ? 'Kaydediliyor…' : 'Kaydet'}</button>
            </div>
          </form>
        ) : !onlyFile && <div className="whitespace-pre-wrap text-slate-900">{m.body}{tail}</div>}
        {m.file && <FileLink f={m.file} />}
        {mode !== 'edit' && foot}
        {mode === 'sil' && remove && <RemoveAsk text="Bu mesaj herkesten silinsin mi?" onYes={() => remove({ id: m.id })} onNo={() => setMode('')} onError={onError} />}
        <div className="text-[11px] text-slate-500 text-right mt-0.5 whitespace-nowrap">{m.editedAt && 'düzenlendi · '}{time || new Date(m.createdAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}{me && m.local !== 'hata' && <Ticks m={m} />}</div>
      </div>
      {m.local === 'hata' && <button type="button" onClick={() => retry(m.id)} className="py-1.5 text-[12.5px] font-bold text-rose-700">Gönderilemedi · Tekrar dene</button>}
      {mode === 'menu' && (
        <div role="menu" onPointerDown={() => { armed.current = true; }} onClickCapture={e => { if (e.detail && !armed.current) e.stopPropagation(); /* basılı tutan parmağın kalkışı seçim sayılmasın */ }} className="mt-1 p-1 rounded-2xl bg-white border border-slate-200 shadow-lg flex flex-wrap text-slate-700">
          {onReply && <button type="button" role="menuitem" onClick={() => { setMode(''); onReply(m); }} className={btn}><Reply className="w-4 h-4" />Cevapla</button>}
          {me && edit && !onlyFile && <button type="button" role="menuitem" onClick={() => { setText(m.body); setMode('edit'); }} className={btn}><PencilLine className="w-4 h-4" />Düzenle</button>}
          {!onlyFile && <button type="button" role="menuitem" onClick={copy} className={btn}><Copy className="w-4 h-4" />Kopyala</button>}
          {remove && <button type="button" role="menuitem" onClick={() => setMode('sil')} className={`${btn} text-rose-700`}><Trash2 className="w-4 h-4" />Sil</button>}
        </div>
      )}
    </div>
  );
});
