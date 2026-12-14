import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../lib/auth.js';
import { isDay } from '../lib/dates.js';

import { activityDays, dayMs } from '../lib/activity.js';

export const employeesRouter = Router();

employeesRouter.use('/employees', requireAuth);

employeesRouter.get('/employees', async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  let where = {};
  if (search) {
    const matches = await prisma.$queryRawUnsafe<{ id: number }[]>(
      `SELECT id FROM employees
       WHERE first_name || ' ' || last_name ILIKE '%${search}%'
          OR employee_no ILIKE '%${search}%'
          OR work_email ILIKE '%${search}%'`,
    );
    where = { id: { in: matches.map((m) => m.id) } };
  }
  const employees = await prisma.employee.findMany({
    where,
    include: { team: true, position: true, personalInfo: true },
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
    include: {
      team: true,
      position: true,
      manager: { select: { id: true, employeeNo: true, firstName: true, lastName: true } },
      personalInfo: true,
      emergencyContacts: true,
    },
  });
  if (!employee) {
    res.status(404).json({ error: 'Employee not found.' });
    return;
  }
  res.json(employee);
});

/** Daily totals for one employee: messages sent and idle minutes. */
employeesRouter.get('/employees/:id/activity', async (req, res) => {
  const id = Number(req.params.id);
  const { from, to } = req.query;
  if (!Number.isInteger(id) || !isDay(from) || !isDay(to) || from > to || Date.parse(to) - Date.parse(from) >= 366 * dayMs) {
    res.status(400).json({ error: 'Use real YYYY-MM-DD dates in order, up to 366 days inclusive.' });
    return;
  }
  const start = new Date(`${from}T00:00:00+08:00`);
  const end = new Date(Date.parse(`${to}T00:00:00+08:00`) + dayMs);
  const [messages, idle] = await Promise.all([
    prisma.message.findMany({ where: { senderId: id, sentAt: { gte: start, lt: end } }, select: { sentAt: true } }),
    prisma.idlePeriod.findMany({ where: { employeeId: id, startedAt: { lt: end }, endedAt: { gt: start } }, select: { startedAt: true, endedAt: true } }),
  ]);

  const days = activityDays(start, end, messages, idle);
  res.json({ employeeId: id, from, to, days });
});
