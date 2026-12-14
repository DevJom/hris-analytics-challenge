import { groupBy } from '../lib/group.js';


export interface ShiftInfo {
  startTime: string;
  endTime: string;
  breakStart?: string;
  breakMinutes: number;
}

export interface DaySchedule {
  date: string;
  shift: ShiftInfo;
  restDay: boolean;
  holiday: 'regular' | 'special' | null;
  onPaidLeave: boolean;
  employed?: boolean;
  missingAssignment?: boolean;
}

export interface LogEntry {
  shiftDate: string;
  timeIn: Date;
  timeOut: Date | null;
}

export interface OvertimeEntry {
  shiftDate: string;
  startAt: Date;
  endAt: Date;
  status: string;
}

const minute = 60000;
const dayLength = 1440 * minute;
type Span = [number, number];
const minutes = (ms: number) => Math.floor(Math.max(0, ms) / minute);
const at = (date: string, time: string) => Date.parse(`${date}T${time}+08:00`);
const overlap = (a: Span, b: Span): Span => [Math.max(a[0], b[0]), Math.min(a[1], b[1])];
const duration = ([start, end]: Span) => minutes(end - start);

function nightMinutes(date: string, span: Span) {
  const firstNight = at(date, '22:00:00');
  let total = 0;
  for (let start = firstNight - dayLength; start < span[1]; start += dayLength) {
    total += duration(overlap(span, [start, start + 480 * minute]));
  }
  return total;
}

