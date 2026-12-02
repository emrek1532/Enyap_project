import React from 'react';
import { Clock } from 'lucide-react';
import type { Profile } from '../lib/access';

/** Onay bekleyen / askıdaki kullanıcının gördüğü ekran */
export const PendingScreen: React.FC<{ status: Profile['status'] | 'missing'; email: string; onRefresh: () => void; onSignOut: () => void }> =
  ({ status, email, onRefresh, onSignOut }) => (
  <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
    <div className="max-w-sm w-full bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-3">
      <div className="mx-auto w-12 h-12 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center"><Clock className="w-6 h-6" /></div>
      <h1 className="font-black text-lg text-slate-900">{status === 'suspended' ? 'Hesabınız askıya alındı' : 'Onay bekleniyor'}</h1>
      <p className="text-sm text-slate-500">
        {status === 'suspended'
          ? 'Erişiminiz yönetici tarafından durduruldu. Bilgi için yöneticinizle görüşün.'
          : 'Hesabınız oluşturuldu. Yönetici onayladıktan sonra yetkili olduğunuz bölümleri görebilirsiniz.'}
      </p>
      <p className="text-xs text-slate-500">{email}</p>
      <div className="flex gap-2 justify-center pt-1">
        <button onClick={onRefresh} className="px-4 py-2 rounded-xl bg-brand-600 text-white text-sm font-bold">Tekrar kontrol et</button>
        <button onClick={onSignOut} className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm font-bold">Çıkış</button>
      </div>
    </div>
  </div>
);
