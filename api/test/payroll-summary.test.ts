import bcrypt from 'bcryptjs';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as payroll from '../src/payroll/preview.js';
import { DuplicateAttendanceError } from '../src/payroll/calculator.js';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { signToken, type Role } from '../src/lib/auth.js';

vi.hoisted(() => vi.stubEnv('JWT_SECRET', 'test-only-payroll-secret'));

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let url: string;
const auth = (role: Role) => {
  const id = { admin: 1, team_lead: 2, employee: 4, hr: 9 }[role];
  if (!process.env.TEST_SEEDED_PAYROLL) {
    vi.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce({
      id, employeeId: id, role, isActive: true, email: '', passwordHash: '', createdAt: new Date(), lastLoginAt: null,
    });
  }
  return { Authorization: `Bearer ${signToken({ role, userId: id, employeeId: id })}` };
};
const request = (id: string | number, role?: Role) => fetch(
  `${url}/payroll/summary?periodId=${id}`, { headers: role ? auth(role) : {} },
);

beforeAll(async () => {
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address.');
  url = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await prisma.$disconnect();
});

it('rejects anonymous users, employees, team leads, and malformed period IDs', async () => {
  expect((await request(1)).status).toBe(401);
  expect((await request(1, 'employee')).status).toBe(403);
  expect((await request(1, 'team_lead')).status).toBe(403);
  expect((await request('0', 'admin')).status).toBe(400);
  expect((await request('1&periodId=2', 'hr')).status).toBe(400);
});

describe.skipIf(!process.env.TEST_SEEDED_PAYROLL)('seeded payroll HTTP', () => {
  it('checks current access after login and reports a missing open shift', async () => {
    const email = 'payroll-test@kalinaw.test';
    const password = 'fixture-only';
    const employee = await prisma.employee.create({
      data: {
        id: -901, employeeNo: 'TEST-901', firstName: 'Payroll', lastName: 'Test', workEmail: email,
        teamId: 1, positionId: 1, employmentType: 'regular', hireDate: new Date('2026-11-30'),
        status: 'active', monthlySalary: 24000,
        user: { create: { id: -901, email, role: 'hr', isActive: true, passwordHash: await bcrypt.hash(password, 4) } },
      },
    });
    const where = { employeeId: employee.id };
    try {
      const login = await fetch(url + '/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
      });
      expect(login.status).toBe(200);
      const headers = { Authorization: `Bearer ${(await login.json()).token}` };
      const stale = signToken({ userId: -901, employeeId: 1, role: 'hr' });
      expect((await fetch(url + '/auth/me', { headers: { Authorization: `Bearer ${stale}` } })).status).toBe(401);
      const get = (path: string) => fetch(url + path, { headers });
      for (const path of ['/payroll/summary?periodId=12', '/payroll/preview?periodId=12&employeeId=-901']) {
        const response = await get(path);
        expect(response.status).toBe(409);
        expect(await response.json()).toEqual({
          code: 'MISSING_SHIFT', error: 'Assign a shift to employee -901 on 2026-11-30.',
        });
      }
      const paths = ['/payroll/periods', '/payroll/summary?periodId=9', '/payroll/preview?periodId=9&employeeId=1'];
      for (const path of paths) expect((await get(path)).status).toBe(200);
      await prisma.user.update({ where, data: { role: 'employee' } });
      for (const path of paths) expect((await get(path)).status).toBe(403);
      await prisma.user.update({ where, data: { isActive: false, role: 'hr' } });
      for (const path of [...paths, '/auth/me']) expect((await get(path)).status).toBe(401);
    } finally {
      await prisma.user.delete({ where });
      await prisma.employee.delete({ where: { id: employee.id } });
    }
  });

  it('reconciles all closed payslips and measures full-period requests', async () => {
    const fields = ['basicPay', 'overtimePay', 'nightPremium', 'holidayPay', 'lateUndertimeDeduction',
      'absenceDeduction', 'grossPay', 'sss', 'philhealth', 'pagibig', 'withholdingTax', 'netPay'] as const;
    const periods = await prisma.payPeriod.findMany({ orderBy: { id: 'asc' } });
    let verified = 0;
    for (const period of periods.filter(({ status }) => status === 'closed')) {
      const stored = await prisma.payslip.findMany({ where: { payPeriodId: period.id } });
      const start = performance.now();
      const response = await request(period.id, 'hr');
      expect(response.status).toBe(200);
      const result = await response.json();
      const elapsed = performance.now() - start;
      expect(elapsed).toBeLessThan(2000);
      expect(result.rows).toHaveLength(stored.length);
      const byEmployee = new Map<number, Record<string, number>>(result.rows.map((row: { employee: { id: number }; pay: Record<string, number> }) =>
        [row.employee.id, row.pay] as const));
      for (const slip of stored) {
        const actual = byEmployee.get(slip.employeeId);
        expect(actual).toBeDefined();
        for (const field of fields) {
          expect(actual![field].toFixed(2), `period ${period.id} employee ${slip.employeeId}: ${field}`)
            .toBe(slip[field].toFixed(2));
        }
        verified++;
      }
      console.info(`Closed period ${period.id}: ${stored.length} rows, ${elapsed.toFixed(1)} ms`);
    }
    expect(verified).toBe(775);
    for (const period of periods.filter(({ status }) => status === 'open')) {
      const start = performance.now();
      const response = await request(period.id, 'admin');
      expect(response.status).toBe(200);
      const result = await response.json();
      const elapsed = performance.now() - start;
      expect(elapsed).toBeLessThan(2000);
      // employees.csv: 15 and 93 left before October, 91 left October 30.
      const excluded = period.id <= 10 ? [15, 93] : [15, 91, 93];
      const roster = Array.from({ length: 100 }, (_, i) => i + 1).filter(id => !excluded.includes(id));
      expect(result.rows.map((row: { employee: { id: number } }) => row.employee.id)).toEqual(roster);
      if (period.id === 9) {
        // Employee 1: 13 minutes late on Oct 7. 90000 - 224.14 - 875 - 1250 - 100 - 18036.06.
        expect(result.rows[0].pay.netPay).toBe(69514.80);
      }
      for (const id of excluded) {
        expect((await fetch(url + `/payroll/preview?periodId=${period.id}&employeeId=${id}`,
          { headers: auth('hr') })).status).toBe(404);
      }
      expect(await prisma.payslip.count({ where: { payPeriodId: period.id } })).toBe(0);
      console.info(`Open period ${period.id}: ${roster.length} rows, ${elapsed.toFixed(1)} ms`);
    }
    expect((await request(2147483647, 'admin')).status).toBe(404);
  }, 20000);
});

it('reports conflicting attendance as 409 on both payroll endpoints', async () => {
  const error = new DuplicateAttendanceError('Reconcile attendance.');
  const summary = vi.spyOn(payroll, 'paySummary').mockRejectedValueOnce(error);
  const preview = vi.spyOn(payroll, 'payPreview').mockRejectedValueOnce(error);
  try {
    expect((await request(1, 'hr')).status).toBe(409);
    const result = await fetch(url + '/payroll/preview?periodId=1&employeeId=4', { headers: auth('employee') });
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({ code: 'DUPLICATE_ATTENDANCE', error: error.message });
  } finally {
    summary.mockRestore();
    preview.mockRestore();
  }
});
