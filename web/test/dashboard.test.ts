import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import DashboardPage from '../app/(app)/dashboard/page';
import { api } from '../lib/api';

vi.mock('../lib/api', () => ({ api: vi.fn() }));

const values = {
  messages: 6, averageReplySeconds: null, activeSeconds: 3600, idleSeconds: 0,
  restrictedMessages: 2, restrictedSeconds: 120,
};
const report = {
  departments: [{ id: 2, name: 'Support' }], hasActivity: true,
  teams: [{ id: 1, name: 'Care', ...values, restrictedMessages: 1.5 }],
  people: [{ id: 3, teamId: 1, name: 'Ana', ...values }, { id: 4, teamId: 2, name: 'Ben', ...values }],
  trend: [{ day: '2026-11-01', ...values }],
  selectedTeam: { id: 1, name: 'Care' }, selectedPerson: null, trendPerMember: true,
};

it('preserves filters and labels team and daily averages separately from person totals', async () => {
  vi.mocked(api).mockResolvedValueOnce(report);
  const searchParams = Promise.resolve({ from: '2026-11-01', to: '2026-11-02', departmentId: '2', team: '1' });
  const html = renderToStaticMarkup(await DashboardPage({ searchParams }));
  expect(api).toHaveBeenCalledWith('/dashboard?from=2026-11-01&to=2026-11-02&departmentId=2&teamId=1');
  expect(html).toContain('departmentId=2&amp;team=1&amp;person=3#daily-trend');
  expect(html).toContain('Daily trend · Care');
  expect(html).not.toContain('Ben');
  expect(html.match(/Restricted messages \/ member/g)).toHaveLength(2);
  expect(html).toContain('>1.5<');
});

it('uses the API selection and shows individual trend totals', async () => {
  vi.mocked(api).mockResolvedValueOnce({ ...report, selectedPerson: report.people[0], trendPerMember: false });
  const html = renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({ team: '1', person: '3' }) }));
  expect(html).toContain('Daily trend · Ana');
  expect(html.match(/Restricted app min \/ member/g)).toHaveLength(1);
});

it('submits the selected team and person with edited dates and normalizes the department', async () => {
  vi.mocked(api).mockResolvedValueOnce({ ...report, selectedPerson: report.people[0], trendPerMember: false });
  const searchParams = Promise.resolve({ from: '2026-11-03', departmentId: '02', team: '1', person: '3' });
  const html = renderToStaticMarkup(await DashboardPage({ searchParams }));
  expect(html).toMatch(/name="team"[^>]*value="1"/);
  expect(html).toMatch(/name="person"[^>]*value="3"/);
  expect(html).not.toContain('Unavailable department');
  expect(api).toHaveBeenCalledWith('/dashboard?from=2026-11-03&to=2026-11-30&departmentId=2&teamId=1&personId=3');
});

it('reports and drops a person excluded by the new filters', async () => {
  vi.mocked(api).mockResolvedValueOnce(report);
  const html = renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({ team: '1', person: '99' }) }));
  expect(html).toContain('previous selection is unavailable');
  expect(html).not.toContain('name="person"');
});
