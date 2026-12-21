import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, KeyRound, Loader2, Smartphone, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { UploadToken, createUploadToken, fetchUploadTokens, inboxUrl, revokeUploadToken } from '../lib/uploadTokens';

const day = (s: string | null) => (s ? new Date(s).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

const CopyBtn: React.FC<{ value: string; label: string }> = ({ value, label }) => {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); }
    catch { window.prompt('Kopyalayın:', value); }
  };
  return (
    <button type="button" onClick={copy} className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand-600 text-white text-xs font-bold">
      {done ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {done ? 'Kopyalandı' : label}
    </button>
  );
};

/**
 * "Kestirme anahtarı": iPhone/iPad paylaş menüsünden teklif PDF'i göndermek için kişiye özel anahtar.
 * Anahtar yalnız oluşturulurken bir kez gösterilir; iptal edilen anahtarla gönderim reddedilir.
 * Liste yalnız pencere açılınca bir kez çekilir.
 */
export const ShortcutKeys: React.FC<{ variant: 'icon' | 'dark' | 'wide'; className?: string }> = ({ variant, className = '' }) => {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<UploadToken[] | null>(null);
  const [label, setLabel] = useState('iPhone');
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = async () => {
    const { data } = await supabase.auth.getSession();
    const uid = data.session?.user.id;
    if (!uid) return;
    setList(await fetchUploadTokens(uid));
  };
  const show = () => { setOpen(true); setFresh(null); setErr(''); load().catch(e => setErr(e instanceof Error ? e.message : String(e))); };
  const create = async () => {
    setBusy(true); setErr('');
    try { setFresh(await createUploadToken(label)); await load(); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const revoke = async (t: UploadToken) => {
    if (!window.confirm(`"${t.label}" anahtarı iptal edilsin mi? Bu anahtarı kullanan kestirme artık PDF gönderemez.`)) return;
    setBusy(true); setErr('');
    try { await revokeUploadToken(t.id); await load(); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  return (
    <>
      {variant === 'dark' ? (
        <button onClick={show} title="Kestirme anahtarı (iPhone/iPad'den PDF gönder)" aria-label="Kestirme anahtarı"
          className={`w-9 h-9 flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition ${className}`}>
          <KeyRound className="w-4 h-4" />
        </button>
      ) : variant === 'icon' ? (
        <button onClick={show} title="Kestirme anahtarı (iPhone/iPad'den PDF gönder)" aria-label="Kestirme anahtarı"
          className={`w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-full bg-white border border-slate-200/80 shadow-xs text-slate-600 hover:text-brand-600 hover:border-brand-200 transition ${className}`}>
          <KeyRound className="w-4 h-4" />
        </button>
      ) : (
        <button onClick={show} className={`flex items-center justify-center gap-1.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 ${className}`}>
          <KeyRound className="w-3.5 h-3.5 text-brand-600" /> Kestirme anahtarı
        </button>
      )}
      {open && createPortal(
        <div className="fixed inset-0 z-[70] bg-slate-900/60 flex items-stretch sm:items-center justify-center sm:p-4" onClick={() => setOpen(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-white w-full sm:max-w-xl sm:rounded-3xl shadow-2xl flex flex-col h-full sm:h-auto sm:max-h-[90vh] overflow-hidden">
            <div className="flex items-center gap-2 px-4 sm:px-6 py-4 bg-gradient-to-br from-[#173F73] to-[#204D84] text-white pt-safe-4">
              <KeyRound className="w-5 h-5 text-sky-300" />
              <h3 className="flex-1 font-black text-lg tracking-tight">Kestirme anahtarı</h3>
              <button onClick={() => setOpen(false)} className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white shrink-0" aria-label="Kapat"><X className="w-5 h-5" /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 pb-safe text-sm text-slate-700">
              <p className="flex gap-2 text-slate-600"><Smartphone className="w-4 h-4 mt-0.5 shrink-0 text-brand-600" />
                iPhone/iPad'de "Enyap'a Gönder" kestirmesi, paylaş menüsünden teklif PDF'ini bu adrese anahtarınızla gönderir; teklif sizin adınıza kaydedilir.</p>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">Adres (URL)</label>
                <div className="flex items-center gap-2"><code className="flex-1 min-w-0 break-all text-xs bg-slate-50 border border-slate-200 rounded-lg p-2">{inboxUrl()}</code><CopyBtn value={inboxUrl()} label="Kopyala" /></div>
              </div>

              {fresh ? (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
                  <p className="font-bold text-amber-900">Yeni anahtar — yalnız şimdi görünür, kestirmeye yapıştırın:</p>
                  <div className="flex items-center gap-2"><code className="flex-1 min-w-0 break-all text-xs bg-white border border-amber-200 rounded-lg p-2">{fresh}</code><CopyBtn value={fresh} label="Kopyala" /></div>
                  <p className="text-[11px] text-amber-800">Kestirmede başlık: <b>Authorization</b> = <b>Bearer {fresh.slice(0, 8)}…</b> (Bearer, boşluk, anahtar). Anahtarı kimseyle paylaşmayın.</p>
                </div>
              ) : (
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">Cihaz adı</label>
                    <input value={label} onChange={e => setLabel(e.target.value)} maxLength={40}
                      className="w-full h-10 px-3 rounded-lg border border-slate-200 focus:border-brand-400 outline-none" placeholder="iPhone" />
                  </div>
                  <button onClick={create} disabled={busy} className="h-10 px-4 rounded-lg bg-brand-600 text-white font-bold disabled:opacity-60 inline-flex items-center gap-1.5">
                    {busy && <Loader2 className="w-4 h-4 animate-spin" />} Anahtar oluştur
                  </button>
                </div>
              )}
              {err && <p className="text-rose-600 text-xs font-semibold">{err}</p>}

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">Anahtarlarım</label>
                {list === null ? <p className="text-xs text-slate-500">Yükleniyor…</p> : !list.length ? <p className="text-xs text-slate-500">Henüz anahtar yok.</p> : (
                  <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                    {list.map(t => (
                      <li key={t.id} className="flex items-center gap-2 p-2.5">
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-slate-800 break-words">{t.label} <span className="text-slate-400 font-normal">…{t.hint}</span></p>
                          <p className="text-[11px] text-slate-500">Oluşturma {day(t.createdAt)} · son kullanım {day(t.lastUsedAt)} · {t.useCount} kez</p>
                        </div>
                        {t.revokedAt
                          ? <span className="shrink-0 text-[11px] font-bold text-slate-500 bg-slate-100 rounded-md px-2 py-1">İptal</span>
                          : <button onClick={() => revoke(t)} disabled={busy} className="shrink-0 text-xs font-bold text-rose-600 border border-rose-200 rounded-lg px-2.5 py-1.5 disabled:opacity-60">İptal et</button>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
};
