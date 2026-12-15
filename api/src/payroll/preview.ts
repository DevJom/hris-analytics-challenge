import { prisma } from "../db.js";
import { dayKey, daysInRange, isoWeekday } from "../lib/dates.js";
import { groupBy } from "../lib/group.js";
import {
  calculatePay,
  type DaySchedule,
  type PayPreview,
} from "./calculator.js";

export class MissingShiftError extends Error {}

const timeOf = (value: Date) => value.toISOString().slice(11, 19);

function storedPay(
  slip: Awaited<ReturnType<typeof prisma.payslip.findMany>>[number],
  derived: PayPreview,
): PayPreview {
  return {
    ...derived,
    basicPay: Number(slip.basicPay),
    overtimePay: Number(slip.overtimePay),
    nightPremium: Number(slip.nightPremium),
    holidayPay: Number(slip.holidayPay),
    lateUndertimeDeduction: Number(slip.lateUndertimeDeduction),
    absenceDeduction: Number(slip.absenceDeduction),
    grossPay: Number(slip.grossPay),
    sss: Number(slip.sss),
    philhealth: Number(slip.philhealth),
    pagibig: Number(slip.pagibig),
    withholdingTax: Number(slip.withholdingTax),
    netPay: Number(slip.netPay),
    lateMinutes: slip.lateMinutes,
    undertimeMinutes: slip.undertimeMinutes,
    absentDays: slip.absentDays,
    overtimeMinutes: slip.overtimeMinutes,
    overtimeHours: Math.round((slip.overtimeMinutes * 100) / 60) / 100,
    nightMinutes: slip.nightMinutes,
    holidayMinutes: slip.holidayMinutes,
    reviewDays: slip.reviewDays,
  };
}

export async function paySummary(periodId: number, employeeId?: number) {
  return prisma.$transaction(
    async (db) => {
      const period = await db.payPeriod.findUnique({ where: { id: periodId } });
      if (!period) return null;

      const closed = period.status === "closed";
      const slips = closed
        ? await db.payslip.findMany({
            where: { payPeriodId: periodId, employeeId },
          })
        : [];
      const slipByEmployee = new Map(
        slips.map((slip) => [slip.employeeId, slip]),
      );
      const employees = await db.employee.findMany({
        where: {
          ...(employeeId !== undefined ? { id: employeeId } : {}),
          AND: closed
            ? { id: { in: [...slipByEmployee.keys()] } }
            : {
                hireDate: { lte: period.endDate },
                OR: [{ endDate: null }, { endDate: { gte: period.startDate } }],
              },
        },
        orderBy: { employeeNo: "asc" },
        include: {
          shiftAssignments: {
            include: { shift: true },
            orderBy: { effectiveFrom: "asc" },
          },
        },
      });

      const ids = employees.map(({ id }) => id);
      const range = { gte: period.startDate, lte: period.endDate };
      const [logs, overtime, leaves, holidays] = await Promise.all([
        db.attendanceLog.findMany({
          where: { employeeId: { in: ids }, shiftDate: range },
          orderBy: { id: "asc" },
        }),
        db.overtimeRequest.findMany({
          where: {
            employeeId: { in: ids },
            shiftDate: range,
            status: "approved",
          },
        }),
        db.leaveRequest.findMany({
          where: {
            employeeId: { in: ids },
            status: "approved",
            startDate: { lte: period.endDate },
            endDate: { gte: period.startDate },
            leaveType: { isPaid: true },
          },
        }),
        db.holiday.findMany({ where: { holidayDate: range } }),
      ]);

      const holidayByDay = new Map(
        holidays.map((h) => [
          dayKey(h.holidayDate),
          h.type as "regular" | "special",
        ]),
      );
      const logsByEmployee = groupBy(logs, (log) => log.employeeId);
      const overtimeByEmployee = groupBy(
        overtime,
        (request) => request.employeeId,
      );
      const leavesByEmployee = groupBy(leaves, (leave) => leave.employeeId);
      const calendar = daysInRange(
        dayKey(period.startDate),
        dayKey(period.endDate),
      );

      const rows = employees.map((employee) => {
        const hire = dayKey(employee.hireDate);
        const end = employee.endDate && dayKey(employee.endDate);
        const paidLeave = leavesByEmployee.get(employee.id) ?? [];
        const days: DaySchedule[] = calendar.map((date) => {
          const employed = date >= hire && (end === null || date <= end);
          const assignmentDate =
            date < hire ? hire : end !== null && date > end ? end : date;
          const assignments = employee.shiftAssignments;
          const assignment =
            assignments.findLast(
              (row) =>
                dayKey(row.effectiveFrom) <= assignmentDate &&
                (!row.effectiveTo || dayKey(row.effectiveTo) >= assignmentDate),
            ) ??
            (!employed
              ? (assignments.findLast(
                  (row) => dayKey(row.effectiveFrom) <= assignmentDate,
                ) ?? assignments[0])
              : undefined);
          if (!assignment && employed && !closed) {
            throw new MissingShiftError(
              `Assign a shift to employee ${employee.id} on ${date}.`,
            );
          }
          const shift = assignment?.shift;
          return {
            date,
            employed,
            missingAssignment: !assignment,
            shift: shift
              ? {
                  startTime: timeOf(shift.startTime),
                  endTime: timeOf(shift.endTime),
                  breakStart: timeOf(shift.breakStart),
                  breakMinutes: shift.breakMinutes,
                }
              : {
                  startTime: "09:00:00",
                  endTime: "18:00:00",
                  breakMinutes: 60,
                },
            restDay: assignment?.restDays.includes(isoWeekday(date)) ?? true,
            holiday: holidayByDay.get(date) ?? null,
            onPaidLeave: paidLeave.some(
              (leave) =>
                dayKey(leave.startDate) <= date &&
                date <= dayKey(leave.endDate),
            ),
          };
        });
        const derived = calculatePay(
          Number(employee.monthlySalary),
          days,
          (logsByEmployee.get(employee.id) ?? []).map((log) => ({
            ...log,
            shiftDate: dayKey(log.shiftDate),
          })),
          (overtimeByEmployee.get(employee.id) ?? []).map((request) => ({
            ...request,
            shiftDate: dayKey(request.shiftDate),
          })),
        );
        const slip = slipByEmployee.get(employee.id);
        return {
          employee: {
            id: employee.id,
            employeeNo: employee.employeeNo,
            firstName: employee.firstName,
            lastName: employee.lastName,
          },
          pay: slip ? storedPay(slip, derived) : derived,
        };
      });

      return {
        period: {
          id: period.id,
          startDate: dayKey(period.startDate),
          endDate: dayKey(period.endDate),
          payDate: dayKey(period.payDate),
          status: period.status,
        },
        rows,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export async function payPreview(employeeId: number, periodId: number) {
  const summary = await paySummary(periodId, employeeId);
  const row = summary?.rows[0];
  return summary && row ? { period: summary.period, ...row } : null;
}
