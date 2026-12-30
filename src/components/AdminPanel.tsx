import React, { useEffect, useMemo, useState } from 'react';
import { useKept } from '../lib/kept';
import { Activity, Bell, BellOff, Check, ChevronDown, Copy, ExternalLink, History, KeyRound, Loader2, Pause, Play, Pencil, RefreshCw, ShieldCheck, ShieldOff, Smartphone, Trash2, Undo2, UserPlus, UserRound, Users, X } from 'lucide-react';
import { ActivityLog, Quote } from '../types';
import { FLAGS, Level, MODULES, PRESETS, Profile, createUser, levelOf, listProfiles, removeUser, renameUser, setUserPassword, updateProfile } from '../lib/access';
import { ChipRow, ctrl, listCard, StatusPill, UnderlineTabs } from './ListUI';
import { AuditRow, ENTITY, FIELD, NotifRow, OP, isLegacyField, fetchAudit, fetchNotifications, fetchTodayCounts, fetchVisits, showVal } from '../lib/adminLog';
import { trMoney } from '../lib/num';
import { UserDevice, countPendingDevices, fetchDevices, renameDevice, sameName, setDeviceStatus } from '../lib/devices';

type Perms = Profile['perms'];

const LEVELS: { v: Level; label: string; on: string }[] = [
  { v: 'none', label: 'Göremez', on: 'bg-slate-700 text-white' },
  { v: 'view', label: 'Görür', on: 'bg-sky-600 text-white' },
  { v: 'edit', label: 'Düzenler', on: 'bg-emerald-600 text-white' },
];

const STATUS: Record<Profile['status'], { label: string; cls: string }> = {
  pending: { label: 'Onay bekliyor', cls: 'bg-amber-100 text-amber-800' },
  active: { label: 'Aktif', cls: 'bg-emerald-100 text-emerald-800' },
  suspended: { label: 'Askıda', cls: 'bg-rose-100 text-rose-700' },
};

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toLocaleUpperCase('tr')).join('') || '?';
const newPassword = () => {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  const r = new Uint32Array(8); crypto.getRandomValues(r);
  r.forEach(x => { s += a[x % a.length]; });
  return s;
};
/** Eksik anahtarları varsayılanla doldurur (ekranda ne görüyorsa o kaydedilsin) */
const fullPerms = (p: Perms): Perms => {
  const out: Perms = {};
  [...MODULES.map(m => m.key), ...FLAGS.map(f => f.key)].forEach(k => { out[k] = levelOf({ perms: p }, k); });
  return out;
};
const inputCls = 'w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-400';

