import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { dashboardValues, dailyMetrics, emptyTotals, groupValues, pool } from '../src/analytics/metrics.js';
import { employedDuring } from '../src/routes/dashboard.js';
import { prisma } from '../src/db.js';
import { signToken, type Role } from '../src/lib/auth.js';

it('pools replies and calculates the active/idle split', () => {
  const employee = emptyTotals();
  expect(dashboardValues(employee).averageReplySeconds).toBeNull();
  expect(dashboardValues(pool([
    { ...employee, replies: 1, replySeconds: 120, clockSeconds: 500, idleSeconds: 100 },
    { ...employee, replies: 4, replySeconds: 40, clockSeconds: 1000, idleSeconds: 400 },
  ]))).toMatchObject({ averageReplySeconds: 32, activeSeconds: 1000, idleSeconds: 500 });
});

it('averages only restricted metrics across the entire eligible roster', () => {
  const totals = { ...emptyTotals(), messages: 10, restrictedMessages: 5, restrictedSeconds: 90 };
  expect(groupValues(totals, 2)).toMatchObject({ messages: 10, restrictedMessages: 2.5, restrictedSeconds: 45 });
  expect(groupValues(emptyTotals(), 0).restrictedMessages).toBeNull();
});

it('includes hire and end dates and excludes days outside employment', () => {
  const before = new Date('2026-06-30');
  const hireDate = new Date('2026-07-01');
  const endDate = new Date('2026-07-10');
  const after = new Date('2026-07-11');
  const member = { hireDate, endDate };
  expect(employedDuring(member, before, before)).toBe(false);
  expect(employedDuring(member, before, hireDate)).toBe(true);
  expect(employedDuring(member, endDate, after)).toBe(true);
  expect(employedDuring(member, after, after)).toBe(false);
});

vi.hoisted(() => vi.stubEnv('JWT_SECRET', 'dashboard-tests-only'));

