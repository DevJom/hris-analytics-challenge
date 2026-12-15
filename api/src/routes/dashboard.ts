import { Router } from 'express';
import { currentUser, requireAuth } from '../lib/auth.js';
import { daysInRange } from '../lib/dates.js';
import { dailyMetrics, dashboardValues, groupValues, pool } from '../analytics/metrics.js';
import { analyticsScope } from '../analytics/scope.js';

export const dashboardRouter = Router();

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

type Employment = { hireDate: Date; endDate: Date | null };

export function employedDuring(member: Employment, start: Date, end: Date) {
  return member.hireDate <= end && (!member.endDate || member.endDate >= start);
}

dashboardRouter.get('/dashboard', requireAuth, async (req, res) => {
  const { from, to, departmentId, teamId, personId } = req.query;
  const ids = [departmentId, teamId, personId];
  const invalidId = ids.some((id) => id !== undefined &&
    (typeof id !== 'string' || !/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) < 1));
  const department = departmentId === undefined ? undefined : Number(departmentId);
  if (!validDate(from) || !validDate(to) || from > to || Date.parse(to) - Date.parse(from) > 365 * 86400000
    || invalidId) {
    res.status(400).json({ error: 'Use a valid date range of up to 366 days and positive integer IDs.' });
    return;
  }
  const scope = await analyticsScope(currentUser(res));
  if (!scope) {
    res.status(401).json({ error: 'Sign in first.' });
    return;
  }
  const departments = [...new Map(scope.members.map(({ team }) => [team.department.id, team.department])).values()];
  const start = new Date(from);
  const end = new Date(to);
  const members = scope.members.filter((member) =>
    (department === undefined || member.team.department.id === department) && employedDuring(member, start, end),
  );
  const days = daysInRange(from, to);
  const memberIds = members.map(({ id }) => id);
  // Bound parallel work for large reports. Each query includes the previous shift
  // for overnight replies, but emits only its own inclusive calendar dates.
  const batches = memberIds.length > 25 ? Math.min(4, Math.ceil(days.length / 60)) : 1;
  const daily = (await Promise.all(Array.from({ length: batches }, (_, index) => {
    const first = Math.floor(index * days.length / batches);
    const last = Math.floor((index + 1) * days.length / batches) - 1;
    return dailyMetrics(memberIds, days[first], days[last]);
  }))).flat();
  const teams = [...new Map(members.map(({ team }) => [team.id, team])).values()]
    .filter(({ id }) => scope.user.role === 'admin' || scope.user.role === 'hr' || scope.leads.some((team) => team.id === id));
  const selectedTeam = teams.find(({ id }) => id === Number(teamId));
  const selectedPerson = members.find(({ id, teamId: memberTeam }) =>
    id === Number(personId) && (teamId === undefined || memberTeam === selectedTeam?.id));
  const selectedMembers = members.filter(({ id, teamId: memberTeam }) =>
    selectedPerson ? id === selectedPerson.id : !selectedTeam || memberTeam === selectedTeam.id,
  );
  const selectedIds = new Set(selectedMembers.map(({ id }) => id));
  const byDay = new Map<string, typeof daily>();
  for (const row of daily) {
    if (!selectedIds.has(row.employeeId)) continue;
    const rows = byDay.get(row.day) ?? [];
    rows.push(row);
    byDay.set(row.day, rows);
  }
  res.set('Cache-Control', 'private, no-store').json({
    departments,
    selectedTeam: selectedTeam ? { id: selectedTeam.id, name: selectedTeam.name } : null,
    selectedPerson: selectedPerson ? { id: selectedPerson.id, name: `${selectedPerson.firstName} ${selectedPerson.lastName}` } : null,
    trendPerMember: !selectedPerson && teams.length > 0,
    hasActivity: daily.length > 0,
    teams: teams.map(({ id, name }) => {
      const ids = new Set(members.filter((member) => member.teamId === id).map((member) => member.id));
      const rows = daily.filter(({ employeeId }) => ids.has(employeeId));
      return { id, name, ...groupValues(pool(rows), ids.size) };
    }),
    people: members.map(({ id, teamId, firstName, lastName }) => {
      const rows = daily.filter(({ employeeId }) => employeeId === id);
      return { id, teamId, name: `${firstName} ${lastName}`, ...dashboardValues(pool(rows)) };
    }),
    trend: days.map((day) => {
      const date = new Date(day);
      const eligible = selectedMembers.filter((member) => employedDuring(member, date, date)).length;
      return { day, ...groupValues(pool(byDay.get(day) ?? []), eligible) };
    }),
  });
});