/** Yetki düzenleyici: bölümler (Göremez/Görür/Düzenler) + ek izinler + hazır şablonlar */
const PermEditor: React.FC<{ value: Perms; onChange: (p: Perms) => void; disabled?: boolean }> = ({ value, onChange, disabled }) => {
  const set = (k: string, v: Level) => onChange({ ...value, [k]: v });
  const activePreset = PRESETS.find(pr => Object.entries(pr.perms).every(([k, v]) => value[k as keyof Perms] === v))?.key;
  return (
    <div className="space-y-3">
      <div>
        <div className="text-[11px] font-black uppercase tracking-wide text-slate-500 mb-1.5">Hazır şablon</div>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map(pr => (
            <button key={pr.key} type="button" disabled={disabled} onClick={() => onChange({ ...pr.perms })}
              className={`px-3 py-1.5 rounded-full text-xs font-bold border ${activePreset === pr.key ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-600 border-slate-200 hover:border-brand-300'}`}>
              {pr.label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="text-[11px] font-black uppercase tracking-wide text-slate-500 mb-1.5">Bölümler</div>
        <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 bg-white">
          {MODULES.map(m => {
            const cur = value[m.key] || 'none';
            return (
              <div key={m.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-800">{m.label}</div>
                  <div className="text-[11px] text-slate-500">{m.hint}</div>
                </div>
                <div className="flex gap-0.5 p-0.5 rounded-lg bg-slate-100">
                  {LEVELS.filter(l => m.key !== 'reports' || l.v !== 'edit').map(l => (
                    <button key={l.v} type="button" disabled={disabled} onClick={() => set(m.key, l.v)}
                      className={`px-2.5 sm:px-3 py-1 rounded-md text-xs font-bold ${cur === l.v ? l.on : 'text-slate-600 hover:text-slate-900'}`}>
                      {l.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div>
        <div className="text-[11px] font-black uppercase tracking-wide text-slate-500 mb-1.5">Ek izinler</div>
        <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 bg-white">
          {FLAGS.map(f => {
            const on = (value[f.key] || 'none') !== 'none';
            return (
              <label key={f.key} className="flex items-center justify-between gap-3 px-3 py-2 cursor-pointer">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-800">{f.label}</div>
                  <div className="text-[11px] text-slate-500">{f.hint}</div>
                </div>
                <button type="button" role="switch" aria-label={f.label} aria-checked={on} disabled={disabled} onClick={() => set(f.key, on ? 'none' : 'edit')}
                  className={`relative w-11 h-6 rounded-full shrink-0 transition-colors ${on ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                  <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
                </button>
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/** Kişi ekleme penceresi */
const AddUserModal: React.FC<{ onClose: () => void; onDone: () => void }> = ({ onClose, onDone }) => {
  const [f, setF] = useState({ fullName: '', email: '', password: newPassword(), isAdmin: false });
  const [perms, setPerms] = useState<Perms>({ ...PRESETS[1].perms });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const [copied, setCopied] = useState(false);
  const info = `ENYAP Teklif & Satış giriş bilgileriniz\nAdres: ${location.origin}\nE-posta: ${f.email.trim()}\nŞifre: ${f.password}`;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await createUser({ ...f, perms: fullPerms(perms) }); setDone(true); onDone(); }
    catch (x: any) { setErr(x?.message || 'Kişi eklenemedi.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <form onSubmit={submit} onClick={e => e.stopPropagation()}
        className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="sticky top-0 z-10 px-4 sm:px-6 py-4 pt-safe-4 sm:pt-4 bg-gradient-to-br from-[#173F73] to-[#204D84] text-white flex items-center justify-between">
          <div>
            <h3 className="font-black text-lg tracking-tight">Kişi Ekle</h3>
            <p className="text-xs text-sky-200/80">Hesap hemen açılır, onay beklemez.</p>
          </div>
          <button type="button" onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0" aria-label="Kapat"><X className="w-5 h-5" /></button>
        </div>
        {done ? (
          <div className="p-4 sm:p-6 space-y-3">
            <div className="flex items-center gap-2 text-emerald-700 font-bold"><Check className="w-5 h-5" /> {f.fullName || f.email} eklendi.</div>
            <p className="text-sm text-slate-600">Giriş bilgilerini kişiye gönderin. Şifreyi daha sonra buradan değiştirebilirsiniz.</p>
            <pre className="whitespace-pre-wrap text-sm bg-slate-50 border border-slate-200 rounded-xl p-3 text-slate-800">{info}</pre>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => { navigator.clipboard?.writeText(info).then(() => setCopied(true)).catch(() => undefined); }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-700"><Copy className="w-4 h-4" /> {copied ? 'Kopyalandı' : 'Kopyala'}</button>
              <a href={`https://wa.me/?text=${encodeURIComponent(info)}`} target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 text-white text-sm font-bold">WhatsApp ile gönder</a>
              <button type="button" onClick={onClose} className="ml-auto px-4 py-2 rounded-xl bg-brand-600 text-white text-sm font-bold">Tamam</button>
            </div>
          </div>
        ) : (
          <div className="p-4 sm:p-6 space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Ad soyad *</label>
                <input required value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} className={inputCls} placeholder="Örn. Ali Yılmaz" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">E-posta *</label>
                <input required type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} className={inputCls} placeholder="ali@ornek.com" autoComplete="off" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Şifre *</label>
                <div className="flex gap-1.5">
                  <input required minLength={6} value={f.password} onChange={e => setF({ ...f, password: e.target.value })} className={`${inputCls} font-mono`} autoComplete="new-password" />
                  <button type="button" onClick={() => setF({ ...f, password: newPassword() })} className="px-3 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 shrink-0">Üret</button>
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 self-end h-10">
                <input type="checkbox" checked={f.isAdmin} onChange={e => setF({ ...f, isAdmin: e.target.checked })} className="w-4 h-4 accent-brand-600" />
                Yönetici (her şeyi görür ve düzenler)
              </label>
            </div>
            {!f.isAdmin && <PermEditor value={perms} onChange={setPerms} disabled={busy} />}
            {err && <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2">{err}</p>}
            <button type="submit" disabled={busy} className="w-full py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white font-bold text-sm inline-flex items-center justify-center gap-2">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />} Kişiyi ekle
            </button>
          </div>
        )}
      </form>
    </div>
  );
};

/** Bir kullanıcının açılan ayar kısmı: yetkiler (Kaydet ile), yönetici, şifre, ad */
const UserDetail: React.FC<{ u: Profile; me: boolean; busy: boolean; run: (fn: () => Promise<unknown>, ok?: string) => Promise<boolean> }> = ({ u, me, busy, run }) => {
  const [draft, setDraft] = useState<Perms>(() => fullPerms(u.perms));
  const [pw, setPw] = useState('');
  const [name, setName] = useState(u.fullName);
  useEffect(() => { setDraft(fullPerms(u.perms)); setName(u.fullName); }, [u]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(fullPerms(u.perms));
  return (
    <div className="px-4 pb-4 space-y-4 bg-slate-50/60 border-t border-slate-100 pt-3">
      {u.isAdmin ? (
        <p className="text-sm text-slate-600 flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-indigo-600" /> Yönetici her bölümü görür ve düzenler.</p>
      ) : (
        <>
          <PermEditor value={draft} onChange={setDraft} disabled={busy} />
          <div className="flex items-center gap-2">
            <button type="button" disabled={!dirty || busy} onClick={() => run(() => updateProfile(u.id, { perms: draft }), 'Yetkiler kaydedildi.')}
              className="px-4 py-2 rounded-xl bg-brand-600 disabled:opacity-40 text-white text-sm font-bold">Yetkileri kaydet</button>
            {dirty && <button type="button" onClick={() => setDraft(fullPerms(u.perms))} className="px-3 py-2 text-sm font-bold text-slate-500">Vazgeç</button>}
            {dirty && <span className="text-xs text-amber-700 font-semibold">Kaydedilmedi</span>}
          </div>
        </>
      )}
      <div className="grid md:grid-cols-2 gap-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-3">
          <div className="text-xs font-bold text-slate-600 mb-1.5">Ad soyad</div>
          <div className="flex gap-1.5">
            <input value={name} onChange={e => setName(e.target.value)} className={inputCls} />
            <button type="button" disabled={busy || !name.trim() || name.trim() === u.fullName} onClick={() => run(() => renameUser(u.id, name), 'Ad güncellendi.')}
              className="px-3 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 disabled:opacity-40 shrink-0">Kaydet</button>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-3">
          <div className="text-xs font-bold text-slate-600 mb-1.5 flex items-center gap-1"><KeyRound className="w-3.5 h-3.5" /> Yeni şifre belirle</div>
          <div className="flex gap-1.5">
            <input value={pw} onChange={e => setPw(e.target.value)} placeholder="en az 6 karakter" className={`${inputCls} font-mono`} autoComplete="new-password" />
            <button type="button" onClick={() => setPw(newPassword())} className="px-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 shrink-0">Üret</button>
            <button type="button" disabled={busy || pw.length < 6} onClick={async () => { if (await run(() => setUserPassword(u.id, pw), `Şifre değişti: ${pw}`)) setPw(''); }}
              className="px-3 rounded-xl bg-slate-800 text-white text-xs font-bold disabled:opacity-40 shrink-0">Kaydet</button>
          </div>
        </div>
      </div>
      {!me && (
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <input type="checkbox" checked={u.isAdmin} disabled={busy}
            onChange={e => run(() => updateProfile(u.id, { isAdmin: e.target.checked }), e.target.checked ? 'Yönetici yapıldı.' : 'Yöneticilik kaldırıldı.')}
            className="w-4 h-4 accent-brand-600" />
          Yönetici (her şeyi görür ve düzenler, kişi ekler)
        </label>
      )}
      <div className="text-[11px] text-slate-500">Kayıt: {when(u.createdAt)} · son giriş {when(u.lastSeen)}</div>
    </div>
  );
};


/* ---------- Hareketler ve bildirimler ---------- */

const ENTITY_CHIPS: { key: string; label: string }[] = [
  { key: '', label: 'Hepsi' }, { key: 'quotes', label: 'Teklif' }, { key: 'customers', label: 'Müşteri' }, { key: 'collections', label: 'Tahsilat' },
  { key: 'expenses', label: 'Harcama' }, { key: 'quote_requests', label: 'Talep' }, { key: 'purchase_orders', label: 'Sipariş' }, { key: 'notes', label: 'Not' },
  { key: 'return_forms', label: 'İade' }, { key: 'collection_receipts', label: 'Makbuz' }, { key: 'po_suppliers', label: 'Tedarikçi' },
];
const OP_CLS: Record<AuditRow['op'], string> = {
  ekle: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  degistir: 'bg-sky-50 text-sky-700 border-sky-200',
  sil: 'bg-rose-50 text-rose-700 border-rose-200',
};
const dayLabel = (iso: string) => {
  const d = new Date(iso); const t = new Date(); t.setHours(0, 0, 0, 0);
  const diff = Math.round((t.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 864e5);
  return diff === 0 ? 'Bugün' : diff === 1 ? 'Dün' : d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' });
};
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
const changeSummary = (a: AuditRow, names: Map<string, string>) => {
  const c = Object.fromEntries(Object.entries(a.changes || {}).filter(([k, [o, n]]) => !isLegacyField(k, o, n)));
  if (a.op === 'degistir' && c.status) return `Durum: ${showVal('status', c.status[0], names)} → ${showVal('status', c.status[1], names)}`;
  const ks = Object.keys(c).filter(k => a.op !== 'ekle' || ['items', 'total_amount', 'amount', 'status', 'assigned_to'].includes(k));
  if (a.op === 'ekle') return ks.map(k => `${FIELD[k] || k}: ${showVal(k, c[k][1], names)}`).join(' · ');
  return ks.slice(0, 4).map(k => FIELD[k] || k).join(', ') + (ks.length > 4 ? ` +${ks.length - 4}` : '');
};

/** Günlere bölünmüş liste */
function byDay<T extends { at: string }>(rows: T[]) {
  const out: { day: string; rows: T[] }[] = [];
  rows.forEach(r => { const d = dayLabel(r.at); const last = out[out.length - 1]; if (last && last.day === d) last.rows.push(r); else out.push({ day: d, rows: [r] }); });
  return out;
}

const Empty: React.FC<{ text: string }> = ({ text }) => <p className="py-8 text-center text-sm text-slate-500">{text}</p>;
const MoreBtn: React.FC<{ busy: boolean; onClick: () => void }> = ({ busy, onClick }) => (
  <div className="p-3 flex justify-center">
    <button type="button" disabled={busy} onClick={onClick} className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-2">
      {busy && <Loader2 className="w-4 h-4 animate-spin" />} Daha fazla göster
    </button>
  </div>
);

/** Tek hareket: dokununca eski → yeni alan tablosu ve o kaydın tüm geçmişi */
const AuditItem: React.FC<{ a: AuditRow; names: Map<string, string>; showActor: boolean; onOpenQuote?: (id: string) => void }> = ({ a, names, showActor, onOpenQuote }) => {
  const [open, setOpen] = useState(false);
  const [hist, setHist] = useState<AuditRow[] | null>(null);
  const who = (a.actor && names.get(a.actor)) || a.actorName || 'Bilinmiyor';
  const ch = Object.entries(a.changes || {}).filter(([k, [o, n]]) => !isLegacyField(k, o, n));
  const sum = changeSummary(a, names);
  return (
    <div className={open ? 'bg-slate-50/70' : ''}>
      <button type="button" onClick={() => setOpen(!open)} className="w-full text-left px-4 py-2.5 flex items-start gap-3 hover:bg-brand-50/40">
        {showActor && <span className="mt-0.5 w-8 h-8 rounded-full bg-brand-50 text-brand-700 text-xs font-black flex items-center justify-center shrink-0">{initials(who)}</span>}
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
            {showActor && <span className="font-bold text-slate-900">{who}</span>}
            <span className={`px-1.5 py-px rounded-md border text-[11px] font-bold ${OP_CLS[a.op]}`}>{ENTITY[a.entity] || a.entity} {OP[a.op]}</span>
          </span>
          <span className="block text-sm text-slate-800 break-words">{a.title || '—'}</span>
          {sum && <span className="block text-xs text-slate-500 break-words">{sum}</span>}
        </span>
        <span className="text-xs text-slate-500 tabular-nums shrink-0 mt-0.5">{hhmm(a.at)}</span>
      </button>
      {open && (
        <div className="px-4 pb-3 space-y-2">
          {ch.length > 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600"><tr><th className="text-left px-3 py-1.5 font-bold w-1/4">Alan</th>{a.op !== 'ekle' && <th className="text-left px-3 py-1.5 font-bold">Eski</th>}<th className="text-left px-3 py-1.5 font-bold">{a.op === 'ekle' ? 'Değer' : 'Yeni'}</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {ch.map(([k, [o, n]]) => (
                    <tr key={k} className="align-top">
                      <td className="px-3 py-1.5 font-semibold text-slate-700">{FIELD[k] || k}</td>
                      {a.op !== 'ekle' && <td className="px-3 py-1.5 text-rose-700/80 line-through decoration-rose-300 break-words">{showVal(k, o, names)}</td>}
                      <td className="px-3 py-1.5 text-emerald-800 break-words">{showVal(k, n, names)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-xs text-slate-500">Alan ayrıntısı yok.</p>}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500">{new Date(a.at).toLocaleString('tr-TR')}</span>
            {a.entity === 'quotes' && a.recordId && a.op !== 'sil' && onOpenQuote && (
              <button type="button" onClick={() => onOpenQuote(a.recordId!)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-600 text-white font-bold"><ExternalLink className="w-3.5 h-3.5" /> Teklifi aç</button>
            )}
            {a.recordId && hist === null && (
              <button type="button" onClick={() => { setHist([]); fetchAudit({ entity: a.entity, record: a.recordId!, limit: 50 }).then(setHist).catch(() => setHist([])); }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white font-bold text-slate-700"><History className="w-3.5 h-3.5" /> Bu kaydın geçmişi</button>
            )}
          </div>
          {hist && hist.length > 0 && (
            <ol className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
              {hist.map(h => (
                <li key={h.id} className={`px-3 py-1.5 text-xs flex gap-2 ${h.id === a.id ? 'bg-brand-50/60' : ''}`}>
                  <span className="text-slate-500 tabular-nums shrink-0">{when(h.at)}</span>
                  <span className="min-w-0"><b className="text-slate-800">{(h.actor && names.get(h.actor)) || h.actorName}</b> {OP[h.op]}{h.op !== 'ekle' && changeSummary(h, names) ? ` · ${changeSummary(h, names)}` : ''}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
};

/** Hareket listesi: kişi + tür süzgeci, sayfa sayfa (her sayfa tek sorgu) */
const AuditList: React.FC<{ actor?: string; names: Map<string, string>; users?: Profile[]; onOpenQuote?: (id: string) => void; compact?: boolean }> = ({ actor: fixedActor, names, users, onOpenQuote, compact }) => {
  const [actor, setActor] = useState('');
  const [entity, setEntity] = useState('');
  const [loaded, setRows] = useState<AuditRow[] | null>(null);
  // Süzgeçsiz ilk sayfanın son hâli hemen görünür
  const [kept, keep] = useKept<AuditRow[]>('admin-audit');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const who = fixedActor || actor || undefined;
  const plain = !who && !entity;
  const rows = loaded ?? (plain && kept?.length ? kept : null);
  useEffect(() => {
    setRows(null); setErr('');
    fetchAudit({ actor: who, entity: entity || undefined }).then(r => { setRows(r); if (plain) keep(r); setMore(r.length >= 80); }).catch(e => { setErr(e?.message || 'Hareketler alınamadı.'); setRows([]); });
  }, [who, entity]);
  const loadMore = () => {
    if (!rows?.length) return;
    setBusy(true);
    fetchAudit({ actor: who, entity: entity || undefined, before: rows[rows.length - 1].id }).then(r => { setRows([...rows, ...r]); setMore(r.length >= 80); }).finally(() => setBusy(false));
  };
  return (
    <div>
      <div className={`flex flex-col sm:flex-row gap-2 ${compact ? 'px-0 pb-2' : 'px-4 py-3 border-b border-slate-100'}`}>
        {!fixedActor && users && (
          <select value={actor} onChange={e => setActor(e.target.value)} className={`${ctrl} sm:w-56`} aria-label="Kişi">
            <option value="">Herkes</option>
            {users.map(u => <option key={u.id} value={u.id}>{u.fullName || u.email}</option>)}
          </select>
        )}
        <div className="min-w-0 flex-1"><ChipRow items={ENTITY_CHIPS} value={entity} onChange={setEntity} /></div>
      </div>
      {err && <div className="m-3 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">{err}</div>}
      {!rows && <div className="py-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-500" /></div>}
      {rows && rows.length === 0 && !err && <Empty text="Henüz hareket yok. Bugünden itibaren yapılan her ekleme, değişiklik ve silme burada görünür." />}
      {rows && byDay(rows).map(g => (
        <div key={g.day}>
          <div className="sticky top-0 z-[1] px-4 py-1.5 bg-[#f2f6fc] text-[11px] font-black uppercase tracking-wide text-[#173F73] border-y border-slate-100">{g.day} · {g.rows.length}</div>
          <div className="divide-y divide-slate-100">{g.rows.map(a => <AuditItem key={a.id} a={a} names={names} showActor={!fixedActor} onOpenQuote={onOpenQuote} />)}</div>
        </div>
      ))}
      {rows && more && <MoreBtn busy={busy} onClick={loadMore} />}
    </div>
  );
};

/** Gönderilen bildirimler: kime, ne, kaç cihaza ulaştı */
const NotifList: React.FC<{ user?: string; names: Map<string, string>; users?: Profile[]; onOpenQuote?: (id: string) => void; compact?: boolean }> = ({ user: fixedUser, names, users, onOpenQuote, compact }) => {
  const [user, setUser] = useState('');
  const [loaded, setRows] = useState<NotifRow[] | null>(null);
  const [kept, keep] = useKept<NotifRow[]>('admin-notifs');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const who = fixedUser || user || undefined;
  const rows = loaded ?? (!who && kept?.length ? kept : null);
  useEffect(() => {
    setRows(null); setErr('');
    fetchNotifications({ user: who }).then(r => { setRows(r); if (!who) keep(r); setMore(r.length >= 80); }).catch(e => { setErr(e?.message || 'Bildirimler alınamadı.'); setRows([]); });
  }, [who]);
  const loadMore = () => {
    if (!rows?.length) return;
    setBusy(true);
    fetchNotifications({ user: who, before: rows[rows.length - 1].id }).then(r => { setRows([...rows, ...r]); setMore(r.length >= 80); }).finally(() => setBusy(false));
  };
  const quoteOf = (url: string | null) => /open-quote=([^&]+)/.exec(url || '')?.[1];
  return (
    <div>
      {!fixedUser && users && (
        <div className={`flex gap-2 ${compact ? 'pb-2' : 'px-4 py-3 border-b border-slate-100'}`}>
          <select value={user} onChange={e => setUser(e.target.value)} className={`${ctrl} sm:w-56`} aria-label="Kişi">
            <option value="">Herkese giden</option>
            {users.map(u => <option key={u.id} value={u.id}>{u.fullName || u.email}</option>)}
          </select>
        </div>
      )}
      {err && <div className="m-3 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">{err}</div>}
      {!rows && <div className="py-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-500" /></div>}
      {rows && rows.length === 0 && !err && <Empty text="Henüz bildirim kaydı yok. Bugünden itibaren gönderilen her bildirim burada görünür." />}
      {rows && byDay(rows).map(g => (
        <div key={g.day}>
          <div className="sticky top-0 z-[1] px-4 py-1.5 bg-[#f2f6fc] text-[11px] font-black uppercase tracking-wide text-[#173F73] border-y border-slate-100">{g.day} · {g.rows.length}</div>
          <div className="divide-y divide-slate-100">
            {g.rows.map(n => {
              const qid = quoteOf(n.url);
              const to = (n.userId && names.get(n.userId)) || 'Bilinmiyor';
              return (
                <div key={n.id} className="px-4 py-2.5 flex items-start gap-3">
                  <span className={`mt-0.5 w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${n.devices ? 'bg-amber-50 text-amber-600' : 'bg-slate-100 text-slate-400'}`}>{n.devices ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-1.5 text-sm">
                      <span className="font-bold text-slate-900 break-words">{n.title}</span>
                      {!fixedUser && <span className="text-xs text-slate-500">→ {to}</span>}
                    </span>
                    <span className="block text-sm text-slate-700 break-words whitespace-pre-line">{n.body}</span>
                    <span className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px]">
                      {n.devices ? <span className="text-slate-500">{n.devices} cihaza gönderildi</span> : <span className="px-1.5 py-px rounded bg-slate-100 text-slate-600 font-bold">Telefona ulaşmadı (bildirim kapalı)</span>}
                      {qid && onOpenQuote && <button type="button" onClick={() => onOpenQuote(qid)} className="font-bold text-brand-700 hover:underline">Teklifi aç</button>}
                    </span>
                  </span>
                  <span className="text-xs text-slate-500 tabular-nums shrink-0 mt-0.5">{hhmm(n.at)}</span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {rows && more && <MoreBtn busy={busy} onClick={loadMore} />}
    </div>
  );
};

/** Kişinin girişleri (son 30 gün) */
const VisitList: React.FC<{ userId: string }> = ({ userId }) => {
  const [rows, setRows] = useState<string[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { setErr(false); fetchVisits(userId).then(setRows).catch(() => setErr(true)); }, [userId]);
  if (err) return <Empty text="Girişler alınamadı; bağlantıyı kontrol edin." />;
  if (!rows) return <div className="py-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-500" /></div>;
  if (!rows.length) return <Empty text="Son 30 günde giriş kaydı yok." />;
  const days = byDay(rows.map(at => ({ at })));
  return (
    <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
      {days.map(d => (
        <div key={d.day} className="px-3 py-2 flex items-baseline gap-3 text-sm">
          <span className="font-bold text-slate-800 w-40 shrink-0">{d.day}</span>
          <span className="text-slate-600 tabular-nums break-words">{d.rows.map(r => hhmm(r.at)).reverse().join(' · ')}</span>
        </div>
      ))}
    </div>
  );
};

/** Kişinin teklifleri (cihazdaki veriden; ek sorgu yok) */
const QuoteList: React.FC<{ quotes: Quote[]; onOpenQuote?: (id: string) => void }> = ({ quotes, onOpenQuote }) => {
  const [n, setN] = useState(30);
  if (!quotes.length) return <Empty text="Bu kişinin açtığı teklif yok." />;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
      {quotes.slice(0, n).map(q => (
        <button key={q.id} type="button" onClick={() => onOpenQuote?.(q.id)} className="w-full text-left px-3 py-2.5 flex items-start gap-3 hover:bg-brand-50/40">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-slate-900 break-words">{q.customerName}</span>
            <span className="block text-xs text-slate-500 tabular-nums">{new Date(q.createdAt).toLocaleDateString('tr-TR')} · No {q.quoteNumber || '—'}</span>
          </span>
          <span className="shrink-0 flex flex-col items-end gap-1">
            <span className="text-sm font-bold text-slate-800 tabular-nums whitespace-nowrap">{trMoney(q.totalAmount || 0)} {q.currency}</span>
            <StatusPill status={q.status} />
          </span>
        </button>
      ))}
      {quotes.length > n && <MoreBtn busy={false} onClick={() => setN(n + 30)} />}
    </div>
  );
};

type PTab = 'perms' | 'acts' | 'notifs' | 'visits' | 'quotes';

/** Kişi ayrıntısı: yetkiler, hareketleri, aldığı bildirimler, girişleri, teklifleri */
const PersonDetail: React.FC<{ u: Profile; me: boolean; busy: boolean; tab: PTab; setTab: (t: PTab) => void; run: (fn: () => Promise<unknown>, ok?: string) => Promise<boolean>; names: Map<string, string>; quotes: Quote[]; onOpenQuote?: (id: string) => void }> = ({ u, me, busy, tab, setTab, run, names, quotes, onOpenQuote }) => {
  const mine = useMemo(() => quotes.filter(q => q.ownerId === u.id).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')), [quotes, u.id]);
  const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
  const thisMonth = mine.filter(q => new Date(q.createdAt) >= month);
  const approved = thisMonth.filter(q => q.status === 'onaylandi').length;
  return (
    <div className="border-t border-slate-100 bg-slate-50/60">
      <div className="px-4 pt-3 grid grid-cols-3 gap-2">
        {[
          { l: 'Bu ay teklif', v: thisMonth.length },
          { l: 'Bu ay onay', v: approved },
          { l: 'Toplam teklif', v: mine.length },
        ].map(s => (
          <div key={s.l} className="rounded-xl bg-white border border-slate-200 px-3 py-2">
            <div className="text-[11px] font-bold text-slate-500">{s.l}</div>
            <div className="text-lg font-black text-slate-900 tabular-nums">{s.v}</div>
          </div>
        ))}
      </div>
      <div className="px-2 pt-2">
        <UnderlineTabs<PTab> small value={tab} onChange={setTab} items={[
          { key: 'perms', label: 'Yetkiler' }, { key: 'acts', label: 'Hareketleri' }, { key: 'notifs', label: 'Bildirimleri' },
          { key: 'visits', label: 'Girişleri' }, { key: 'quotes', label: `Teklifleri (${mine.length})` },
        ]} />
      </div>
      {tab === 'perms' && <UserDetail u={u} me={me} busy={busy} run={run} />}
      {tab !== 'perms' && (
        <div className="p-3">
          {tab === 'acts' && <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden max-h-[32rem] overflow-y-auto"><AuditList actor={u.id} names={names} onOpenQuote={onOpenQuote} /></div>}
          {tab === 'notifs' && <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden max-h-[32rem] overflow-y-auto"><NotifList user={u.id} names={names} onOpenQuote={onOpenQuote} /></div>}
          {tab === 'visits' && <VisitList userId={u.id} />}
          {tab === 'quotes' && <QuoteList quotes={mine} onOpenQuote={onOpenQuote} />}
        </div>
      )}
    </div>
  );
};

const DEV_STATUS: Record<UserDevice['status'], { label: string; cls: string }> = {
  pending: { label: 'Bekliyor', cls: 'bg-amber-100 text-amber-800' },
  approved: { label: 'Onaylı', cls: 'bg-emerald-100 text-emerald-800' },
  blocked: { label: 'Engelli', cls: 'bg-rose-100 text-rose-700' },
};
type DevFilter = UserDevice['status'] | 'all';

/** Cihazlar: kim hangi cihazdan giriyor; onayla / onayı kaldır / engelle / adını değiştir / sil (sayfa açılınca tek sorgu) */
const DeviceList: React.FC<{ users: Profile[]; names: Map<string, string>; onCount: (n: number) => void; demo?: UserDevice[] }> = ({ users, names, onCount, demo }) => {
  const [rows, setRows] = useKept<UserDevice[]>('admin-devices', demo);
  const [filter, setFilter] = useState<DevFilter | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const load = () => demo ? Promise.resolve() : fetchDevices().then(r => { setRows(r); onCount(r.filter(d => d.status === 'pending').length); }).catch(e => { setErr(e?.message || 'Cihazlar alınamadı.'); });
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id); setErr('');
    try { await fn(); await load(); } catch (e: any) { setErr(e?.message || 'İşlem yapılamadı.'); }
    finally { setBusy(''); }
  };
  const act = (d: UserDevice, st: UserDevice['status'] | 'removed') => run(d.id, () => setDeviceStatus(d.id, st));

  const list = rows || [];
  const count = (st: UserDevice['status']) => list.filter(d => d.status === st).length;
  // İlk açılışta: bekleyen varsa "Bekliyor", yoksa "Onaylı"
  const f: DevFilter = filter ?? (count('pending') ? 'pending' : 'approved');
  const userById = useMemo(() => new Map(users.map(u => [u.id, u])), [users]);
  const noDevice = useMemo(() => {
    const ok = new Set(list.filter(d => d.status === 'approved').map(d => d.userId));
    return users.filter(u => u.status === 'active' && !ok.has(u.id));
  }, [list, users]);
  const shown = useMemo(() => {
    const t = q.trim().toLocaleLowerCase('tr');
    const order = { pending: 0, approved: 1, blocked: 2 };
    return list
      .filter(d => f === 'all' || d.status === f)
      .filter(d => !t || [d.label, d.loginName, d.ip, names.get(d.userId), userById.get(d.userId)?.email].some(x => x?.toLocaleLowerCase('tr').includes(t)))
      .sort((a, b) => order[a.status] - order[b.status] || b.lastSeen.localeCompare(a.lastSeen));
  }, [list, f, q, names, userById]);

  if (!rows && err) return <div className="py-8 text-center text-sm text-slate-600">Cihazlar alınamadı; bağlantıyı kontrol edin. <button type="button" onClick={() => { setErr(''); load(); }} className="font-bold text-[#006DBB]">Tekrar dene</button></div>;
  if (!rows) return <div className="py-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-500" /></div>;
  const tiles = [
    { l: 'Onay bekleyen', v: count('pending'), c: 'text-amber-600', go: 'pending' as DevFilter },
    { l: 'Onaylı cihaz', v: count('approved'), c: 'text-emerald-600', go: 'approved' as DevFilter },
    { l: 'Engellenen', v: count('blocked'), c: 'text-rose-600', go: 'blocked' as DevFilter },
    { l: 'Onaylı cihazı olmayan kişi', v: noDevice.length, c: 'text-slate-900', go: null },
  ];
  const btn = 'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold';
  return (
    <div className="p-3 sm:p-4 space-y-3">
      <p className="text-sm text-slate-600">Uygulamaya yalnız onayladığınız cihazlardan girilir. Her tarayıcı ayrı cihazdır (aynı bilgisayarda Chrome ve Edge iki cihaz); tarayıcı verisi silinirse cihaz yeniden onay ister.</p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {tiles.map(t => (
          <button key={t.l} type="button" onClick={() => t.go && setFilter(t.go)} className="rounded-2xl border border-slate-200 bg-white p-3 text-left hover:ring-2 hover:ring-brand-200">
            <span className="block text-xs font-bold text-slate-500">{t.l}</span>
            <span className={`block text-2xl font-black tabular-nums ${t.c}`}>{t.v}</span>
          </button>
        ))}
      </div>

      <ChipRow<DevFilter> value={f} onChange={setFilter} items={[
        { key: 'pending', label: `Bekliyor (${count('pending')})` },
        { key: 'approved', label: `Onaylı (${count('approved')})` },
        { key: 'blocked', label: `Engelli (${count('blocked')})` },
        { key: 'all', label: `Tümü (${list.length})` },
      ]} />
      <div className="flex gap-2">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Kişi ya da cihaz ara" className={`${ctrl} flex-1 min-w-0`} />
        <button type="button" onClick={() => { setRows(demo || null); load(); }} className={`${ctrl} inline-flex items-center gap-1.5 font-bold`}><RefreshCw className="w-4 h-4" /> Yenile</button>
      </div>

      {err && <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">{err}</div>}

      <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
        {!shown.length && <Empty text={f === 'pending' ? 'Onay bekleyen cihaz yok.' : 'Cihaz yok.'} />}
        {shown.map(d => {
          const u = userById.get(d.userId);
          const nameOff = !!d.loginName && !!u?.fullName && !sameName(d.loginName, u.fullName);
          return (
            <div key={d.id} className={`flex flex-wrap items-center gap-3 px-3 sm:px-4 py-3 ${d.status === 'pending' ? 'bg-amber-50/40' : ''}`}>
              <span className="w-10 h-10 rounded-2xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0"><Smartphone className="w-5 h-5" /></span>
              <span className="min-w-0 flex-1">
                {editing?.id === d.id ? (
                  <span className="flex items-center gap-1.5">
                    <input autoFocus value={editing.label} onChange={e => setEditing({ id: d.id, label: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { run(d.id, () => renameDevice(d.id, editing.label)); setEditing(null); } if (e.key === 'Escape') setEditing(null); }}
                      className={`${ctrl} h-8 flex-1 min-w-0`} placeholder="Cihaz adı (ör. Emre iPhone)" />
                    <button type="button" onClick={() => { run(d.id, () => renameDevice(d.id, editing.label)); setEditing(null); }} className={`${btn} bg-brand-600 text-white`}>Kaydet</button>
                  </span>
                ) : (
                  <span className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-slate-900 break-words">{d.label || 'Cihaz'}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${DEV_STATUS[d.status].cls}`}>{DEV_STATUS[d.status].label}</span>
                  </span>
                )}
                <span className="block text-xs text-slate-600 break-words">{names.get(d.userId) || 'Kişi'}{u?.email ? ` · ${u.email}` : ''}</span>
                {d.loginName && (
                  <span className={`block text-xs break-words ${nameOff ? 'text-rose-700 font-bold' : 'text-slate-500'}`}>
                    Girişte yazılan ad: {d.loginName}{nameOff ? ' · kayıtlı adla uyuşmuyor' : ''}
                  </span>
                )}
                <span className="block text-[11px] text-slate-500">{d.ip ? `IP ${d.ip} · ` : ''}ilk {when(d.createdAt)} · son {when(d.lastSeen)}{d.decidedAt && d.status !== 'pending' ? ` · karar ${when(d.decidedAt)}` : ''}</span>
              </span>
              <span className="flex items-center gap-1.5 ml-auto flex-wrap justify-end">
                {busy === d.id && <Loader2 className="w-4 h-4 animate-spin text-slate-500" />}
                {d.status !== 'approved' && (
                  <button onClick={() => act(d, 'approved')} disabled={!!busy} className={`${btn} bg-emerald-600 text-white`}><Check className="w-3.5 h-3.5" /> {d.status === 'blocked' ? 'Engeli kaldır' : 'Onayla'}</button>
                )}
                {d.status === 'approved' && (
                  <button onClick={() => act(d, 'pending')} disabled={!!busy} className={`${btn} border border-amber-200 text-amber-800`}><Undo2 className="w-3.5 h-3.5" /> Onayı kaldır</button>
                )}
                {d.status !== 'blocked' && (
                  <button onClick={() => act(d, 'blocked')} disabled={!!busy} className={`${btn} border border-rose-200 text-rose-700`}><ShieldOff className="w-3.5 h-3.5" /> Engelle</button>
                )}
                <button onClick={() => setEditing({ id: d.id, label: d.label || '' })} title="Adını değiştir" aria-label="Adını değiştir" className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"><Pencil className="w-4 h-4" /></button>
                {confirmDel === d.id ? (
                  <span className="inline-flex items-center gap-1">
                    <button onClick={() => { setConfirmDel(null); act(d, 'removed'); }} className={`${btn} bg-rose-600 text-white`}>Evet, sil</button>
                    <button onClick={() => setConfirmDel(null)} className="px-2 py-1.5 text-xs text-slate-500">Vazgeç</button>
                  </span>
                ) : (
                  <button onClick={() => setConfirmDel(d.id)} title="Listeden sil (cihaz yeniden onay ister)" aria-label="Cihazı sil" className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50"><Trash2 className="w-4 h-4" /></button>
                )}
              </span>
            </div>
          );
        })}
      </div>

      {noDevice.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4">
          <h3 className="font-bold text-slate-900 text-sm">Onaylı cihazı olmayan aktif kullanıcılar</h3>
          <p className="text-xs text-slate-500 mt-0.5">Bunlar şu an uygulamaya giremez. Girmeyi denediklerinde cihazları "Bekliyor" listesine düşer, size bildirim gelir.</p>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {noDevice.map(u => <span key={u.id} className="px-2.5 py-1 rounded-full bg-slate-100 text-xs font-semibold text-slate-700 break-words">{u.fullName || u.email}</span>)}
          </div>
        </div>
      )}
      <p className="text-xs text-slate-500">Onayı kaldırılan ya da engellenen cihazın açık oturumu hemen kapanır. Silinen cihaz listeden çıkar; aynı cihaz yeniden girmek isterse tekrar onay ister.</p>
    </div>
  );
};

type MainTab = 'people' | 'acts' | 'notifs' | 'devices';

/** Yönetim: kişiler (yetki, hareket, bildirim, giriş, teklif), tüm hareketler ve tüm bildirimler (sadece yönetici görür) */
export const AdminPanel: React.FC<{ meId: string; activities?: ActivityLog[]; newRequest?: number; demoUsers?: Profile[]; demoDevices?: UserDevice[]; initialTab?: MainTab; quotes?: Quote[]; onOpenQuote?: (id: string) => void }> = ({ meId, newRequest, demoUsers, demoDevices, initialTab, quotes = [], onOpenQuote }) => {
  const [users, setUsers] = useKept<Profile[]>('admin-users', demoUsers);
  const [main, setMain] = useState<MainTab>(initialTab || 'people');
  const [open, setOpen] = useState<string | null>(null);
  const [ptab, setPtab] = useState<PTab>('perms');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [today, setToday] = useState<{ visits: number; audit: number; notifs: number } | null>(null);
  const [devPending, setDevPending] = useState(0);

  const load = () => listProfiles().then(setUsers).catch(e => setErr(e.message || 'Kullanıcılar alınamadı.'));
  useEffect(() => { if (!demoUsers) { load(); fetchTodayCounts().then(setToday).catch(() => undefined); countPendingDevices().then(setDevPending).catch(() => undefined); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (newRequest) setAdding(true); }, [newRequest]);

  const runFor = (id: string) => async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(id); setErr(''); setMsg('');
    try { await fn(); await load(); if (ok) setMsg(ok); return true; }
    catch (e: any) { setErr(e?.message || 'İşlem yapılamadı.'); return false; }
    finally { setBusy(''); }
  };

  const sorted = useMemo(() => {
    const order = { pending: 0, active: 1, suspended: 2 };
    return [...(users || [])].sort((a, b) => order[a.status] - order[b.status] || (a.fullName || a.email).localeCompare(b.fullName || b.email, 'tr'));
  }, [users]);
  const names = useMemo(() => new Map((users || []).map(u => [u.id, u.fullName || u.email])), [users]);
  const pending = sorted.filter(u => u.status === 'pending').length;
  const active = sorted.filter(u => u.status === 'active').length;
  const onlineNow = sorted.filter(u => u.lastSeen && Date.now() - new Date(u.lastSeen).getTime() < 15 * 60e3).length;
  const openPerson = (id: string, t: PTab) => { if (open === id && ptab === t) setOpen(null); else { setOpen(id); setPtab(t); } };

  const stats = [
    { l: 'Aktif kişi', v: users ? active : '…', sub: !users ? (err ? 'alınamadı' : 'yükleniyor…') : pending ? `${pending} onay bekliyor` : `${sorted.filter(u => u.isAdmin).length} yönetici`, I: Users, c: 'bg-brand-50 text-brand-600', go: 'people' as MainTab },
    { l: 'Şu an açık', v: users ? onlineNow : '…', sub: today ? `bugün ${today.visits} giriş` : 'son 15 dk', I: Activity, c: 'bg-emerald-50 text-emerald-600', go: 'people' as MainTab },
    { l: 'Bugün hareket', v: today?.audit ?? '…', sub: 'ekleme · değişiklik', I: History, c: 'bg-sky-50 text-sky-600', go: 'acts' as MainTab },
    { l: 'Bugün bildirim', v: today?.notifs ?? '…', sub: 'gönderilen', I: Bell, c: 'bg-amber-50 text-amber-600', go: 'notifs' as MainTab },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map(s => (
          <button key={s.l} type="button" onClick={() => setMain(s.go)} className={`${listCard} p-3 sm:p-4 text-left flex items-center gap-3 hover:ring-2 hover:ring-brand-200`}>
            <span className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${s.c}`}><s.I className="w-5 h-5" /></span>
            <span className="min-w-0">
              <span className="block text-xs font-bold text-slate-500">{s.l}</span>
              <span className="block text-xl font-black text-slate-900 tabular-nums leading-tight">{s.v}</span>
              <span className="block text-[11px] text-slate-500">{s.sub}</span>
            </span>
          </button>
        ))}
      </div>

      {err && <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">{err}</div>}
      {msg && <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-semibold">{msg}</div>}

      <section className={`${listCard} overflow-hidden`}>
        <header className="flex flex-wrap items-end gap-2 px-2 sm:px-3 pt-2 border-b border-slate-100">
          <div className="min-w-0 flex-1 -mb-px">
            <UnderlineTabs<MainTab> value={main} onChange={setMain} items={[
              { key: 'people', label: <span className="inline-flex items-center gap-1.5"><UserRound className="w-4 h-4" /> Kişiler <span className="text-xs text-slate-500">{users?.length ?? ''}</span></span> },
              { key: 'acts', label: <span className="inline-flex items-center gap-1.5"><History className="w-4 h-4" /> Hareketler</span> },
              { key: 'notifs', label: <span className="inline-flex items-center gap-1.5"><Bell className="w-4 h-4" /> Bildirimler</span> },
              { key: 'devices', label: <span className="inline-flex items-center gap-1.5"><Smartphone className="w-4 h-4" /> Cihazlar {devPending > 0 && <span className="px-1.5 rounded-full bg-amber-500 text-white text-[11px]">{devPending}</span>}</span> },
            ]} />
          </div>
        </header>

        {main === 'people' && (
          <>
            {!users && !err && <div className="py-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-500" /></div>}
            <div className="divide-y divide-slate-100">
              {sorted.map(u => {
                const me = u.id === meId;
                const isOpen = open === u.id;
                const nm = u.fullName || u.email.split('@')[0];
                const online = u.lastSeen && Date.now() - new Date(u.lastSeen).getTime() < 15 * 60e3;
                return (
                  <div key={u.id} className={u.status === 'pending' ? 'bg-amber-50/40' : ''}>
                    <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <button onClick={() => openPerson(u.id, isOpen ? ptab : 'acts')} className="min-w-0 basis-full sm:basis-0 flex-1 text-left flex items-center gap-3">
                        <span className="relative shrink-0">
                          <span className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-black ${u.isAdmin ? 'bg-indigo-100 text-indigo-700' : 'bg-brand-50 text-brand-700'}`}>{initials(nm)}</span>
                          {online && <span className="absolute -right-0.5 -bottom-0.5 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white" title="Şu an açık" />}
                        </span>
                        <span className="min-w-0">
                          <span className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-slate-900 break-words">{nm}{me ? ' (siz)' : ''}</span>
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${STATUS[u.status].cls}`}>{STATUS[u.status].label}</span>
                            {u.isAdmin && <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 text-[11px] font-bold"><ShieldCheck className="w-3 h-3" /> Yönetici</span>}
                          </span>
                          <span className="block text-xs text-slate-500 break-words">{u.email} · son görülme {when(u.lastSeen)}</span>
                        </span>
                      </button>
                      <div className="flex items-center gap-2 ml-auto">
                        {busy === u.id && <Loader2 className="w-4 h-4 animate-spin text-slate-500" />}
                        {!me && u.status !== 'active' && (
                          <button onClick={() => runFor(u.id)(() => updateProfile(u.id, { status: 'active' }), 'Kullanıcı aktif.')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">
                            {u.status === 'pending' ? <><Check className="w-3.5 h-3.5" /> Onayla</> : <><Play className="w-3.5 h-3.5" /> Aktif et</>}
                          </button>
                        )}
                        {!me && u.status === 'active' && (
                          <button onClick={() => runFor(u.id)(() => updateProfile(u.id, { status: 'suspended' }), 'Kullanıcı askıya alındı.')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-bold">
                            <Pause className="w-3.5 h-3.5" /> Askıya al
                          </button>
                        )}
                        {!me && (confirmDel === u.id ? (
                          <span className="inline-flex items-center gap-1">
                            <button onClick={() => { setConfirmDel(null); runFor(u.id)(() => removeUser(u.id), 'Kullanıcı silindi.'); }}
                              className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold">Evet, sil</button>
                            <button onClick={() => setConfirmDel(null)} className="px-2 py-1.5 text-xs text-slate-500">Vazgeç</button>
                          </span>
                        ) : (
                          <button onClick={() => setConfirmDel(u.id)} title="Kullanıcıyı sil" aria-label="Kullanıcıyı sil" className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        ))}
                        <button onClick={() => openPerson(u.id, 'perms')} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-brand-700 hover:bg-brand-50">
                          Yetkiler
                        </button>
                        <button onClick={() => openPerson(u.id, isOpen ? ptab : 'acts')} aria-label="Ayrıntı" className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
                          <ChevronDown className={`w-4 h-4 transition ${isOpen ? 'rotate-180' : ''}`} />
                        </button>
                      </div>
                    </div>
                    {isOpen && <PersonDetail u={u} me={me} busy={busy === u.id} tab={ptab} setTab={setPtab} run={runFor(u.id)} names={names} quotes={quotes} onOpenQuote={onOpenQuote} />}
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-slate-500 px-4 py-3 border-t border-slate-100">Kişiye dokununca hareketleri, aldığı bildirimler, girişleri ve teklifleri açılır. Yetkiler veritabanında da uygulanır; değişiklik kişinin uygulamasında bir sonraki açılışta geçerli olur.</p>
          </>
        )}
        {main === 'acts' && <AuditList names={names} users={sorted} onOpenQuote={onOpenQuote} />}
        {main === 'notifs' && <NotifList names={names} users={sorted} onOpenQuote={onOpenQuote} />}
        {main === 'devices' && <DeviceList users={sorted} names={names} onCount={setDevPending} demo={demoDevices} />}
      </section>

      {adding && <AddUserModal onClose={() => setAdding(false)} onDone={load} />}
    </div>
  );
};
