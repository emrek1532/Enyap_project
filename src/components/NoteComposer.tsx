import React, { useEffect, useMemo, useState } from 'react';
import { Bell, BellOff, Send, UserRound, X } from 'lucide-react';
import { QuickNote, UserRole } from '../types';
import { formatReminder, parseReminder, toLocalInput } from '../lib/noteTime';
import type { Assignee } from '../lib/requests';

const nextWeekday = (day: number, hour: number) => {
  const d = new Date();
  let diff = (day - d.getDay() + 7) % 7;
  if (diff === 0 && d.getHours() >= hour) diff = 7;
  d.setDate(d.getDate() + diff); d.setHours(hour, 0, 0, 0);
  return d;
};

/**
 * Not yazma kutusu: "pazartesi 9'da" gibi ifadelerden hatırlatma zamanı
 * kendiliğinden bulunur, hazır seçeneklerle de seçilebilir. Hatırlatma saatinde telefona bildirim gider.
 */
export const NoteComposer: React.FC<{
  currentRole: UserRole;
  editing?: QuickNote | null;
  autoFocus?: boolean;
  onSave: (note: QuickNote) => void;
  onCancelEdit?: () => void;
  /** Görev verilebilecek kişiler (boşsa "Kime" satırı gösterilmez) */
  assignees?: Assignee[];
  meId?: string;
}> = ({ currentRole, editing, autoFocus, onSave, onCancelEdit, assignees = [], meId }) => {
  const [text, setText] = useState(editing?.content || '');
  const [remindAt, setRemindAt] = useState<string | null>(editing?.remindAt || null);
  const [manualRemind, setManualRemind] = useState(!!editing?.remindAt);
  const [showPicker, setShowPicker] = useState(false);
  const [assignedTo, setAssignedTo] = useState<string | null>(editing?.assignedTo || null);

  useEffect(() => {
    setText(editing?.content || ''); setRemindAt(editing?.remindAt || null);
    setManualRemind(!!editing?.remindAt); setShowPicker(false); setAssignedTo(editing?.assignedTo || null);
  }, [editing?.id]);

  // Yazılan metinden hatırlatma zamanı (elle seçilmediyse)
  const detected = useMemo(() => parseReminder(text), [text]);
  useEffect(() => { if (!manualRemind) setRemindAt(detected ? detected.toISOString() : null); }, [detected, manualRemind]);

  const pick = (d: Date | null) => { setManualRemind(true); setRemindAt(d ? d.toISOString() : null); setShowPicker(false); };

  const save = () => {
    const content = text.trim();
    if (!content) return;
    const changedTime = (editing?.remindAt || null) !== remindAt;
    onSave({
      id: editing?.id || 'nt-' + Date.now(),
      content,
      author: editing?.author || currentRole,
      color: editing?.color || 'amber',
      pinned: editing?.pinned ?? false,
      createdAt: editing?.createdAt || new Date().toISOString(),
      remindAt,
      remindedAt: changedTime ? null : editing?.remindedAt || null,
      done: editing?.done || false,
      createdBy: editing?.createdBy ?? meId ?? null,
      assignedTo,
      doneAt: editing?.doneAt ?? null,
      doneBy: editing?.doneBy ?? null,
    });
    setText(''); setRemindAt(null); setManualRemind(false); setShowPicker(false); setAssignedTo(null);
  };

  // Başkasına atanmış görevi atanan kişi düzenlerken atamayı değiştiremez
  const others = assignees.filter(a => a.id !== meId);
  const lockAssign = !!editing?.assignedTo && editing.assignedTo === meId && editing.createdBy !== meId;
  const chip = 'px-2.5 py-1 rounded-full border text-xs font-bold whitespace-nowrap';
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-2.5 space-y-2">
      <div className="flex items-end gap-2">
        <textarea
          autoFocus={autoFocus}
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save(); }}
          rows={text.length > 60 ? 3 : 1}
          placeholder={assignedTo ? 'Görevi yazın…' : 'Not yazın…'}
          className="flex-1 min-w-0 resize-none px-3 py-2 rounded-xl border border-slate-200 text-sm leading-snug focus:outline-none focus:border-brand-400"
        />
        <button type="button" onClick={save} disabled={!text.trim()} title="Kaydet"
          className="shrink-0 w-10 h-10 rounded-xl bg-brand-600 text-white flex items-center justify-center disabled:opacity-40">
          <Send className="w-4 h-4" />
        </button>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {remindAt ? (
          <span className={`${chip} inline-flex items-center gap-1 bg-amber-50 border-amber-300 text-amber-800`}>
            <Bell className="w-3 h-3" /> {formatReminder(remindAt)}
            <button type="button" onClick={() => pick(null)} className="ml-0.5 text-amber-600" title="Hatırlatmayı kaldır"><X className="w-3 h-3" /></button>
          </span>
        ) : (
          <span className={`${chip} inline-flex items-center gap-1 border-slate-200 text-slate-500`}><BellOff className="w-3 h-3" /> hatırlatma yok</span>
        )}
        <button type="button" className={`${chip} border-slate-200 text-slate-600`} onClick={() => pick(new Date(Date.now() + 3600e3))}>1 saat</button>
        <button type="button" className={`${chip} border-slate-200 text-slate-600`} onClick={() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); pick(d); }}>Yarın 09:00</button>
        <button type="button" className={`${chip} border-slate-200 text-slate-600`} onClick={() => pick(nextWeekday(1, 9))}>Pzt 09:00</button>
        <button type="button" className={`${chip} border-slate-200 text-slate-600`} onClick={() => setShowPicker(s => !s)}>Tarih seç…</button>
        {editing && onCancelEdit && (
          <button type="button" className={`${chip} border-slate-200 text-slate-500 ml-auto`} onClick={onCancelEdit}>Vazgeç</button>
        )}
      </div>
      {others.length > 0 && !lockAssign && (
        <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
          <span className="text-xs font-bold text-slate-500 inline-flex items-center gap-1 shrink-0"><UserRound className="w-3 h-3" /> Kime:</span>
          <button type="button" onClick={() => setAssignedTo(null)}
            className={`${chip} ${!assignedTo ? 'bg-slate-800 border-slate-800 text-white' : 'border-slate-200 text-slate-600'}`}>Kendime not</button>
          {others.map(a => (
            <button key={a.id} type="button" onClick={() => setAssignedTo(a.id)}
              className={`${chip} ${assignedTo === a.id ? 'bg-brand-600 border-brand-600 text-white' : 'border-slate-200 text-slate-600'}`}>{a.fullName}</button>
          ))}
        </div>
      )}
      {showPicker && (
        <input type="datetime-local" defaultValue={toLocalInput(remindAt ? new Date(remindAt) : new Date(Date.now() + 3600e3))}
          onChange={e => e.target.value && pick(new Date(e.target.value))}
          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
      )}
    </div>
  );
};
