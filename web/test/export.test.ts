import { summaryDigest, type Pay, type Summary } from '@/lib/payroll';
import { expect, it, vi } from 'vitest';
import { GET } from '../app/(app)/payroll/export/route';
import { ApiError, api } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  api: vi.fn(),
  ApiError: class extends Error {
    constructor(public status: number, message: string) { super(message); }
  },
}));

const summary: Summary = {
  period: { id: 9, startDate: '2026-10-01', endDate: '2026-10-15', payDate: '2026-10-20', status: 'open' },
  rows: [{
    employee: { id: 5, employeeNo: 'KS-5', firstName: 'Test', lastName: 'User' },
    pay: {
      basicPay: 100, overtimePay: 2, nightPremium: 3, holidayPay: 4, lateUndertimeDeduction: 5,
      absenceDeduction: 6, sss: 7, philhealth: 8, pagibig: 9, withholdingTax: 10.11,
      grossPay: 109, netPay: 63.89,
    } as Pay,
  }],
};
const download = (digest = summaryDigest(summary)) =>
  GET(new Request(`http://localhost/payroll/export?periodId=9&digest=${digest}`));

it.each([401, 403])('denies export on API rejection %i', async (status) => {
  vi.mocked(api).mockRejectedValueOnce(new ApiError(status, 'denied'));
  const res = await download();
  expect(res.status).toBe(status);
  expect(res.headers.has('Content-Disposition')).toBe(false);
});

it.each(['Ask HR to reconcile attendance.', 'Assign a shift to employee 5 on 2026-10-05.'])(
  'preserves conflict guidance %s', async (message) => {
    vi.mocked(api).mockRejectedValueOnce(new ApiError(409, message));
    const res = await download();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(message);
    expect(res.headers.has('Content-Disposition')).toBe(false);
  },
);

it('requires a fresh review after a one-cent change', async () => {
  const changed = structuredClone(summary);
  changed.rows[0].pay.netPay += 0.01;
  vi.mocked(api).mockResolvedValueOnce(changed);
  const res = await download();
  expect(res.status).toBe(409);
  expect((await res.json()).error).toMatch(/Refresh Payroll/);
  expect(res.headers.has('Content-Disposition')).toBe(false);
});

it('downloads the reviewed register with every amount and status', async () => {
  vi.mocked(api).mockResolvedValueOnce(summary);
  const res = await download();
  expect(api).toHaveBeenLastCalledWith('/payroll/summary?periodId=9');
  expect(res.status).toBe(200);
  expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="payroll-2026-10-01-2026-10-15-provisional.csv"');
  expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await res.text()).toBe(
    'Employee no.,Name,Basic pay,Overtime pay,Night premium,Holiday pay,Late and undertime,Absences,SSS,PhilHealth,Pag-IBIG,Withholding tax,Gross pay,Net pay,Status\r\n' +
    '"KS-5","Test User",100.00,2.00,3.00,4.00,5.00,6.00,7.00,8.00,9.00,10.11,109.00,63.89,Provisional\r\n',
  );
});