function mergeSpans(spans: Span[]) {
  const merged: Span[] = [];
  for (const [start, end] of spans.sort((a, b) => a[0] - b[0])) {
    const previous = merged.at(-1);
    if (end <= start) continue;
    if (previous && start <= previous[1]) previous[1] = Math.max(previous[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

const taxBrackets = [
  { floor: 33333300, base: 9177070, percent: 35 },
  { floor: 8333300, base: 1677070, percent: 30 },
  { floor: 3333300, base: 427070, percent: 25 },
  { floor: 1666700, base: 93750, percent: 20 },
  { floor: 1041700, base: 0, percent: 15 },
];

export function withholdingTax(taxable: number): number {
  const centavos = Math.round(taxable * 100);
  const bracket = taxBrackets.find(({ floor }) => centavos >= floor);
  return bracket ? (bracket.base + Math.round((centavos - bracket.floor) * bracket.percent / 100)) / 100 : 0;
}

export type PayPreview = ReturnType<typeof calculatePay>;

export class DuplicateAttendanceError extends Error {}

export function calculatePay(monthlySalary: number, days: DaySchedule[], logs: LogEntry[], overtime: OvertimeEntry[]) {
  const salary = BigInt(Math.round(monthlySalary * 100));
  // All line amounts use integer ratios in centavos and are rounded once, half up.
  const rounded = (numerator: bigint, denominator: bigint) => Number((2n * numerator + denominator) / (2n * denominator));
  const minutePay = (weightedMinutes: number) => rounded(salary * BigInt(weightedMinutes) * 12n, 261n * 480n * 100n);
  const logsByDate = groupBy(logs, (log) => log.shiftDate);
  const missingScheduleDates: string[] = [];
  const overtimeByDate = groupBy(overtime.filter((entry) => entry.status === 'approved'), (entry) => entry.shiftDate);

  let lateMinutes = 0;
  let undertimeMinutes = 0;
  let absentDays = 0;
  let workedMinutes = 0;
  let overtimeMinutes = 0;
  let weightedOvertime = 0;
  let night = 0;
  let holidayMinutes = 0;
  let weightedHoliday = 0;
  const reviewDates: string[] = [];

  for (const day of days) {
    if (day.employed === false) continue;
    const entries = logsByDate.get(day.date) ?? [];
    if (entries.length > 1) {
      throw new DuplicateAttendanceError('Multiple attendance records for one shift. Ask HR to reconcile attendance.');
    }
    const [log] = entries;
    if (day.missingAssignment && log) missingScheduleDates.push(day.date);
    if (!log) {
      if (!day.restDay && !day.holiday && !day.onPaidLeave) absentDays++;
      continue;
    }

    const start = at(day.date, day.shift.startTime);
    const sameDayEnd = at(day.date, day.shift.endTime);
    const end = sameDayEnd <= start ? sameDayEnd + dayLength : sameDayEnd;
    const sameDayBreak = day.shift.breakStart ? at(day.date, day.shift.breakStart) : start + 240 * minute;
    const breakStart = sameDayBreak < start ? sameDayBreak + dayLength : sameDayBreak;
    const clocked: Span = [log.timeIn.getTime(), log.timeOut?.getTime() ?? end];
    if (!log.timeOut) reviewDates.push(day.date);

    if (!day.restDay) {
      const beforeBreak = overlap(clocked, [start, breakStart]);
      const afterBreak = overlap(clocked, [breakStart + day.shift.breakMinutes * minute, end]);
      const worked = duration(beforeBreak) + duration(afterBreak);
      workedMinutes += worked;
      night += nightMinutes(day.date, beforeBreak) + nightMinutes(day.date, afterBreak);
      if (day.holiday) {
        holidayMinutes += worked;
        weightedHoliday += worked * (day.holiday === 'regular' ? 100 : 30);
      } else {
        lateMinutes += minutes(clocked[0] - start);
        undertimeMinutes += minutes(end - clocked[1]);
      }
    }

    const requested = (overtimeByDate.get(day.date) ?? []).map((entry) =>
      overlap(clocked, [entry.startAt.getTime(), entry.endAt.getTime()]),
    );
    const paid = day.restDay ? requested : requested.flatMap((span) => [
      overlap(span, [clocked[0], start]),
      overlap(span, [end, clocked[1]]),
    ]);
    const multiplier = day.holiday === 'regular' ? 260 : day.restDay || day.holiday === 'special' ? 169 : 125;
    for (const span of mergeSpans(paid)) {
      const approved = duration(span);
      overtimeMinutes += approved;
      weightedOvertime += approved * multiplier;
      night += nightMinutes(day.date, span);
    }
  }

  const scheduled = days.filter((day) => !day.restDay);
  const employedDays = scheduled.filter((day) => day.employed !== false).length;
  const fullyEmployed = days.length > 0 && days.every((day) => day.employed !== false);
  const basic = fullyEmployed ? rounded(salary, 2n)
    : rounded(salary * BigInt(employedDays), 2n * BigInt(scheduled.length || 1));
  const overtimePay = minutePay(weightedOvertime);
  const nightPremium = minutePay(night * 10);
  const holidayPay = minutePay(weightedHoliday);
  const lateUndertimeDeduction = minutePay((lateMinutes + undertimeMinutes) * 100);
  const absenceDeduction = minutePay(absentDays * 480 * 100);
  const gross = basic + overtimePay + nightPremium + holidayPay - lateUndertimeDeduction - absenceDeduction;
  const employed = days.some((day) => day.employed !== false);
  const sss = employed ? rounded(salary < 3500000n ? salary : 3500000n, 40n) : 0;
  const philhealth = employed
    ? rounded(BigInt(Math.max(1000000, Math.min(Number(salary), 10000000))), 80n) : 0;
  const pagibig = employed ? 10000 : 0;
  const taxable = gross - sss - philhealth - pagibig;
  const tax = withholdingTax(taxable / 100);

  return {
    basicPay: basic / 100,
    overtimePay: overtimePay / 100,
    nightPremium: nightPremium / 100,
    holidayPay: holidayPay / 100,
    lateUndertimeDeduction: lateUndertimeDeduction / 100,
    absenceDeduction: absenceDeduction / 100,
    grossPay: gross / 100,
    sss: sss / 100,
    philhealth: philhealth / 100,
    pagibig: pagibig / 100,
    withholdingTax: tax,
    netPay: (taxable - Math.round(tax * 100)) / 100,
    missingScheduleDates,
    hoursWorked: missingScheduleDates.length ? null : Math.round((workedMinutes + overtimeMinutes) * 100 / 60) / 100,
    lateMinutes,
    undertimeMinutes,
    absentDays,
    overtimeMinutes,
    overtimeHours: Math.round(overtimeMinutes * 100 / 60) / 100,
    nightMinutes: night,
    holidayMinutes,
    reviewDays: reviewDates.length,
    reviewDates,
  };
}
