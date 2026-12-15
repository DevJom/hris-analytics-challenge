import { once } from 'node:events';
import type { Prisma } from '../src/generated/prisma/client.js';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { goalActuals, goalStatus } from '../src/analytics/goals.js';
import { emptyTotals } from '../src/analytics/metrics.js';
import { prisma } from '../src/db.js';
import { signToken, type Role } from '../src/lib/auth.js';

vi.hoisted(async () => {
  const { randomBytes } = await import('node:crypto');
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
});

// Let HTTP requests see uncommitted fixtures without modifying the seed.
let transaction: Prisma.TransactionClient | undefined;
vi.mock('../src/db.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/db.js')>();
  return { get prisma() { return transaction ?? original.prisma; } };
});

it('returns zero for each goal when no members qualify', () => {
  expect(Object.values(goalActuals([]))).toEqual([0, 0, 0, 0, 0, 0, 0]);
});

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
    const report = async (user: typeof hr, teamId?: number | string, status = 200) => {
      const response = await fetch(`http://127.0.0.1:${address.port}/goals?month=2026-11${teamId ? `&teamId=${teamId}` : ''}`, {
        headers: { Authorization: `Bearer ${signToken({ userId: user.id, employeeId: user.employeeId, role: user.role as Role })}` },
      });
      expect(response.status).toBe(status);
      return await response.json() as { teams: { id: number }[]; goals: {
        employeeId: number | null; teamId: number | null; code: string; actual: number;
      }[] };
    };
    for (const invalid of ['00', '1e0', '1.0', '-1', '2147483648', '1&teamId=2']) {
      await report(hr, invalid, 400);
    }
    const request = async (user: typeof hr, teamId?: number) => (await report(user, teamId)).goals;
    const personal = await request(employee);
    expect(personal).toHaveLength(7);
    expect(personal.every((row) => row.employeeId === employee.employeeId && row.teamId === null)).toBe(true);
    const [personalExpected] = await prisma.$queryRaw<{ actual: number }[]>`
      SELECT count(*)::int AS actual FROM restricted_message_events
      WHERE sender_id = ${employee.employeeId}
        AND occurred_at >= '2026-10-31 16:00:00Z' AND occurred_at < '2026-11-30 16:00:00Z'
    `;
    expect(personal.find((row) => row.code === 'restricted_messages')!.actual).toBe(personalExpected.actual);

    const [overtime] = await prisma.$queryRaw<{ hours: number }[]>`
      SELECT COALESCE(SUM(EXTRACT(EPOCH FROM o.end_at - o.start_at) / 3600), 0)::float8 AS hours
      FROM overtime_requests o JOIN employees e ON e.id = o.employee_id
      WHERE e.id = ${employee.employeeId} AND o.status = 'approved'
        AND o.shift_date BETWEEN '2026-11-01' AND '2026-11-30'
        AND o.shift_date >= e.hire_date AND (e.end_date IS NULL OR o.shift_date <= e.end_date)
    `;
    expect(personal.find((row) => row.code === 'approved_overtime_hours')!.actual).toBeCloseTo(overtime.hours);

    const team = await request(lead, led.id);
    expect((await report(lead, '0' + led.id)).goals).toEqual(team);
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

    const rollback = new Error('Roll back goal fixtures');
    try {
      await expect(prisma.$transaction(async (tx) => {
        transaction = tx;
        const { id: teamId } = await tx.team.create({ data: {
          name: 'Goals fixture', departmentId: led.departmentId, defaultShiftId: led.defaultShiftId,
          leadEmployeeId: lead.employeeId,
        } });
        const month = new Date('2026-11-01');
        const metrics = await tx.kpiMetric.findMany();
        const goals = metrics.map(({ id }) => ({ kpiMetricId: id, month, teamId, target: 1 }));
        const unknown = await tx.kpiMetric.create({ data: {
          code: 'constructor', name: 'Unsupported', higherIsBetter: false, unit: 'count', definition: '',
        } });
        await tx.goal.createMany({ data: [
          ...goals, { ...goals[0], employeeId: employee.employeeId }, { ...goals[0], kpiMetricId: unknown.id },
        ] });
        for (const user of [hr, admin, lead]) {
          const result = await report(user, teamId);
          expect(result.teams).toContainEqual({ id: teamId, name: 'Goals fixture' });
          expect(result.goals.map((row) => row.actual)).toEqual([0, 0, 0, 0, 0, 0, 0]);
        }
        const unrelated = users.find((user) => user.role === 'team_lead' && user.id !== lead.id)!;
        for (const user of [unrelated, employee]) {
          const result = await report(user, teamId);
          expect(result.teams.map(({ id }) => id)).not.toContain(teamId);
          expect(result.goals).toEqual([]);
        }

        // Nov 25–30 inclusive. Leave covers 27–30, including the Nov 30 holiday.
        // Only the 25th and 26th remain expected.
        const hireDate = new Date('2026-11-25');
        const endDate = new Date('2026-11-30');
        const { id: employeeId } = await tx.employee.create({ data: {
          firstName: 'Fictional', lastName: 'Member', employeeNo: 'GOAL-TEST', workEmail: 'goal@example.invalid',
          positionId: (await tx.position.findFirstOrThrow()).id, teamId, hireDate, endDate,
          employmentType: 'regular', status: 'active', monthlySalary: 1,
        } });
        await tx.shiftAssignment.create({ data: {
          employeeId, shiftId: 3, effectiveFrom: month, restDays: [],
        } });
        await tx.leaveRequest.create({ data: {
          employeeId, leaveTypeId: (await tx.leaveType.findFirstOrThrow()).id,
          startDate: new Date('2026-11-27'), endDate, status: 'approved', days: 4, reason: 'Fixture',
        } });
        await tx.attendanceLog.create({ data: {
          employeeId, shiftDate: hireDate, timeIn: new Date('2026-11-25T22:30:00+08:00'), source: 'fixture',
        } });
        const rows = await request(lead, teamId);
        expect(Object.fromEntries(rows.map(({ code, actual }) => [code, actual]))).toMatchObject({
          attendance_rate: 50, late_days: 1, active_hours: 8.5,
        });
        await tx.leaveRequest.deleteMany({ where: { employeeId } });
        // Five expected days after removing leave. The holiday shift ends Dec 1.
        await tx.attendanceLog.create({ data: {
          employeeId, shiftDate: endDate, timeIn: new Date('2026-11-30T22:00:00+08:00'), source: 'fixture',
        } });
        const withoutLeave = await request(lead, teamId);
        expect(Object.fromEntries(withoutLeave.map(({ code, actual }) => [code, actual]))).toMatchObject({
          attendance_rate: 40, late_days: 1, active_hours: 8.75,
        });
        throw rollback;
      }, { timeout: 15000 })).rejects.toBe(rollback);
    } finally {
      transaction = undefined;
    }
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
