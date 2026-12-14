import { expect, it, vi } from 'vitest';
import { GET } from '../app/(app)/payroll/export/route';
import { ApiError, api } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  api: vi.fn(),
  ApiError: class extends Error {
    constructor(public status: number, message: string) { super(message); }
  },
}));

it('gives HR a reconciliation step when attendance changes before download', async () => {
  vi.mocked(api).mockRejectedValueOnce(new ApiError(409, 'conflict'));
  const res = await GET(new Request('http://localhost/payroll/export?periodId=9'));
  expect(res.status).toBe(409);
  expect((await res.json()).error).toMatch(/reconcile attendance/);
  expect(res.headers.has('Content-Disposition')).toBe(false);
});
