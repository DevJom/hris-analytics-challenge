import { pool, type Totals } from './metrics.js';

export interface GoalInputs {
  totals: Totals;
  expectedDays: number;
  overtimeSeconds: number;
}

export function goalActuals(members: GoalInputs[]) {
  const totals = pool(members.map((member) => member.totals));
  const expected = members.reduce((sum, member) => sum + member.expectedDays, 0);
  const overtime = members.reduce((sum, member) => sum + member.overtimeSeconds, 0);
  const divide = (sum: number, n: number) => n ? sum / n : 0;
  return {
    attendance_rate: divide(totals.workedDays * 100, expected),
    late_days: divide(totals.lateDays, members.length),
    avg_reply_time: divide(totals.replySeconds, totals.replies),
    active_hours: divide((totals.clockSeconds - totals.idleSeconds) / 3600, totals.workedDays),
    restricted_messages: divide(totals.restrictedMessages, members.length),
    restricted_app_minutes: divide(totals.restrictedSeconds / 60, members.length),
    approved_overtime_hours: divide(overtime / 3600, members.length),
  };
}

export function goalStatus(actual: number, target: number, higherIsBetter: boolean) {
  return (higherIsBetter ? actual >= target : actual <= target) ? 'on_track' : 'behind';
}
