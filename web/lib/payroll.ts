import { createHash } from 'node:crypto';

export const earnings = [
  ['basicPay', 'Basic pay'], ['overtimePay', 'Overtime pay'], ['nightPremium', 'Night premium'],
  ['holidayPay', 'Holiday pay'],
] as const;

export const deductions = [
  ['lateUndertimeDeduction', 'Late and undertime'], ['absenceDeduction', 'Absences'],
  ['sss', 'SSS'], ['philhealth', 'PhilHealth'], ['pagibig', 'Pag-IBIG'],
  ['withholdingTax', 'Withholding tax'],
] as const;

const totals = [['grossPay', 'Gross pay'], ['netPay', 'Net pay']] as const;
export const moneyLines = [...earnings, ...deductions, ...totals] as const;

export type Pay = Record<(typeof moneyLines)[number][0], number> & {
  hoursWorked: number | null; missingScheduleDates: string[]; lateMinutes: number; undertimeMinutes: number; absentDays: number;
  overtimeMinutes: number; nightMinutes: number; holidayMinutes: number;
  reviewDays: number; reviewDates: string[];
};

export interface Period { id: number; startDate: string; endDate: string; payDate: string; status: string }
export interface PayRow {
  employee: { id: number; employeeNo: string; firstName: string; lastName: string };
  pay: Pay;
}
export interface Summary { period: Period; rows: PayRow[] }

export const peso = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });

export function periodTotal(rows: PayRow[], field: 'grossPay' | 'netPay') {
  return rows.reduce((sum, { pay }) => sum + Math.round(pay[field] * 100), 0) / 100;
}

const csvText = (text: string) => {
  const safe = /^[\t\r\n]|^\s*[=+@-]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
};

export function summaryDigest(summary: Summary) {
  return createHash('sha256').update(JSON.stringify(summary)).digest('hex');
}

export function payrollCsv({ period, rows }: Summary) {
  const header = ['Employee no.', 'Name', ...moneyLines.map(([, label]) => label), 'Status'];
  const data = rows.map(({ employee, pay }) => [
    csvText(employee.employeeNo),
    csvText(`${employee.firstName} ${employee.lastName}`),
    ...moneyLines.map(([key]) => pay[key].toFixed(2)),
    period.status === 'closed' ? 'Closed' : 'Provisional',
  ]);
  return '\uFEFF' + [header, ...data].map((row) => row.join(',')).join('\r\n') + '\r\n';
}
