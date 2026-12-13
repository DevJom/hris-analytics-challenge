import { prisma } from '../db.js';
import { Prisma } from '../generated/prisma/client.js';

export interface Totals {
  messages: number;
  replySeconds: number;
  replies: number;
  clockSeconds: number;
  idleSeconds: number;
  restrictedMessages: number;
  restrictedSeconds: number;
  workedDays: number;
  lateDays: number;
}

export type MetricDay = Totals & { employeeId: number; day: string };

export const emptyTotals = (): Totals => ({
  messages: 0, replySeconds: 0, replies: 0, clockSeconds: 0, idleSeconds: 0,
  restrictedMessages: 0, restrictedSeconds: 0, workedDays: 0, lateDays: 0,
});

export function pool(rows: Totals[]) {
  const result = emptyTotals();
  for (const row of rows) {
    for (const key of Object.keys(result) as (keyof Totals)[]) result[key] += row[key];
  }
  return result;
}

export function dashboardValues(totals: Totals) {
  return {
    messages: totals.messages,
    averageReplySeconds: totals.replies ? totals.replySeconds / totals.replies : null,
    activeSeconds: totals.clockSeconds - totals.idleSeconds,
    idleSeconds: totals.idleSeconds,
    restrictedMessages: totals.restrictedMessages,
    restrictedSeconds: totals.restrictedSeconds,
  };
}

