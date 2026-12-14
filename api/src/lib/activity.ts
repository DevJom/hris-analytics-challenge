import { dayKey } from './dates.js';

export const dayMs = 86400000;

// Inputs are Manila midnights. The end boundary is exclusive.
export function activityDays(start: Date, end: Date, messages: { sentAt: Date }[], idle: { startedAt: Date; endedAt: Date }[]) {
  const first = start.getTime();
  const last = end.getTime();
  const index = (time: number) => Math.floor((time - first) / dayMs);
  const days = Array.from({ length: index(last) }, (_, i) => ({
    day: dayKey(new Date(first + i * dayMs + 8 * 3600000)), messages: 0, idleMs: 0,
  }));
  for (const { sentAt } of messages) days[index(sentAt.getTime())].messages++;
  for (const { startedAt, endedAt } of idle) {
    let cursor = Math.max(first, startedAt.getTime());
    const stop = Math.min(last, endedAt.getTime());
    while (cursor < stop) {
      const i = index(cursor);
      const next = Math.min(stop, first + (i + 1) * dayMs);
      days[i].idleMs += next - cursor;
      cursor = next;
    }
  }
  return days.map(({ day, messages, idleMs }) => ({ day, messages, idleMinutes: Math.round(idleMs / 60000) }));
}
