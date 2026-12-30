// Liste inmeden, telefona düşen bildirim kutuda görünür; kaydı inince tek satır kalır (v1.72.6)
import { expect, it, vi } from 'vitest';
vi.mock('../src/lib/supabase', () => ({ supabase: { realtime: { onHeartbeat: () => undefined } } }));
const { withPushes } = await import('../src/lib/notifInbox');
const T = Date.parse('2026-12-30T10:00:00Z');
const row = (id: string, at: number, title: string, url: string, read = false) => ({ id, at: new Date(at).toISOString(), title, url, read, kind: 'other' as const });
const push = { at: T, title: 'Yeni talep', body: 'As Mühendislik', url: '/?open-request=1', tag: 'req-1' };

it('inmemiş bildirim yazısıyla en üstte, bir kez', () => {
  const l = withPushes([row('1', T - 86400000, 'Eski', '/?open-quote=2', true)], [push, { ...push, body: undefined, at: T + 50 }]);
  expect(l.map(n => n.title)).toEqual(['Yeni talep', 'Eski']);
  expect(l[0]).toMatchObject({ body: 'As Mühendislik', read: false, kind: 'request' });
});
it('kaydı inen bildirim ayrıca yazılmaz, okunmuşsa okunmuş kalır', () => {
  const l = withPushes([row('5', T - 2000, 'Yeni talep', '/?open-request=1', true)], [push]);
  expect(l).toHaveLength(1); expect(l[0].read).toBe(true);
});
it('aynı kaydın eski bildirimi yenisini gizlemez', () => {
  expect(withPushes([row('5', T - 3600000, 'Yeni talep', '/?open-request=1', true)], [push])).toHaveLength(2);
});
it('sohbet tek satır: yenisi eskisinin yerine geçer', () => {
  const l = withPushes([row('3', T - 3600000, 'Emre yazdı', '/?open-chat=a', true)], [{ at: T, title: 'Sıla yazdı', url: '/?open-chat=a&m=9' }]);
  expect(l.map(n => n.title)).toEqual(['Sıla yazdı']);
});
