import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as payroll from '../src/payroll/preview.js';
import { DuplicateAttendanceError } from '../src/payroll/calculator.js';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { signToken, type Role } from '../src/lib/auth.js';

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let url: string;
const auth = (role: Role) => ({ Authorization: `Bearer ${signToken({ role, userId: 1, employeeId: 1 })}` });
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
      const eligible = await prisma.employee.count({ where: {
        hireDate: { lte: period.endDate }, OR: [{ endDate: null }, { endDate: { gte: period.startDate } }],
      } });
      expect(result.rows).toHaveLength(eligible);
      expect(await prisma.payslip.count({ where: { payPeriodId: period.id } })).toBe(0);
      console.info(`Open period ${period.id}: ${eligible} rows, ${elapsed.toFixed(1)} ms`);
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
    const result = await fetch(url + '/payroll/preview?periodId=1&employeeId=1', { headers: auth('employee') });
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({ error: error.message });
  } finally {
    summary.mockRestore();
    preview.mockRestore();
  }
});
