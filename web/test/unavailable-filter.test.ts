import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import DashboardPage from '../app/(app)/dashboard/page';
import { api } from '../lib/api';

vi.mock('../lib/api', () => ({ api: vi.fn() }));

it('keeps an unavailable department distinct from the all option', async () => {
  vi.mocked(api).mockResolvedValueOnce({ departments: [], goals: [], hasActivity: false, people: [], teams: [], trend: [] });
  const html = renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({ departmentId: '999' }) }));
  expect(html).toMatch(/<option[^>]*selected[^>]*>Unavailable department<[/]option>/);
});
