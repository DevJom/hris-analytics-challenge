import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { signToken } from '../src/lib/auth.js';

const db = vi.hoisted(() => {
  vi.stubEnv('JWT_SECRET', 'dashboard-tests-only');
  return {
    user: { findUnique: vi.fn() },
    team: { findMany: vi.fn() },
    employee: { findMany: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
});
vi.mock('../src/db.js', () => ({ prisma: db }));

const members = [1, 2].map((id) => ({
  id, firstName: 'Test', lastName: String(id), hireDate: new Date('2026-01-01'), endDate: null,
  teamId: id, team: { id, name: String(id), department: { id, name: String(id) } },
}));

it.each(['employee', 'team_lead', 'hr', 'admin'])('uses current %s scope even with a stale admin token', async (role) => {
  const unrestricted = role === 'hr' || role === 'admin';
  const lead = role === 'team_lead';
  db.user.findUnique.mockResolvedValue({ employeeId: 1, isActive: true, role });
  db.team.findMany.mockResolvedValue([{ id: 1 }]);
  db.employee.findMany.mockResolvedValue(unrestricted ? members : members.slice(0, 1));
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP.');
    const token = signToken({ userId: 1, employeeId: 1, role: 'admin' });
    const request = (query: string) => fetch(
      `http://127.0.0.1:${address.port}/dashboard?from=2026-11-01&to=2026-11-02&${query}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    const result = await (await request('teamId=01&personId=2')).json();
    expect(db.employee.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: unrestricted ? {} : { OR: [{ id: 1 }, { teamId: { in: lead ? [1] : [] } }] },
    }));
    expect(result.selectedTeam?.id).toBe(role === 'employee' ? undefined : 1);
    expect(result.selectedPerson).toBeNull();
    expect(result.teams).toHaveLength(unrestricted ? 2 : lead ? 1 : 0);
    expect((await (await request('departmentId=01&personId=01')).json()).selectedPerson.id).toBe(1);
    expect((await request('departmentId=1e0')).status).toBe(400);
  } finally {
    server.close();
  }
});
