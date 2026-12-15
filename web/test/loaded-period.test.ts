import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import PayrollPage from '../app/(app)/payroll/page';
import { api } from '../lib/api';

vi.mock('../lib/api', () => ({ api: vi.fn(), ApiError: Error }));

it('labels the register and export with the loaded dates independently of the picker', async () => {
  const period = { id: 9, status: 'open', startDate: '2026-10-01', endDate: '2026-10-15' };
  const rows = [{ employee: { id: 1, firstName: 'Test', lastName: 'User' }, pay: { grossPay: 1, netPay: 1 } }];
  vi.mocked(api).mockResolvedValueOnce([period]).mockResolvedValueOnce({ period, rows });
  const html = renderToStaticMarkup(await PayrollPage({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('Loaded pay period 2026-10-01 to 2026-10-15');
  expect(html).toContain('Download CSV for 2026-10-01 to 2026-10-15');
  expect(html).toContain('Provisional');
  expect(html).toMatch(/periodId=9&amp;digest=[a-f0-9]{64}/);
});

it('offers a fresh request when the list fails', async () => {
  vi.mocked(api).mockRejectedValueOnce(new Error('offline'));
  const html = renderToStaticMarkup(await PayrollPage({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('href="/payroll">Retry loading pay periods');
  expect(html).not.toContain('View period');
});
