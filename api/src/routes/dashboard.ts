import { Router } from 'express';
import { currentUser, requireAuth } from '../lib/auth.js';
import { daysInRange } from '../lib/dates.js';
import { dailyMetrics, dashboardValues, pool } from '../analytics/metrics.js';
import { analyticsScope } from '../analytics/scope.js';

export const dashboardRouter = Router();

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

dashboardRouter.get('/dashboard', requireAuth, async (req, res) => {
  const { from, to, departmentId, teamId, personId } = req.query;
  const department = departmentId === undefined ? undefined : Number(departmentId);
  if (!validDate(from) || !validDate(to) || from > to || Date.parse(to) - Date.parse(from) > 365 * 86400000
    || (department !== undefined && (typeof departmentId !== 'string' || !Number.isSafeInteger(department) || department < 1))) {
    res.status(400).json({ error: 'Use a valid date range of up to 366 days and an optional department ID.' });
    return;
  }
  const scope = await analyticsScope(currentUser(res));
  if (!scope) {
    res.status(401).json({ error: 'Sign in first.' });
    return;
  }
  const departments = [...new Map(scope.members.map(({ team }) => [team.department.id, team.department])).values()];
  const members = scope.members.filter(({ team }) => department === undefined || team.department.id === department);
  const daily = await dailyMetrics(members.map(({ id }) => id), from, to);
  const teams = [...new Map(members.map(({ team }) => [team.id, team])).values()]
    .filter(({ id }) => scope.user.role === 'admin' || scope.user.role === 'hr' || scope.leads.some((team) => team.id === id));
  const selectedTeam = teams.find(({ id }) => String(id) === teamId);
  const selectedPerson = members.find(({ id, teamId: memberTeam }) =>
    String(id) === personId && (!selectedTeam || memberTeam === selectedTeam.id));
  const selectedIds = new Set(members.filter(({ id, teamId: memberTeam }) =>
    selectedPerson ? id === selectedPerson.id : !selectedTeam || memberTeam === selectedTeam.id,
  ).map(({ id }) => id));
  const byDay = new Map<string, typeof daily>();
  for (const row of daily) {
    if (!selectedIds.has(row.employeeId)) continue;
    const rows = byDay.get(row.day) ?? [];
    rows.push(row);
    byDay.set(row.day, rows);
  }
  res.set('Cache-Control', 'private, no-store').json({
    departments,
    hasActivity: daily.length > 0,
    teams: teams.map(({ id, name }) => {
      const ids = new Set(members.filter((member) => member.teamId === id).map((member) => member.id));
      const rows = daily.filter(({ employeeId }) => ids.has(employeeId));
      return { id, name, ...dashboardValues(pool(rows)) };
    }),
    people: members.map(({ id, teamId, firstName, lastName }) => {
      const rows = daily.filter(({ employeeId }) => employeeId === id);
      return { id, teamId, name: `${firstName} ${lastName}`, ...dashboardValues(pool(rows)) };
    }),
    trend: daysInRange(from, to).map((day) => ({ day, ...dashboardValues(pool(byDay.get(day) ?? [])) })),
  });
});
