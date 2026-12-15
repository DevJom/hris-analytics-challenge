import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import GoalsPage from '../app/(app)/goals/page';
import { api } from '../lib/api';

vi.mock('../lib/api', () => ({ api: vi.fn() }));

it('keeps an unavailable team distinct from the all option', async () => {
  vi.mocked(api).mockResolvedValueOnce({ goals: [], hasActivity: false, people: [], teams: [], trend: [] });
  const html = renderToStaticMarkup(await GoalsPage({ searchParams: Promise.resolve({ teamId: '999' }) }));
  expect(html).toMatch(/<option[^>]*selected[^>]*>Unavailable team<[/]option>/);
});

it('selects the canonical team for a zero-padded ID', async () => {
  vi.mocked(api).mockResolvedValueOnce({ goals: [], teams: [{ id: 1, name: 'Support' }] });
  const html = renderToStaticMarkup(await GoalsPage({ searchParams: Promise.resolve({ teamId: '001' }) }));
  expect(api).toHaveBeenLastCalledWith('/goals?month=2026-11&teamId=1');
  expect(html).toMatch(/<option[^>]*selected[^>]*>Support<[/]option>/);
});