export async function dailyMetrics(ids: number[], from: string, to: string): Promise<MetricDay[]> {
  if (!ids.length) return [];
  return prisma.$queryRaw`
    WITH bounds AS NOT MATERIALIZED (
      SELECT ${from}::date AS first_day, ${to}::date AS last_day,
        ${from}::date::timestamp AT TIME ZONE 'Asia/Manila' AS first_at,
        (${to}::date + 1)::timestamp AT TIME ZONE 'Asia/Manila' AS after_at
    ), members AS NOT MATERIALIZED (
      SELECT id, hire_date, end_date FROM employees WHERE id IN (${Prisma.join(ids)})
    ), shifts_worked AS (
      SELECT log.employee_id, log.shift_date AS day, log.time_in,
        COALESCE(log.time_out, planned.ends_at) AS time_out, planned.starts_at
      FROM attendance_logs log JOIN members e ON e.id = log.employee_id
      CROSS JOIN bounds b
      JOIN shift_assignments a ON a.employee_id = log.employee_id
        AND log.shift_date BETWEEN a.effective_from AND COALESCE(a.effective_to, 'infinity')
      JOIN shifts s ON s.id = a.shift_id
      CROSS JOIN LATERAL (
        SELECT (log.shift_date + s.start_time) AT TIME ZONE 'Asia/Manila' AS starts_at,
          (log.shift_date + (s.end_time <= s.start_time)::int + s.end_time) AT TIME ZONE 'Asia/Manila' AS ends_at
      ) planned
      WHERE log.shift_date BETWEEN b.first_day - 1 AND b.last_day
        AND log.shift_date BETWEEN e.hire_date AND COALESCE(e.end_date, 'infinity')
    ), chat AS (
      SELECT m.sender_id AS employee_id, local.day, count(*) AS messages
      FROM messages m JOIN members e ON e.id = m.sender_id
      CROSS JOIN bounds b
      CROSS JOIN LATERAL (SELECT (m.sent_at AT TIME ZONE 'Asia/Manila')::date AS day) local
      WHERE m.sent_at >= b.first_at AND m.sent_at < b.after_at
        AND local.day BETWEEN e.hire_date AND COALESCE(e.end_date, 'infinity')
      GROUP BY m.sender_id, local.day
    ), replies AS (
      SELECT w.employee_id, local.day, SUM(EXTRACT(EPOCH FROM m.sent_at - parent.sent_at)) AS reply_seconds,
        count(*) AS replies
      FROM shifts_worked w JOIN members e ON e.id = w.employee_id
      CROSS JOIN bounds b
      CROSS JOIN LATERAL (
        SELECT sender_id, sent_at, reply_to_id FROM messages
        WHERE sender_id = w.employee_id AND reply_to_id IS NOT NULL
          AND sent_at >= GREATEST(w.time_in, b.first_at)
          AND sent_at < LEAST(w.time_out, b.after_at)
        OFFSET 0
      ) m
      JOIN messages parent ON parent.id = m.reply_to_id AND parent.sender_id <> m.sender_id
        AND parent.sent_at <= m.sent_at
      CROSS JOIN LATERAL (SELECT (m.sent_at AT TIME ZONE 'Asia/Manila')::date AS day) local
      WHERE local.day BETWEEN e.hire_date AND COALESCE(e.end_date, 'infinity')
      GROUP BY w.employee_id, local.day
    ), idle AS (
      SELECT i.employee_id, COALESCE(current_shift.day, overnight.day) AS day,
        SUM(EXTRACT(EPOCH FROM i.ended_at - i.started_at)) AS seconds
      FROM idle_periods i JOIN members e ON i.employee_id = e.id
      CROSS JOIN bounds b
      CROSS JOIN LATERAL (SELECT (i.started_at AT TIME ZONE 'Asia/Manila')::date AS day) local
      LEFT JOIN shifts_worked current_shift ON current_shift.employee_id = i.employee_id
        AND current_shift.day = local.day AND i.started_at >= current_shift.time_in AND i.started_at < current_shift.time_out
      LEFT JOIN shifts_worked overnight ON overnight.employee_id = i.employee_id
        AND overnight.day = local.day - 1 AND i.started_at >= overnight.time_in AND i.started_at < overnight.time_out
      WHERE i.started_at >= b.first_at AND i.started_at < b.after_at + INTERVAL '1 day'
        AND COALESCE(current_shift.day, overnight.day) >= b.first_day
      GROUP BY i.employee_id, COALESCE(current_shift.day, overnight.day)
    ), activity AS (
      SELECT w.employee_id, w.day, SUM(GREATEST(EXTRACT(EPOCH FROM w.time_out - w.time_in), 0)) AS clock_seconds,
        MAX(COALESCE(i.seconds, 0)) AS idle_seconds, 1 AS worked_days,
        bool_or(w.time_in > w.starts_at)::int AS late_days
      FROM shifts_worked w CROSS JOIN bounds b
      LEFT JOIN idle i USING (employee_id, day)
      WHERE w.day >= b.first_day
      GROUP BY w.employee_id, w.day
    ), restricted_chat AS (
      SELECT r.sender_id AS employee_id, local.day, count(*) AS messages
      FROM restricted_message_events r JOIN members e ON e.id = r.sender_id
      CROSS JOIN bounds b
      CROSS JOIN LATERAL (SELECT (r.occurred_at AT TIME ZONE 'Asia/Manila')::date AS day) local
      WHERE r.occurred_at >= b.first_at AND r.occurred_at < b.after_at
        AND local.day BETWEEN e.hire_date AND COALESCE(e.end_date, 'infinity')
      GROUP BY r.sender_id, local.day
    ), restricted_apps AS (
      SELECT a.employee_id, local.day, sum(a.duration_seconds) AS seconds
      FROM app_usage a JOIN members e ON e.id = a.employee_id
      CROSS JOIN bounds b
      CROSS JOIN LATERAL (SELECT (a.started_at AT TIME ZONE 'Asia/Manila')::date AS day) local
      WHERE a.started_at >= b.first_at AND a.started_at < b.after_at AND a.category = 'restricted'
        AND local.day BETWEEN e.hire_date AND COALESCE(e.end_date, 'infinity')
      GROUP BY a.employee_id, local.day
    ), buckets AS (
      SELECT employee_id, day FROM chat UNION SELECT employee_id, day FROM activity
      UNION SELECT employee_id, day FROM restricted_chat UNION SELECT employee_id, day FROM restricted_apps
    )
    SELECT employee_id AS "employeeId", day::text, COALESCE(chat.messages, 0)::int AS messages,
      COALESCE(replies.reply_seconds, 0)::float8 AS "replySeconds", COALESCE(replies.replies, 0)::int AS replies,
      COALESCE(activity.clock_seconds, 0)::float8 AS "clockSeconds",
      COALESCE(activity.idle_seconds, 0)::float8 AS "idleSeconds",
      COALESCE(restricted_chat.messages, 0)::int AS "restrictedMessages",
      COALESCE(restricted_apps.seconds, 0)::float8 AS "restrictedSeconds",
      COALESCE(activity.worked_days, 0)::int AS "workedDays", COALESCE(activity.late_days, 0)::int AS "lateDays"
    FROM buckets
    LEFT JOIN chat USING (employee_id, day)
    LEFT JOIN replies USING (employee_id, day)
    LEFT JOIN activity USING (employee_id, day)
    LEFT JOIN restricted_chat USING (employee_id, day)
    LEFT JOIN restricted_apps USING (employee_id, day)
  `;
}