it.skipIf(!process.env.TEST_SEEDED_ANALYTICS)('checks Manila boundaries, reply eligibility, roles and filter timing', async () => {
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP.');
  try {
    const users = await prisma.user.findMany({ where: { isActive: true }, orderBy: { id: 'asc' } });
    const hr = users.find((user) => user.role === 'hr')!;
    const employee = users.find((user) => user.role === 'employee')!;
    const lead = users.find((user) => user.role === 'team_lead')!;
    const [boundaryActor] = await prisma.$queryRaw<{ id: number }[]>`SELECT sender_id AS id FROM messages WHERE sent_at >= '2026-11-01 16:00:00Z' AND sent_at < '2026-11-02 00:00:00Z' ORDER BY sent_at LIMIT 1`;
    const days = await dailyMetrics([boundaryActor.id], '2026-11-01', '2026-11-02');
    const [expected] = await prisma.$queryRaw<{ before: number; after: number; boundary: number }[]>`
      SELECT count(*) FILTER (WHERE sent_at < '2026-11-01 16:00:00Z')::int AS before,
        count(*) FILTER (WHERE sent_at >= '2026-11-01 16:00:00Z')::int AS after,
        count(*) FILTER (WHERE sent_at >= '2026-11-01 16:00:00Z' AND sent_at < '2026-11-02 00:00:00Z')::int AS boundary
      FROM messages WHERE sender_id = ${boundaryActor.id}
        AND sent_at >= '2026-10-31 16:00:00Z' AND sent_at < '2026-11-02 16:00:00Z'
    `;
    expect(days.find((d) => d.day === '2026-11-01')?.messages ?? 0).toBe(expected.before);
    expect(days.find((d) => d.day === '2026-11-02')?.messages ?? 0).toBe(expected.after);
    expect(expected.boundary).toBeGreaterThan(0);

    const samples = await prisma.$queryRaw<{ id: number; day: string; replies: number; seconds: number }[]>`
      SELECT attendance.employee_id AS id, attendance.shift_date::text AS day,
        count(*)::int AS replies, sum(EXTRACT(EPOCH FROM reply.sent_at - parent.sent_at))::float8 AS seconds
      FROM attendance_logs attendance
      JOIN messages reply ON reply.sender_id = attendance.employee_id
        AND reply.sent_at >= attendance.time_in AND reply.sent_at < attendance.time_out
      JOIN messages parent ON parent.id = reply.reply_to_id AND parent.sender_id <> reply.sender_id
      WHERE attendance.shift_date = '2026-11-02'
        AND reply.sent_at >= '2026-11-01 16:00:00Z' AND reply.sent_at < '2026-11-02 16:00:00Z'
      GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 1
    `;
    const [sample] = samples;
    const actual = await dailyMetrics([sample.id], sample.day, sample.day);
    expect(actual[0]).toMatchObject({ replies: sample.replies, replySeconds: sample.seconds });

    const [night] = await prisma.$queryRaw<{ id: number; day: string; clock: number; idle: number }[]>`
      SELECT log.employee_id AS id, log.shift_date::text AS day,
        EXTRACT(EPOCH FROM stop.at - log.time_in)::float8 AS clock,
        (SELECT sum(EXTRACT(EPOCH FROM i.ended_at - i.started_at))::float8
           FROM idle_periods i WHERE i.employee_id = log.employee_id
             AND i.started_at >= log.time_in AND i.started_at < stop.at) AS idle
      FROM attendance_logs log
      JOIN shift_assignments a ON a.employee_id = log.employee_id
        AND log.shift_date BETWEEN a.effective_from AND COALESCE(a.effective_to, 'infinity')
      JOIN shifts s ON s.id = a.shift_id AND s.code = 'NIGHT'
      CROSS JOIN LATERAL (
        SELECT ((log.shift_date + 1) + TIME '07:00') AT TIME ZONE 'Asia/Manila' AS at
      ) stop
      WHERE log.time_out IS NULL AND EXISTS (SELECT FROM idle_periods i
        WHERE i.employee_id = log.employee_id AND i.started_at >= (log.shift_date + 1)::timestamp AT TIME ZONE 'Asia/Manila'
          AND i.started_at < stop.at)
      ORDER BY log.id LIMIT 1
    `;
    const nightActual = await dailyMetrics([night.id], night.day, night.day);
    expect(nightActual[0]).toMatchObject({ clockSeconds: night.clock, idleSeconds: night.idle });

    const base = `http://127.0.0.1:${address.port}/dashboard`;
    const filter = async (query: string, user?: typeof hr) => {
      const begin = performance.now();
      const response = await fetch(`${base}?${query}`, { headers: user ? {
        Authorization: `Bearer ${signToken({ userId: user.id, employeeId: user.employeeId, role: user.role as Role })}`,
      } : {} });
      const data = await response.json();
      const ms = performance.now() - begin;
      console.info(`${response.status} ${user?.role ?? 'anonymous'} ${query}: ${ms.toFixed(1)} ms`);
      return { status: response.status, data, ms };
    };
    const month = 'from=2026-11-01&to=2026-11-30';
    expect((await filter(month)).status).toBe(401);
    expect((await filter('from=2026-02-30&to=2026-11-30', hr)).status).toBe(400);
    expect((await filter(month, employee)).data.people.map((row: { id: number }) => row.id)).toEqual([employee.employeeId]);
    const team = await filter(month, lead);
    const led = await prisma.team.findMany({ where: { leadEmployeeId: lead.employeeId } });
    expect(team.data.teams.map((row: { id: number }) => row.id).sort()).toEqual(led.map(({ id }) => id).sort());
    expect((await filter('from=2025-01-01&to=2025-01-31', hr)).data.hasActivity).toBe(false);

    const june = await filter('from=2026-06-01&to=2026-06-30&teamId=1', hr);
    expect(june.data.people).not.toContainEqual(expect.objectContaining({ id: 97 }));
    // Independent seed counts on either side of employee 97's hire date.
    const july = await filter('from=2026-07-05&to=2026-07-06&teamId=1', hr);
    expect(july.data.trend[0].restrictedMessages).toBeCloseTo(7 / 11);
    expect(july.data.trend[1].restrictedMessages).toBeCloseTo(10 / 12);
    const person = await filter('from=2026-07-05&to=2026-07-06&teamId=1&personId=97', hr);
    expect(person.data.selectedPerson.id).toBe(97);
    expect(person.data.trend[0].restrictedMessages).toBeNull();
    expect(person.data.trend[1].restrictedMessages).toBe(person.data.people.find((row: { id: number }) => row.id === 97).restrictedMessages);

    const care = await filter(`${month}&teamId=1`, hr);
    expect(care.data.selectedTeam.id).toBe(1);
    expect(care.data.teams.find((row: { id: number }) => row.id === 1).restrictedMessages).toBeCloseTo(332 / 12);
    const [expectedApps] = await prisma.$queryRaw<{ seconds: number }[]>`
      SELECT sum(a.duration_seconds)::float8 / 12 AS seconds FROM app_usage a
      JOIN employees e ON a.employee_id = e.id
      WHERE e.team_id = 1 AND a.category = 'restricted'
        AND a.started_at >= '2026-11-01 00:00:00+08' AND a.started_at < '2026-12-01 00:00:00+08'
        AND (a.started_at AT TIME ZONE 'Asia/Manila')::date BETWEEN e.hire_date AND COALESCE(e.end_date, 'infinity')
    `;
    expect(care.data.teams.find((row: { id: number }) => row.id === 1).restrictedSeconds).toBeCloseTo(expectedApps.seconds);

    for (const query of [month, `${month}&departmentId=1`, 'from=2026-06-01&to=2026-11-30']) {
      const result = await filter(query, hr);
      expect(result.status).toBe(200);
      expect(result.data.hasActivity).toBe(true);
      expect(result.ms).toBeLessThan(2000);
      if (query.startsWith('from=2026-06')) {
        expect(result.data.trend).toHaveLength(183);
        const [all] = await prisma.$queryRaw<{ messages: number }[]>`
          SELECT count(*)::int AS messages FROM messages m JOIN employees e ON e.id = m.sender_id
          WHERE (m.sent_at AT TIME ZONE 'Asia/Manila')::date BETWEEN e.hire_date AND COALESCE(e.end_date, 'infinity')
            AND m.sent_at >= '2026-06-01 00:00:00+08' AND m.sent_at < '2026-12-01 00:00:00+08'
        `;
        expect(result.data.trend.reduce((sum: number, row: { messages: number }) => sum + row.messages, 0)).toBe(all.messages);
      }
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await prisma.$disconnect();
  }
}, 20000);
