import { Router } from 'express';
import { prisma } from '../db.js';
import { Prisma } from '../generated/prisma/client.js';
import { currentUser, requireAuth } from '../lib/auth.js';
import { dayKey } from '../lib/dates.js';
import { dailyMetrics, pool } from '../analytics/metrics.js';
import { analyticsScope } from '../analytics/scope.js';
import { goalActuals, goalStatus, type GoalInputs } from '../analytics/goals.js';

export const goalsRouter = Router();

goalsRouter.get('/goals', requireAuth, async (req, res) => {
  const { month, teamId } = req.query;
  const teamFilter = teamId === undefined ? undefined : Number(teamId);
  if (typeof month !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)
    || (teamId !== undefined && (typeof teamId !== 'string' || !/^\d+$/.test(teamId) || Number(teamId) < 1 || Number(teamId) > 2147483647))) {
    res.status(400).json({ error: 'Use /goals?month=YYYY-MM with an optional positive integer team ID.' });
    return;
  }
  const scope = await analyticsScope(currentUser(res));
  if (!scope) {
    res.status(401).json({ error: 'Sign in first.' });
    return;
  }

  const members = scope.members.filter((member) => teamFilter === undefined || teamFilter === member.teamId);
  const people = new Map(members.map((member) => [member.id, member]));
  const unrestricted = scope.user.role === 'hr' || scope.user.role === 'admin';
  const ledIds = new Set(scope.leads.map(({ id }) => id));
  const teams = await prisma.team.findMany({
    where: unrestricted ? {} : { id: { in: [...ledIds, ...scope.members.map(({ teamId }) => teamId)] } },
    select: { id: true, name: true },
    orderBy: { id: 'asc' },
  });
  const teamGoals = teams.filter(({ id }) =>
    (teamFilter === undefined || teamFilter === id) && (unrestricted || ledIds.has(id)),
  );
  const teamNames = new Map(teamGoals.map((team) => [team.id, team.name]));
  const first = new Date(`${month}-01T00:00:00Z`);
  const next = new Date(first);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const from = dayKey(first);
  const through = dayKey(new Date(next.getTime() - 86400000));
  const ids = [...people.keys()];
  const [goals, daily, inputs] = await Promise.all([
    prisma.goal.findMany({
      where: { month: first, OR: [{ teamId: null, employeeId: { in: ids } }, { employeeId: null, teamId: { in: [...teamNames.keys()] } }] },
      include: { kpiMetric: true },
      orderBy: [{ teamId: { sort: 'asc', nulls: 'last' } }, { employeeId: 'asc' }, { kpiMetricId: 'asc' }],
    }),
    dailyMetrics(ids, from, through),
    ids.length ? prisma.$queryRaw<{ id: number; expectedDays: number; overtimeSeconds: number }[]>`
      SELECT e.id,
        (SELECT count(*)::int
          FROM generate_series(${from}::date::timestamp, ${through}::date::timestamp, INTERVAL '1 day') AS days(day)
          JOIN shift_assignments a ON a.employee_id = e.id
            AND days.day::date BETWEEN a.effective_from AND COALESCE(a.effective_to, 'infinity')
          WHERE days.day::date BETWEEN e.hire_date AND COALESCE(e.end_date, 'infinity')
            AND NOT (EXTRACT(ISODOW FROM days.day)::int = ANY(a.rest_days))
            AND NOT EXISTS (SELECT FROM holidays h WHERE h.holiday_date = days.day::date)
            AND NOT EXISTS (SELECT FROM leave_requests l WHERE l.employee_id = e.id AND l.status = 'approved'
              AND days.day::date BETWEEN l.start_date AND l.end_date)
        ) AS "expectedDays",
        COALESCE((SELECT SUM(EXTRACT(EPOCH FROM o.end_at - o.start_at))
          FROM overtime_requests o WHERE o.employee_id = e.id AND o.status = 'approved'
            AND o.shift_date BETWEEN ${from}::date AND ${through}::date
            AND o.shift_date BETWEEN e.hire_date AND COALESCE(e.end_date, 'infinity')), 0)::float8 AS "overtimeSeconds"
      FROM employees e
      WHERE e.id IN (${Prisma.join(ids)}) AND e.hire_date <= ${through}::date
        AND (e.end_date IS NULL OR e.end_date >= ${from}::date)
    ` : Promise.resolve([]),
  ]);

  const workdays = new Map<number, typeof daily>();
  for (const row of daily) {
    const rows = workdays.get(row.employeeId) ?? [];
    rows.push(row);
    workdays.set(row.employeeId, rows);
  }
  const byTeam = new Map<number, GoalInputs[]>();
  const personalActuals = new Map<number, ReturnType<typeof goalActuals>>();
  for (const { id, expectedDays, overtimeSeconds } of inputs) {
    const input = { totals: pool(workdays.get(id) ?? []), expectedDays, overtimeSeconds };
    personalActuals.set(id, goalActuals([input]));
    const team = people.get(id)!.teamId;
    const roster = byTeam.get(team) ?? [];
    roster.push(input);
    byTeam.set(team, roster);
  }
  const teamActuals = new Map(teamGoals.map(({ id }) => [id, goalActuals(byTeam.get(id) ?? [])]));
  const empty = goalActuals([]);

  res.set('Cache-Control', 'private, no-store').json({
    teams,
    goals: goals.flatMap((goal) => {
      const person = goal.employeeId === null ? undefined : people.get(goal.employeeId);
      const values = goal.teamId === null ? personalActuals.get(goal.employeeId!) : teamActuals.get(goal.teamId);
      const metric = goal.kpiMetric.code as keyof ReturnType<typeof goalActuals>;
      if (!Object.hasOwn(empty, metric)) return [];
      const actual = (values ?? empty)[metric];
      const target = Number(goal.target);
      return {
        id: goal.id, teamId: goal.teamId, employeeId: goal.employeeId, target, actual,
        subject: person ? `${person.firstName} ${person.lastName}` : teamNames.get(goal.teamId!),
        metric: goal.kpiMetric.name, code: metric, unit: goal.kpiMetric.unit, higherIsBetter: goal.kpiMetric.higherIsBetter,
        status: goalStatus(actual, target, goal.kpiMetric.higherIsBetter),
      };
    }),
  });
});
