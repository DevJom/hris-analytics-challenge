import { once } from 'node:events';
import { expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { goalActuals, goalStatus } from '../src/analytics/goals.js';
import { emptyTotals } from '../src/analytics/metrics.js';
import { prisma } from '../src/db.js';
import { signToken, type Role } from '../src/lib/auth.js';

it('pools underlying quantities before dividing and uses the headcount for count goals', () => {
  const totals = emptyTotals();
  const actual = goalActuals([
    { totals: { ...totals, workedDays: 1, replies: 1, replySeconds: 120, clockSeconds: 36000, idleSeconds: 7200,
      lateDays: 2, restrictedMessages: 6, restrictedSeconds: 600 }, expectedDays: 1, overtimeSeconds: 7200 },
    { totals: { ...totals, workedDays: 3, replies: 3, replySeconds: 60, clockSeconds: 50400, idleSeconds: 7200,
      lateDays: 0, restrictedMessages: 4, restrictedSeconds: 120 }, expectedDays: 5, overtimeSeconds: 0 },
  ]);
  expect(actual).toMatchObject({
    avg_reply_time: 45, active_hours: 5, late_days: 1, restricted_messages: 5,
    restricted_app_minutes: 6, approved_overtime_hours: 1,
  });
  expect(actual.attendance_rate).toBeCloseTo(66.66667);
  expect(goalStatus(3, 3, true)).toBe('on_track');
  expect(goalStatus(3, 3, false)).toBe('on_track');
  expect(goalStatus(2.999, 3, true)).toBe('behind');
  expect(goalStatus(3.001, 3, false)).toBe('behind');
});

it.skipIf(!process.env.TEST_SEEDED_GOALS)('checks personal and team actuals independently and enforces role scope', async () => {
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP.');
  try {
    const users = await prisma.user.findMany({ where: { isActive: true }, orderBy: { id: 'asc' } });
    const hr = users.find((user) => user.role === 'hr')!;
    const admin = users.find((user) => user.role === 'admin')!;
    const employee = users.find((user) => user.role === 'employee')!;
    const lead = users.find((user) => user.role === 'team_lead')!;
    const led = await prisma.team.findFirstOrThrow({ where: { leadEmployeeId: lead.employeeId } });
    const request = async (user: typeof hr, teamId?: number) => {
      const response = await fetch(`http://127.0.0.1:${address.port}/goals?month=2026-11${teamId ? `&teamId=${teamId}` : ''}`, {
        headers: { Authorization: `Bearer ${signToken({ userId: user.id, employeeId: user.employeeId, role: user.role as Role })}` },
      });
      expect(response.status).toBe(200);
      return (await response.json()).goals as { employeeId: number | null; teamId: number | null; code: string; actual: number }[];
    };
    const personal = await request(employee);
    expect(personal).toHaveLength(7);
    expect(personal.every((row) => row.employeeId === employee.employeeId && row.teamId === null)).toBe(true);
    const [personalExpected] = await prisma.$queryRaw<{ actual: number }[]>`
      SELECT count(*)::int AS actual FROM restricted_message_events
      WHERE sender_id = ${employee.employeeId}
        AND occurred_at >= '2026-10-31 16:00:00Z' AND occurred_at < '2026-11-30 16:00:00Z'
    `;
    expect(personal.find((row) => row.code === 'restricted_messages')!.actual).toBe(personalExpected.actual);

    const team = await request(lead, led.id);
    const roster = await prisma.employee.findMany({ where: { teamId: led.id }, select: { id: true } });
    expect(team.filter((row) => row.teamId === led.id)).toHaveLength(7);
    expect(team.every((row) => row.teamId === led.id || roster.some(({ id }) => id === row.employeeId))).toBe(true);
    expect(await request(lead, led.id === 1 ? 2 : 1)).toHaveLength(0);
    const [teamExpected] = await prisma.$queryRaw<{ actual: number }[]>`
      SELECT avg((SELECT count(*) FROM restricted_message_events r WHERE r.sender_id = e.id
        AND r.occurred_at >= '2026-10-31 16:00:00Z' AND r.occurred_at < '2026-11-30 16:00:00Z'
        AND (r.occurred_at AT TIME ZONE 'Asia/Manila')::date BETWEEN e.hire_date AND COALESCE(e.end_date, 'infinity')
      ))::float8 AS actual FROM employees e WHERE e.team_id = ${led.id}
        AND e.hire_date <= '2026-11-30' AND (e.end_date IS NULL OR e.end_date >= '2026-11-01')
    `;
    expect(team.find((row) => row.teamId === led.id && row.code === 'restricted_messages')!.actual)
      .toBeCloseTo(teamExpected.actual);

    const count = await prisma.goal.count({ where: { month: new Date('2026-11-01') } });
    expect(await request(hr)).toHaveLength(count);
    expect(await request(admin)).toHaveLength(count);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await prisma.$disconnect();
  }
}, 20000);

it('keeps exact hour targets on track without rounding near misses', () => {
  const member = { totals: { ...emptyTotals(), clockSeconds: 272160, workedDays: 18 }, expectedDays: 18, overtimeSeconds: 0 };
  const hours = goalActuals([member]).active_hours;
  expect(hours).toBe(4.2);
  expect(goalStatus(hours, 4.2, true)).toBe('on_track');
  member.totals.clockSeconds--;
  expect(goalStatus(goalActuals([member]).active_hours, 4.2, true)).toBe('behind');
});
