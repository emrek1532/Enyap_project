import React from 'react';
import { Clock, ShieldAlert, Smartphone } from 'lucide-react';
import type { Profile } from '../lib/access';
import { deviceLabel } from '../lib/devices';

type Status = Profile['status'] | 'missing' | 'device' | 'device-blocked';

const TEXT: Record<string, { title: string; body: string }> = {
  suspended: { title: 'Hesabınız askıya alındı', body: 'Erişiminiz yönetici tarafından durduruldu. Bilgi için yöneticinizle görüşün.' },
  device: { title: 'Cihaz onayı bekleniyor', body: 'Bu cihazdan ilk kez giriş yapılıyor. Yönetici bu cihazı onayladığında uygulama kendiliğinden açılır.' },
  'device-blocked': { title: 'Bu cihaz engellendi', body: 'Bu cihazdan giriş yönetici tarafından kapatıldı. Bilgi için yöneticinizle görüşün.' },
  other: { title: 'Onay bekleniyor', body: 'Hesabınız oluşturuldu. Yönetici onayladıktan sonra yetkili olduğunuz bölümleri görebilirsiniz.' },
};

/** Onay bekleyen / askıdaki kullanıcının ya da onaysız cihazın gördüğü ekran */
export const PendingScreen: React.FC<{ status: Status; email: string; onRefresh: () => void; onSignOut: () => void }> =
  ({ status, email, onRefresh, onSignOut }) => {
  const t = TEXT[status] || TEXT.other;
  const isDevice = status === 'device' || status === 'device-blocked';
  const Icon = status === 'device-blocked' ? ShieldAlert : isDevice ? Smartphone : Clock;
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="max-w-sm w-full bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-3">
        <div className={`mx-auto w-12 h-12 rounded-full flex items-center justify-center ${status === 'device-blocked' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'}`}><Icon className="w-6 h-6" /></div>
        <h1 className="font-black text-lg text-slate-900">{t.title}</h1>
        <p className="text-sm text-slate-500">{t.body}</p>
        {isDevice && <p className="text-xs font-bold text-slate-700">{deviceLabel(navigator.userAgent)}</p>}
        <p className="text-xs text-slate-500">{email}</p>
        <div className="flex gap-2 justify-center pt-1">
          <button onClick={onRefresh} className="px-4 py-2 rounded-xl bg-brand-600 text-white text-sm font-bold">Tekrar kontrol et</button>
          <button onClick={onSignOut} className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm font-bold">Çıkış</button>
        </div>
      </div>
    </div>
  );
};
