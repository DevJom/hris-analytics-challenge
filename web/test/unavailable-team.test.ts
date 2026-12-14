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
