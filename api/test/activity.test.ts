import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { activityDays } from '../src/lib/activity.js';
import { signToken } from '../src/lib/auth.js';

it('splits Manila midnight, clips at both boundaries and rounds only daily totals', () => {
  const at = (time: string) => new Date('2026-06-' + time + '+08:00');
  const idle = [{ startedAt: at('01T23:57:46'), endedAt: at('02T00:01:01') }];
  const first = at('01T00:00:00');
  const second = at('02T00:00:00');
  const end = at('03T00:00:00');
  expect(activityDays(first, end, [{ sentAt: second }], idle)).toEqual([
    { day: '2026-06-01', messages: 0, idleMinutes: 2 },
    { day: '2026-06-02', messages: 1, idleMinutes: 1 },
  ]);
  expect(activityDays(first, second, [], idle)[0].idleMinutes).toBe(2);
  expect(activityDays(second, end, [], idle)[0].idleMinutes).toBe(1);
});

it('rejects malformed JSON without logging credentials and validates ranges before querying', async () => {
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP');
    const base = 'http://127.0.0.1:' + address.port;
    const response = await fetch(base + '/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":"dummy",}',
    });
    expect(response.status).toBe(400);
    expect(log).not.toHaveBeenCalled();
    const token = signToken({ userId: 1, employeeId: 1, role: 'employee' });
    for (const from of ['2026-02-30', '2026-13-01', '2026-06-02', '2025-05-31']) {
      const res = await fetch(base + '/employees/1/activity?from=' + from + '&to=2026-06-01', {
        headers: { Authorization: 'Bearer ' + token },
      });
      expect(res.status).toBe(400);
    }
  } finally {
    log.mockRestore();
    server.close();
  }
});
