import { prisma } from '../db.js';
import type { SessionUser } from '../lib/auth.js';

export async function analyticsScope(session: SessionUser) {
  const user = await prisma.user.findUnique({
    where: { id: session.userId, isActive: true },
    select: { role: true, employeeId: true },
  });
  if (!user || user.employeeId !== session.employeeId) return null;
  const leads = user.role === 'team_lead'
    ? await prisma.team.findMany({ where: { leadEmployeeId: user.employeeId }, select: { id: true } })
    : [];
  const members = await prisma.employee.findMany({
    where: user.role === 'admin' || user.role === 'hr' ? {}
      : { OR: [{ id: user.employeeId }, { teamId: { in: leads.map(({ id }) => id) } }] },
    select: {
      id: true, firstName: true, lastName: true, teamId: true, hireDate: true, endDate: true,
      team: { select: { id: true, name: true, department: { select: { id: true, name: true } } } },
    },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
  });
  return { user, members, leads };
}
