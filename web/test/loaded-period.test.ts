import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import PayrollPage from '../app/(app)/payroll/page';
import { api } from '../lib/api';

vi.mock('../lib/api', () => ({ api: vi.fn() }));

it('labels the register and export with the loaded dates independently of the picker', async () => {
  const period = { id: 9, startDate: '2026-10-01', endDate: '2026-10-15' };
  const rows = [{ employee: { id: 1, firstName: 'Test', lastName: 'User' }, pay: { grossPay: 1, netPay: 1 } }];
  vi.mocked(api).mockResolvedValueOnce([period]).mockResolvedValueOnce({ period, rows });
  const html = renderToStaticMarkup(await PayrollPage({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('Loaded pay period 2026-10-01 to 2026-10-15');
  expect(html).toContain('Download CSV for 2026-10-01 to 2026-10-15');
  expect(html).toContain('/payroll/export?periodId=9');
});
