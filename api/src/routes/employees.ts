import { Router } from 'express';
import { prisma } from '../db.js';
import { currentUser, requireAuth } from '../lib/auth.js';
import { dayKey, daysInRange, isDay } from '../lib/dates.js';

import { viewPersonalInfo } from '../lib/personal-info.js';

export const employeesRouter = Router();

employeesRouter.use('/employees', requireAuth);

employeesRouter.get('/employees', async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  let where = {};
  if (search) {
    const pattern = `%${search}%`;
    const matches = await prisma.$queryRaw<{ id: number }[]>`SELECT id FROM employees
       WHERE first_name || ' ' || last_name ILIKE ${pattern}
          OR employee_no ILIKE ${pattern}
          OR work_email ILIKE ${pattern}`;
    where = { id: { in: matches.map((m) => m.id) } };
  }
  const employees = await prisma.employee.findMany({
    where,
    include: { team: true, position: true },
    omit: { monthlySalary: true },
    orderBy: { employeeNo: 'asc' },
  });
  res.json({ data: employees, total: employees.length });
});

employeesRouter.get('/employees/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Employee id must be a number.' });
    return;
  }
  const employee = await prisma.employee.findUnique({
    where: { id },
    omit: { monthlySalary: true },
    include: {
      team: true,
      position: true,
      manager: { select: { id: true, employeeNo: true, firstName: true, lastName: true } },
    },
  });
  if (!employee) {
    res.status(404).json({ error: 'Employee not found.' });
    return;
  }
  const sensitive = await viewPersonalInfo(currentUser(res), id, employee.teamId);
  res.set('Cache-Control', 'private, no-store').json({ ...employee, ...sensitive });
});

/** Daily totals for one employee: messages sent and idle minutes. */
employeesRouter.get('/employees/:id/activity', async (req, res) => {
  const id = Number(req.params.id);
  const { from, to } = req.query;
  if (!Number.isInteger(id) || !isDay(from) || !isDay(to)) {
    res.status(400).json({ error: 'Use /employees/:id/activity?from=YYYY-MM-DD&to=YYYY-MM-DD' });
    return;
  }
  const start = new Date(`${from}T00:00:00+08:00`);
  const end = new Date(`${to}T23:59:59+08:00`);
  const [messages, idle] = await Promise.all([
    prisma.message.findMany({ where: { senderId: id, sentAt: { gte: start, lte: end } }, select: { sentAt: true } }),
    prisma.idlePeriod.findMany({ where: { employeeId: id, startedAt: { gte: start, lte: end } }, select: { startedAt: true, endedAt: true } }),
  ]);

  const totals = new Map(daysInRange(from, to).map((day) => [day, { day, messages: 0, idleMinutes: 0 }]));
  const bucket = (day: string) => totals.get(day) ?? totals.set(day, { day, messages: 0, idleMinutes: 0 }).get(day)!;
  for (const m of messages) bucket(dayKey(m.sentAt)).messages++;
  for (const p of idle) bucket(dayKey(p.startedAt)).idleMinutes += (p.endedAt.getTime() - p.startedAt.getTime()) / 60000;

  const days = [...totals.values()]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((d) => ({ ...d, idleMinutes: Math.round(d.idleMinutes) }));
  res.json({ employeeId: id, from, to, days });
});
