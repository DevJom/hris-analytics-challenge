import { describe, expect, it } from 'vitest';
import { calculatePay, type DaySchedule, type LogEntry } from '../src/payroll/calculator.js';

const dayShift = { startTime: '09:00:00', endTime: '18:00:00', breakMinutes: 60 };

function weekdays(): DaySchedule[] {
  const days: DaySchedule[] = [];
  for (let d = 1; d <= 15; d++) {
    const date = `2026-06-${String(d).padStart(2, '0')}`;
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    days.push({ date, shift: dayShift, restDay: weekday === 0 || weekday === 6, holiday: null, onPaidLeave: false });
  }
  return days;
}

function onTime(days: DaySchedule[]): LogEntry[] {
  return days
    .filter((d) => !d.restDay)
    .map((d) => ({ shiftDate: d.date, timeIn: new Date(`${d.date}T09:00:00+08:00`), timeOut: new Date(`${d.date}T18:00:00+08:00`) }));
}

describe('calculatePay', () => {
  it('pays half the monthly salary for a full period on time', () => {
    const days = weekdays();
    const pay = calculatePay(24000, days, onTime(days), []);
    expect(pay.basicPay).toBe(12000);
    expect(pay.sss).toBe(600);
    expect(pay.philhealth).toBe(300);
    expect(pay.pagibig).toBe(100);
    expect(pay.withholdingTax).toBe(87.45);
    expect(pay.netPay).toBe(10912.55);
    expect(pay.hoursWorked).toBe(88);
  });

  it('deducts late minutes', () => {
    const days = weekdays();
    const logs = onTime(days);
    logs[0] = { ...logs[0]!, timeIn: new Date('2026-06-01T09:10:00+08:00') };
    const pay = calculatePay(24000, days, logs, []);
    expect(pay.lateMinutes).toBe(10);
    expect(pay.lateUndertimeDeduction).toBe(22.99);
  });

  it('deducts a day for an absence', () => {
    const days = weekdays();
    const logs = onTime(days).filter((l) => l.shiftDate !== '2026-06-02');
    const pay = calculatePay(24000, days, logs, []);
    expect(pay.absentDays).toBe(1);
    expect(pay.absenceDeduction).toBe(1103.45);
  });

  it('does not count paid leave as an absence', () => {
    const days = weekdays().map((d) => (d.date === '2026-06-02' ? { ...d, onPaidLeave: true } : d));
    const logs = onTime(days).filter((l) => l.shiftDate !== '2026-06-02');
    expect(calculatePay(24000, days, logs, []).absentDays).toBe(0);
  });
});

describe('open period payroll rules', () => {
  it('matches the documented example with a clipped approved request', () => {
    const days = weekdays();
    days.find((day) => day.date === '2026-06-12')!.holiday = 'regular';
    const logs = onTime(days).filter((log) => log.shiftDate !== '2026-06-04');
    logs.find((log) => log.shiftDate === '2026-06-02')!.timeIn = new Date('2026-06-02T09:10:00+08:00');
    logs.find((log) => log.shiftDate === '2026-06-03')!.timeOut = new Date('2026-06-03T19:00:00+08:00');
    const overtime = [
      { shiftDate: '2026-06-03', startAt: new Date('2026-06-03T17:30:00+08:00'),
        endAt: new Date('2026-06-03T19:30:00+08:00'), status: 'approved' },
      { shiftDate: '2026-06-03', startAt: new Date('2026-06-03T18:00:00+08:00'),
        endAt: new Date('2026-06-03T18:30:00+08:00'), status: 'pending' },
    ];
    expect(calculatePay(24000, days, logs, overtime)).toMatchObject({
      overtimeMinutes: 60, overtimePay: 172.41, lateUndertimeDeduction: 22.99,
      absenceDeduction: 1103.45, holidayPay: 1103.45, grossPay: 12149.42,
      withholdingTax: 109.86, netPay: 11039.56,
    });
    expect(calculatePay(24000, days, logs, overtime.slice(1)).overtimeMinutes).toBe(0);
  });

  it('counts the overnight break and imputes a missing clock-out', () => {
    const [day] = weekdays();
    const result = calculatePay(24000, [{ ...day, shift: {
      startTime: '22:00:00', endTime: '07:00:00', breakStart: '02:00:00', breakMinutes: 60,
    } }], [{ shiftDate: day.date, timeIn: new Date('2026-06-01T22:00:00+08:00'), timeOut: null }], []);
    expect(result).toMatchObject({
      hoursWorked: 8, nightMinutes: 420, nightPremium: 96.55,
      undertimeMinutes: 0, reviewDays: 1, reviewDates: [day.date],
    });
  });

  it('prorates basic pay for six of eleven workdays while keeping full contributions', () => {
    const days = weekdays().map((day) => ({ ...day, employed: day.date >= '2026-06-08' }));
    expect(calculatePay(24000, days, onTime(days), [])).toMatchObject({
      basicPay: 6545.45, sss: 600, philhealth: 300, pagibig: 100, netPay: 5545.45,
    });
  });

  it('uses the higher holiday multiplier on a rest day and combines overlapping approvals', () => {
    const day = { ...weekdays()[0], restDay: true, holiday: 'regular' } as const;
    const startAt = new Date('2026-06-01T09:00:00+08:00');
    const endAt = new Date('2026-06-01T10:00:00+08:00');
    const request = { shiftDate: day.date, startAt, endAt, status: 'approved' };
    expect(calculatePay(24000, [day], [{ shiftDate: day.date, timeIn: startAt, timeOut: endAt }],
      [request, { ...request, endAt: new Date('2026-06-01T09:30:00+08:00') }])).toMatchObject({
      overtimeMinutes: 60, hoursWorked: 1, overtimePay: 358.62, holidayPay: 0, absentDays: 0,
    });
  });
});

it('rejects two records on a single shift instead of deducting false lateness', () => {
  const days = weekdays();
  const [log] = onTime(days);
  expect(() => calculatePay(24000, days, [
    { ...log, timeOut: new Date('2026-06-01T13:00:00+08:00') },
    { ...log, timeIn: new Date('2026-06-01T14:00:00+08:00') },
  ], [])).toThrow(/Multiple attendance/);
});

it('ignores duplicate records before hire and after employment ends', () => {
  const days = weekdays().slice(0, 3);
  const [before, current, after] = onTime(days);
  days[0].employed = days[2].employed = false;
  expect(calculatePay(24000, days, [before, before, current, after, after], [])).toMatchObject({
    hoursWorked: 8, missingScheduleDates: [],
  });
});

it('does not report partial hours when a worked shift lacks a historical schedule', () => {
  const days = weekdays().slice(0, 2);
  const logs = onTime(days);
  days[1].missingAssignment = true;
  days[1].restDay = true;
  expect(calculatePay(24000, days, logs, [])).toMatchObject({
    hoursWorked: null, missingScheduleDates: ['2026-06-02'],
  });
});
