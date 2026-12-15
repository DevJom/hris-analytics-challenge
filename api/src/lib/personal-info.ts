import { prisma } from '../db.js';
import type { SessionUser } from './auth.js';

export const publicProfile = {
  id: true, employeeNo: true, firstName: true, lastName: true, workEmail: true,
  teamId: true, positionId: true, managerId: true, employmentType: true,
  hireDate: true, endDate: true, status: true,
  team: { select: { id: true, departmentId: true, name: true, defaultShiftId: true, leadEmployeeId: true } },
  position: { select: { id: true, title: true, level: true } },
} as const;

const personalFields = {
  birth_date: 'birthDate', sex: 'sex', civil_status: 'civilStatus', mobile_number: 'mobileNumber',
  personal_email: 'personalEmail', home_address: 'homeAddress', sss_number: 'sssNumber',
  philhealth_number: 'philhealthNumber', pagibig_number: 'pagibigNumber', tin: 'tin',
  bank_name: 'bankName', bank_account_number: 'bankAccountNumber',
};

const partiallyVisible = new Set(['mobile_number', 'sss_number', 'philhealth_number', 'pagibig_number', 'tin', 'bank_account_number']);

function mask(value: string) {
  const last = value.search(/\d(?!.*\d)/);
  return [...value].map((character, index) => character === '-' || index === last ? character : '*').join('');
}

export function personalInfoKey() {
  const key = process.env.PII_ENCRYPTION_KEY;
  if (!key || !/^[0-9a-fA-F]{64}$/.test(key)) throw new Error('Personal information key is missing or invalid.');
  return key;
}

export async function employeeDetail(session: SessionUser, subjectId: number) {
  return prisma.$transaction(async (tx) => {
    const employee = await tx.employee.findUnique({
      where: { id: subjectId },
      select: {
        ...publicProfile,
        manager: { select: { id: true, employeeNo: true, firstName: true, lastName: true } },
      },
    });
    if (!employee) return null;
    const viewer = await tx.user.findUnique({
      where: { id: session.userId, isActive: true },
      select: { role: true, employeeId: true },
    });
    if (!viewer || viewer.employeeId !== session.employeeId) return null;

    const full = viewer.role === 'hr' || (viewer.role === 'employee' && viewer.employeeId === subjectId);
    const partial = viewer.role === 'admin' || (viewer.role === 'team_lead' && employee.team.leadEmployeeId === viewer.employeeId);
    if (!full && !partial) return employee;

    const key = personalInfoKey();
    const [personal] = await tx.$queryRaw<{ data: Record<string, string> }[]>`
      SELECT pgp_sym_decrypt(ciphertext, ${key})::jsonb AS data
      FROM employee_personal_info WHERE employee_id = ${subjectId}
    `;
    const contacts = await tx.$queryRaw<{ id: number; data: { name: string; relationship: string; mobile_number: string } }[]>`
      SELECT id, pgp_sym_decrypt(ciphertext, ${key})::jsonb AS data
      FROM emergency_contacts WHERE employee_id = ${subjectId} ORDER BY id
    `;
    if (!personal && contacts.length === 0) return employee;

    const personalInfo = personal ? {
      employeeId: subjectId,
      ...Object.fromEntries(Object.entries(personalFields).map(([column, property]) => {
        const value = personal.data[column];
        return [property, full ? value : partiallyVisible.has(column) ? mask(value) : '***'];
      })),
    } : null;
    const emergencyContacts = contacts.map(({ id, data }) => ({
      id, employeeId: subjectId,
      name: full ? data.name : '***',
      relationship: full ? data.relationship : '***',
      mobileNumber: full ? data.mobile_number : mask(data.mobile_number),
    }));
    await tx.personalInfoView.create({ data: { viewerUserId: session.userId, subjectEmployeeId: subjectId } });
    return { ...employee, personalInfo, emergencyContacts };
  }, { isolationLevel: 'RepeatableRead' });
}
