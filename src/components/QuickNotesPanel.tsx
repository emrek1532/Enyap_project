import React, { useEffect, useMemo, useState } from 'react';
import { Bell, Check, ClipboardCheck, Pin, Trash2, X } from 'lucide-react';
import { QuickNote, UserRole } from '../types';
import { NoteComposer } from './NoteComposer';
import { formatReminder } from '../lib/noteTime';
import { listCard, UnderlineTabs, IconBtn } from './ListUI';
import { fetchNoteAssignees, type Assignee } from '../lib/requests';

interface QuickNotesPanelProps {
  notes: QuickNote[];
  currentRole: UserRole;
  onSaveNote: (note: QuickNote) => void;
  onDeleteNote: (id: string) => void;
  highlightId?: string | null;
  /** Oturumdaki kişinin profil id'si (görev atama/okuma için) */
  meId?: string;
}

type Filter = 'open' | 'tasks' | 'remind' | 'done';

/** Notlar: üstte yazma kutusu (ses + hatırlatma), altında sade liste */
export const QuickNotesPanel: React.FC<QuickNotesPanelProps> = ({ notes, currentRole, onSaveNote, onDeleteNote, highlightId, meId }) => {
  // Bana atanmış açık görev varsa sayfa "Görevler" sekmesiyle açılır
  const [filter, setFilter] = useState<Filter>(() => {
    // Bildirimden gelen not: bulunduğu sekmede açılır
    const h = highlightId ? notes.find(n => n.id === highlightId) : undefined;
    if (h) return h.done ? 'done' : h.assignedTo ? 'tasks' : 'open';
    return notes.some(n => !n.done && n.assignedTo && n.assignedTo === meId) ? 'tasks' : 'open';
  });
  const [assignees, setAssignees] = useState<Assignee[]>([]);
  useEffect(() => { fetchNoteAssignees().then(setAssignees, () => undefined); }, []);
  const nameOf = (id?: string | null) => assignees.find(a => a.id === id)?.fullName || '';
  const isTask = (n: QuickNote) => !!n.assignedTo;
  const [editing, setEditing] = useState<QuickNote | null>(null);

  const list = useMemo(() => {
    const f = notes.filter(n => (filter === 'done' ? n.done : !n.done) && (filter !== 'remind' || !!n.remindAt) && (filter !== 'tasks' || isTask(n)));
    return f.sort((a, b) => {
      if (filter === 'remind') return (a.remindAt || '').localeCompare(b.remindAt || '');
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
  }, [notes, filter]);

  const counts = {
    open: notes.filter(n => !n.done).length,
    tasks: notes.filter(n => !n.done && isTask(n)).length,
    remind: notes.filter(n => !n.done && n.remindAt).length,
    done: notes.filter(n => n.done).length,
  };
  const now = Date.now();
  const tabLabel = (label: string, n: number) => <>{label} <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] tabular-nums">{n}</span></>;

  return (
    <div className="max-w-4xl">
     <div className="space-y-3 min-w-0">
      <NoteComposer
        currentRole={currentRole}
        editing={editing}
        onSave={n => { onSaveNote(n); setEditing(null); }}
        onCancelEdit={() => setEditing(null)}
        assignees={assignees}
        meId={meId}
      />

      <div className={`${listCard} overflow-hidden`}>
        <div className="px-2 pt-1">
          <UnderlineTabs<Filter> value={filter} onChange={setFilter} items={[
            { key: 'open', label: tabLabel('Notlar', counts.open) },
            ...(counts.tasks || assignees.length > 1 ? [{ key: 'tasks' as Filter, label: tabLabel('Görevler', counts.tasks) }] : []),
            { key: 'remind', label: tabLabel('Hatırlatmalı', counts.remind) },
            { key: 'done', label: tabLabel('Tamamlanan', counts.done) },
          ]} />
        </div>
        <div className="divide-y divide-slate-100">
        {list.length === 0 && <p className="py-10 text-center text-sm text-slate-500">{filter === 'done' ? 'Tamamlanan not yok.' : filter === 'tasks' ? 'Açık görev yok. Not yazarken "Kime" ile birini seçin.' : filter === 'remind' ? 'Hatırlatmalı not yok.' : 'Not yok. Yukarıya yazıp kaydedin.'}</p>}
        {list.map(n => {
          const overdue = n.remindAt && !n.done && new Date(n.remindAt).getTime() < now;
          return (
            <div key={n.id} className={`flex items-start gap-3 px-4 py-3 hover:bg-brand-50/40 ${highlightId === n.id ? 'bg-amber-50' : ''} ${editing?.id === n.id ? 'bg-brand-50' : ''}`}>
              <button onClick={() => onSaveNote({ ...n, done: !n.done })} title={n.done ? 'Geri al' : 'Tamamlandı'}
                className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${n.done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-slate-300 hover:border-emerald-500'}`}>
                {n.done && <Check className="w-3 h-3" />}
              </button>
              <button onClick={() => setEditing(n)} className="min-w-0 flex-1 text-left">
                <div className={`text-[15px] font-medium leading-snug whitespace-pre-wrap break-words ${n.done ? 'line-through text-slate-500' : 'text-slate-900'}`}>{n.content}</div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                  {n.assignedTo && (
                    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-bold ${n.done ? 'bg-emerald-50 text-emerald-700' : n.assignedTo === meId ? 'bg-rose-50 text-rose-700' : 'bg-brand-50 text-brand-700'}`}>
                      <ClipboardCheck className="w-3 h-3" />
                      {n.assignedTo === meId ? `Görev${nameOf(n.createdBy) ? ' · ' + nameOf(n.createdBy) : ''}` : `→ ${nameOf(n.assignedTo) || 'görev'}`}
                      {n.done && ' · tamamlandı'}
                    </span>
                  )}
                  {n.done && n.doneBy && n.doneAt && <span>✓ {n.doneBy}, {new Date(n.doneAt).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>}
                  {n.remindAt && (
                    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-bold ${overdue ? 'bg-rose-50 text-rose-700' : n.remindedAt ? 'bg-slate-100 text-slate-500' : 'bg-amber-50 text-amber-800'}`}>
                      <Bell className="w-3 h-3" /> {formatReminder(n.remindAt)}{n.remindedAt ? ' · bildirildi' : ''}
                    </span>
                  )}
                  <span>{new Date(n.createdAt).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                  <span>{n.author === 'istanbul' ? 'İstanbul' : n.author === 'isparta' ? 'Isparta' : n.author}</span>
                  {n.updatedBy && n.updatedAt && n.updatedAt !== n.createdAt && <span title={new Date(n.updatedAt).toLocaleString('tr-TR')}>· değiştiren: {n.updatedBy}</span>}
                </div>
              </button>
              <div className="flex items-center shrink-0">
                <button type="button" onClick={() => onSaveNote({ ...n, pinned: !n.pinned })} title={n.pinned ? 'Sabitlemeyi kaldır' : 'Sabitle'} aria-label="Sabitle"
                  className={`w-8 h-8 inline-flex items-center justify-center rounded-lg ${n.pinned ? 'text-brand-600 bg-brand-50' : 'text-slate-500 hover:bg-slate-100'}`}>
                  <Pin className={`w-4 h-4 ${n.pinned ? 'fill-current' : ''}`} />
                </button>
                {!(n.assignedTo === meId && n.createdBy && n.createdBy !== meId) && (
                  <IconBtn danger title="Sil" onClick={() => onDeleteNote(n.id)}><Trash2 className="w-4 h-4" /></IconBtn>
                )}
              </div>
            </div>
          );
        })}
        </div>
      </div>
     </div>

    </div>
  );
};

/** Bildirimden açılan not: Notlar geniş pencerede, bildirim kutusunun üstünde; kapatınca altta kalan yerinde durur */
export const NoteOverlay: React.FC<QuickNotesPanelProps & { onClose: () => void }> = ({ onClose, ...p }) => (
  <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-stretch sm:items-center justify-center sm:p-4" onClick={onClose}>
    <div onClick={e => e.stopPropagation()} className="bg-[#F1F6FC] w-full sm:max-w-4xl sm:rounded-3xl shadow-2xl h-full sm:h-auto sm:max-h-[92vh] flex flex-col overflow-hidden">
      <div className="px-4 sm:px-6 py-3.5 pt-safe-3 sm:pt-3.5 bg-gradient-to-r from-[#0B2343] to-[#006DBB] text-white flex items-center gap-3 shrink-0">
        <h3 className="flex-1 min-w-0 font-black text-lg">Notlar</h3>
        <button onClick={onClose} aria-label="Kapat" className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0"><X className="w-4 h-4" /></button>
      </div>
      <div className="flex-1 overflow-y-auto overscroll-contain p-3 sm:p-5 pb-safe"><QuickNotesPanel {...p} /></div>
    </div>
  </div>
);
