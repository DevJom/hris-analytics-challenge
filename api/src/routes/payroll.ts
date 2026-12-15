import { Router } from 'express';
import { prisma } from '../db.js';
import { dayKey } from '../lib/dates.js';

import { currentUser, requireAuth } from '../lib/auth.js';
import type { ErrorRequestHandler } from 'express';
import { DuplicateAttendanceError } from '../payroll/calculator.js';
import { MissingShiftError, payPreview, paySummary } from '../payroll/preview.js';

export const payrollRouter = Router();

payrollRouter.get('/payroll/periods', requireAuth, async (_req, res) => {
  const { role } = currentUser(res);
  if (role !== 'hr' && role !== 'admin') {
    res.status(403).json({ error: 'Only HR and admins can view pay periods.' });
    return;
  }
  const periods = await prisma.payPeriod.findMany({ orderBy: { startDate: 'desc' } });
  res.set('Cache-Control', 'private, no-store').json(periods.map((period) => ({
    id: period.id, startDate: dayKey(period.startDate), endDate: dayKey(period.endDate),
    payDate: dayKey(period.payDate), status: period.status,
  })));
});

payrollRouter.get('/payroll/preview', requireAuth, async (req, res) => {
  const employeeId = Number(req.query.employeeId);
  const periodId = Number(req.query.periodId);
  if (!Number.isInteger(employeeId) || !Number.isInteger(periodId)) {
    res.status(400).json({ error: 'Use /payroll/preview?employeeId=<id>&periodId=<id>' });
    return;
  }
  const user = currentUser(res);
  if (user.role !== 'hr' && user.role !== 'admin' && user.employeeId !== employeeId) {
    res.status(403).json({ error: 'You can only see your own pay.' });
    return;
  }
  const preview = await payPreview(employeeId, periodId);
  if (!preview) {
    res.status(404).json({ error: 'Employee or pay period not found.' });
    return;
  }
  res.json(preview);
});

payrollRouter.get('/payroll/summary', requireAuth, async (req, res) => {
  const { role } = currentUser(res);
  if (role !== 'hr' && role !== 'admin') {
    res.status(403).json({ error: 'Only HR and admins can view a pay period summary.' });
    return;
  }

  const { periodId } = req.query;
  if (typeof periodId !== 'string' || !/^[1-9]\d*$/.test(periodId) || Number(periodId) > 2147483647) {
    res.status(400).json({ error: 'Use /payroll/summary?periodId=<positive integer>' });
    return;
  }

  const summary = await paySummary(Number(periodId));
  if (!summary) {
    res.status(404).json({ error: 'Pay period not found.' });
    return;
  }

  res.set('Cache-Control', 'private, no-store').json(summary);
});

const payrollConflict: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof DuplicateAttendanceError || error instanceof MissingShiftError) {
    const code = error instanceof MissingShiftError ? 'MISSING_SHIFT' : 'DUPLICATE_ATTENDANCE';
    res.status(409).json({ code, error: error.message });
    return;
  }
  next(error);
};
payrollRouter.use(payrollConflict);
