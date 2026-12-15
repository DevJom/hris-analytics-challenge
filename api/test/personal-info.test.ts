import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { signToken, type Role } from '../src/lib/auth.js';
import { publicProfile } from '../src/lib/personal-info.js';

const fields = [
  'id', 'employeeNo', 'firstName', 'lastName', 'workEmail', 'teamId', 'positionId',
  'managerId', 'employmentType', 'hireDate', 'endDate', 'status', 'team', 'position',
].sort();

it('limits directory and detail profiles to public fields', () => {
  expect(Object.keys(publicProfile).sort()).toEqual(fields);
  expect(Object.keys(publicProfile.team.select).sort()).toEqual(['defaultShiftId', 'departmentId', 'id', 'leadEmployeeId', 'name']);
  expect(Object.keys(publicProfile.position.select).sort()).toEqual(['id', 'level', 'title']);
});

it.skipIf(!process.env.TEST_SEEDED_PII)('encrypts both tables and audits only permitted HTTP views', async () => {
  process.env.JWT_SECRET ??= 'test-only-signing-material';
  const app = createApp().listen(0, '127.0.0.1');
  await once(app, 'listening');
  const address = app.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP.');
  const request = (path: string, user: { id: number; employeeId: number; role: string }) =>
    fetch(`http://127.0.0.1:${address.port}${path}`, {
      headers: { Authorization: `Bearer ${signToken({ userId: user.id, employeeId: user.employeeId, role: user.role as Role })}` },
    });

  try {
    const accounts = await prisma.user.findMany({
      where: { isActive: true }, select: { id: true, employeeId: true, role: true, employee: { select: { teamId: true } } },
      orderBy: { id: 'asc' },
    });
    const hr = accounts.find((row) => row.role === 'hr')!;
    const admin = accounts.find((row) => row.role === 'admin')!;
    const lead = accounts.find((row) => row.role === 'team_lead')!;
    const led = await prisma.team.findMany({ where: { leadEmployeeId: lead.employeeId } });
    const sameTeam = accounts.find((row) => row.role === 'employee' && led.some((team) => team.id === row.employee.teamId))!;
    const otherTeam = accounts.find((row) => row.role === 'employee' && !led.some((team) => team.id === row.employee.teamId))!;
    const start = await prisma.personalInfoView.count();
    const cases = [
      { actor: hr, subject: otherTeam, mode: 'full' },
      { actor: admin, subject: otherTeam, mode: 'masked' },
      { actor: lead, subject: sameTeam, mode: 'masked' },
      { actor: lead, subject: otherTeam, mode: 'none' },
      { actor: otherTeam, subject: otherTeam, mode: 'full' },
      { actor: otherTeam, subject: sameTeam, mode: 'none' },
    ];

    for (const { actor, subject, mode } of cases) {
      const where = { viewerUserId: actor.id, subjectEmployeeId: subject.employeeId };
      const previous = await prisma.personalInfoView.count({ where });
      const before = Date.now();
      const response = await request(`/employees/${subject.employeeId}`, actor);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect('monthlySalary' in body).toBe(false);
      expect('personalInfo' in body).toBe(mode !== 'none');
      expect('emergencyContacts' in body).toBe(mode !== 'none');
      expect(response.headers.get('cache-control')).toContain('no-store');
      if (mode === 'none') expect(Object.keys(body).sort()).toEqual([...fields, 'manager'].sort());
      if (mode !== 'none') {
        const pattern = mode === 'full' ? /^\d{2}-\d{7}-\d$/ : /^\*{2}-\*{7}-\d$/;
        expect(pattern.test(body.personalInfo.sssNumber)).toBe(true);
        expect(body.personalInfo.homeAddress === '***').toBe(mode === 'masked');
        expect(body.emergencyContacts.every((contact: { name: string }) => (contact.name === '***') === (mode === 'masked'))).toBe(true);
        const last = await prisma.personalInfoView.findFirst({ where, orderBy: { id: 'desc' } });
        expect(last!.viewedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
      }
      expect(await prisma.personalInfoView.count({ where })).toBe(previous + Number(mode !== 'none'));
    }

    const directory = await request('/employees?search=Kalinaw', hr);
    expect(directory.status).toBe(200);
    const result = await directory.json();
    expect(result.data.length).toBeGreaterThan(0);
    for (const row of result.data) expect(Object.keys(row).sort()).toEqual(fields);

    const original = process.env.PII_ENCRYPTION_KEY!;
    vi.stubEnv('PII_ENCRYPTION_KEY', (original.startsWith('0') ? '1' : '0') + original.slice(1));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const failed = await request(`/employees/${otherTeam.employeeId}`, hr);
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({ error: 'Something went wrong.' });
    } finally {
      log.mockRestore();
      vi.unstubAllEnvs();
    }
    expect(await prisma.personalInfoView.count()).toBe(start + 4);

    const [storage] = await prisma.$queryRaw<{ personal: boolean; contacts: boolean }[]>`
      SELECT
        (SELECT count(*) = 100 AND bool_and(octet_length(ciphertext) > 100)
          FROM employee_personal_info) AS personal,
        (SELECT count(*) = 144 AND bool_and(octet_length(ciphertext) > 50)
          FROM emergency_contacts) AS contacts
    `;
    expect(storage).toEqual({ personal: true, contacts: true });
  } finally {
    await new Promise<void>((resolve, reject) => app.close((error) => error ? reject(error) : resolve()));
    await prisma.$disconnect();
  }
}, 15000);
