import { expect, it } from 'vitest';
import { moneyLines, payrollCsv, periodTotal, peso, type Pay, type Summary } from '../lib/payroll';

it('exports numeric centavos with spreadsheet-safe identity cells and period totals', () => {
  const base = Object.fromEntries(moneyLines.map(([key]) => [key, 0]));
  const pay = { ...base, grossPay: 12345.67, netPay: 11039.56 } as Pay;
  const summary: Summary = {
    period: { id: 1, startDate: '2026-06-01', endDate: '2026-06-15', payDate: '2026-06-20', status: 'closed' },
    rows: [{ employee: { id: 1, employeeNo: 'KS-1001', firstName: '=Sample,', lastName: '"Name"' }, pay }],
  };
  const csv = payrollCsv(summary);
  expect(csv.startsWith('\uFEFFEmployee no.,Name,')).toBe(true);
  expect(csv).toContain(`"KS-1001","'=Sample, ""Name"""`);
  expect(csv).toContain(',12345.67,11039.56,Closed\r\n');
  expect(peso.format(pay.grossPay)).toBe('₱12,345.67');
  expect(periodTotal([...summary.rows, ...summary.rows], 'netPay')).toBe(22079.12);
});
