import Form from 'next/form';
import { ApiError, api } from '@/lib/api';

interface Goal {
  id: number;
  teamId: number | null;
  employeeId: number | null;
  subject: string;
  metric: string;
  unit: string;
  target: number;
  actual: number;
  higherIsBetter: boolean;
  status: 'on_track' | 'behind';
}

const decimal = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 2 });
const field = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
function metricValue(amount: number, unit: string) {
  const value = decimal.format(amount);
  if (unit === 'percent') return `${value}%`;
  if (unit === 'count') return value;
  return `${value} ${amount === 1 ? unit.replace(/s$/, '') : unit}`;
}

export default async function GoalsPage({ searchParams }: {
  searchParams: Promise<{ month?: string; teamId?: string }>;
}) {
  const { month = '2026-11', teamId = '' } = await searchParams;
  const query = new URLSearchParams({ month });
  if (teamId) query.set('teamId', teamId);
  let report: { goals: Goal[]; teams: { id: number; name: string }[] } | undefined;
  let error: string | undefined;
  try {
    report = await api<typeof report>(`/goals?${query}`);
  } catch (cause) {
    error = cause instanceof ApiError && cause.status === 400
      ? cause.message : 'Goals could not load. Apply the filters to try again.';
  }

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Monthly goals</h1>
        <p className="mt-1 text-sm text-slate-600">Compare monthly results with team and personal targets.</p>
      </div>
      <Form action="/goals" className="flex flex-wrap items-end gap-3 border-y border-slate-200 py-4">
        <label className="grid gap-1 text-sm">Month<input name="month" type="month" required defaultValue={month} className={field} /></label>
        <label className="grid gap-1 text-sm">Team
          <select aria-label="Team" name="teamId" defaultValue={teamId} className={field}>
            <option value="">All visible teams</option>
            {!report && teamId && <option value={teamId}>Selected team</option>}
            {report?.teams.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <button className="rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white">Apply filters</button>
      </Form>
      {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-red-900">{error}</p>}
      {report?.goals.length === 0 && <p className="rounded-md border border-dashed border-slate-300 p-6">No goals for this selection. Try a different month or team.</p>}
      {report && [
        { title: 'Team goals', rows: report.goals.filter((goal) => goal.teamId !== null) },
        { title: 'Personal goals', rows: report.goals.filter((goal) => goal.employeeId !== null) },
      ].map(({ title, rows }) => rows.length > 0 && (
        <section className="space-y-2" key={title}>
          <h2 className="text-lg font-semibold">{title}</h2>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-100 text-slate-700">
                <tr>{['Name', 'Metric', 'Target', 'Actual', 'Status'].map((name) =>
                  <th scope="col" className="px-4 py-3 font-medium" key={name}>{name}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((goal) => <tr key={goal.id}>
                  <th scope="row" className="px-4 py-2 font-medium">{goal.subject}</th>
                  <td className="px-4 py-2">{goal.metric}</td>
                  <td className="whitespace-nowrap px-4 py-2 tabular-nums">
                    <span aria-label={goal.higherIsBetter ? 'At least' : 'At most'}>{goal.higherIsBetter ? '≥' : '≤'}</span>{' '}
                    {metricValue(goal.target, goal.unit)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 tabular-nums">{metricValue(goal.actual, goal.unit)}</td>
                  <td className="whitespace-nowrap px-4 py-2">
                    <span className={goal.status === 'on_track' ? 'text-teal-800' : 'text-amber-800'}>
                      {goal.status === 'on_track' ? 'On track' : 'Behind'}
                    </span>
                  </td>
                </tr>)}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </section>
  );
}
