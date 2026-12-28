// Canlı bağlantı oturum hazır olmadan kurulmasın (v1.70.1)
import { beforeEach, expect, it, vi } from 'vitest';

const s = vi.hoisted(() => ({ session: null as any, cb: null as any, log: [] as string[] }));
vi.mock('../src/lib/supabase', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: s.session } }), onAuthStateChange: (cb: any) => { s.cb = cb; return { data: { subscription: { unsubscribe: () => s.log.push('unsub') } } }; } },
  realtime: { setAuth: async () => { s.log.push('auth'); }, onHeartbeat: () => undefined },
  removeChannel: () => s.log.push('remove'),
} }));
const { joinLive } = await import('../src/lib/wake');
const ch = { subscribe: () => s.log.push('join') } as any;
const wait = () => new Promise(r => setTimeout(r, 10));
beforeEach(() => { s.session = null; s.log = []; });

it('önce anahtar, sonra katılma; bir kez', async () => {
  s.session = {}; joinLive(ch); s.cb('INITIAL_SESSION', {}); await wait();
  expect(s.log.filter(x => x === 'join')).toHaveLength(1);
  expect(s.log[0]).toBe('auth');
});
it('oturum yokken beklenir, yenilenince katılır', async () => {
  joinLive(ch); await wait(); expect(s.log).toEqual([]);
  s.session = {}; s.cb('TOKEN_REFRESHED', {}); await wait();
  expect(s.log).toEqual(['auth', 'join']);
});
it('kapatılınca sonradan katılmaz', async () => {
  s.session = {}; joinLive(ch)(); await wait();
  expect(s.log).toEqual(['unsub', 'remove']);
});
