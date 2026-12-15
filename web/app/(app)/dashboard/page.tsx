import Form from 'next/form';
import Link from 'next/link';
import { ApiError, api } from '@/lib/api';

interface Values {
  messages: number;
  averageReplySeconds: number | null;
  activeSeconds: number;
  idleSeconds: number;
  restrictedMessages: number | null;
  restrictedSeconds: number | null;
}

type Trend = Values & { day: string };
type Team = Values & { id: number; name: string };
type Person = Team & { teamId: number };

interface Report {
  departments: { id: number; name: string }[];
  hasActivity: boolean;
  teams: Team[];
  people: Person[];
  trend: Trend[];
  selectedTeam: { id: number; name: string } | null;
  selectedPerson: { id: number; name: string } | null;
  trendPerMember: boolean;
}

const count = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 2 });
const decimal = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 1 });
const columns = ['Messages sent', 'Avg. reply (sec)', 'Active (hr)', 'Idle (hr)', 'Restricted messages', 'Restricted apps (min)'];
const display = (row: Values) => [
  count.format(row.messages), row.averageReplySeconds === null ? '—' : decimal.format(row.averageReplySeconds),
  decimal.format(row.activeSeconds / 3600), decimal.format(row.idleSeconds / 3600),
  row.restrictedMessages === null ? '—' : count.format(row.restrictedMessages),
  row.restrictedSeconds === null ? '—' : count.format(row.restrictedSeconds / 60),
];

function MetricsTable({ label, rows, perMember }: { perMember?: boolean; label: string; rows: (Values & { label: string; href?: string; id?: number })[] }) {
  const labels = perMember
    ? [...columns.slice(0, 4), 'Restricted messages / member', 'Restricted app min / member']
    : columns;
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-100 text-slate-700">
          <tr>
            <th scope="col" className="px-4 py-3">{label}</th>
            {labels.map((name) => <th scope="col" key={name} className="min-w-28 px-3 py-3 text-right font-medium">{name}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.id ?? row.label}>
              <th scope="row" className="whitespace-nowrap px-4 py-2 font-medium">
                {row.href ? <Link className="text-teal-800 underline underline-offset-2" href={row.href}>{row.label}</Link> : row.label}
              </th>
              {display(row).map((value, index) => <td key={labels[index]} className="px-4 py-2 text-right tabular-nums">{value}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const field = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';

export default async function DashboardPage({ searchParams }: {
  searchParams: Promise<{ from?: string; to?: string; departmentId?: string; team?: string; person?: string }>;
}) {
  const { from = '2026-11-01', to = '2026-11-30', departmentId: rawDepartment = '', team, person } = await searchParams;
  const departmentId = /^\d+$/.test(rawDepartment) ? rawDepartment.replace(/^0+(?=\d)/, '') : rawDepartment;
  const query = new URLSearchParams({ from, to });
  if (departmentId) query.set('departmentId', departmentId);
  const apiQuery = new URLSearchParams(query);
  if (team) apiQuery.set('teamId', team);
  if (person) apiQuery.set('personId', person);
  let report: Report | undefined;
  let error: string | undefined;
  try {
    report = await api<Report>(`/dashboard?${apiQuery}`);
  } catch (cause) {
    error = cause instanceof ApiError && cause.status === 400
      ? cause.message : 'Dashboard data could not load. Apply the filters to try again.';
  }

  const selectedTeam = report?.selectedTeam;
  const people = report?.people.filter((item) => !selectedTeam || item.teamId === selectedTeam.id) ?? [];
  const selectedPerson = report?.selectedPerson;
  const trend = report?.trend;
  const path = `/dashboard?${query}`;
  const teamPath = selectedTeam ? `${path}&team=${selectedTeam.id}` : path;

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Team performance</h1>
        <p className="mt-1 text-sm text-slate-600">Compare chat and activity by team and person. Dates use Philippine time.</p>
      </div>
      <Form action="/dashboard" className="flex flex-wrap items-end gap-3 border-y border-slate-200 py-4">
        {selectedTeam && <input type="hidden" name="team" value={selectedTeam.id} />}
        {selectedPerson && <input type="hidden" name="person" value={selectedPerson.id} />}
        <label className="grid gap-1 text-sm">From<input name="from" type="date" defaultValue={from} required className={field} /></label>
        <label className="grid gap-1 text-sm">To<input name="to" type="date" defaultValue={to} required className={field} /></label>
        <label className="grid gap-1 text-sm">Department
          <select name="departmentId" defaultValue={departmentId} className={field}>
            <option value="">All departments</option>
            {departmentId && !report?.departments.some(({ id }) => String(id) === departmentId) &&
              <option value={departmentId}>{report ? 'Unavailable department' : 'Selected department'}</option>}
            {report?.departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <button className="rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white">Apply filters</button>
      </Form>
      {report && ((team && !selectedTeam) || (person && !selectedPerson)) &&
        <p role="status">The previous selection is unavailable with these filters. Showing {selectedTeam?.name ?? 'all matching people'}.</p>}
      {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-red-900">{error}</p>}
      {report && !report.hasActivity && <p className="rounded-md border border-dashed border-slate-300 p-6">No activity in this range. Try different dates or a different department.</p>}
      {report?.hasActivity && <>
        {!!report.teams.length && <section className="space-y-2">
          <h2 className="text-lg font-semibold">Teams</h2>
          <MetricsTable label="Team" perMember rows={report.teams.map((row) => ({ ...row, label: row.name, href: `${path}&team=${row.id}` }))} />
        </section>}
        <section className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold">{selectedTeam ? `People in ${selectedTeam.name}` : 'People'}</h2>
            {selectedTeam && <Link href={path} className="text-sm text-teal-800 underline">Show all people</Link>}
          </div>
          <MetricsTable label="Person" rows={people.map((row) => ({ ...row, label: row.name, href: `${teamPath}&person=${row.id}#daily-trend` }))} />
        </section>
        {trend && <section id="daily-trend" className="space-y-2">
          <h2 className="text-lg font-semibold">Daily trend · {selectedPerson?.name ?? selectedTeam?.name ?? 'Current selection'}</h2>
          <MetricsTable label="Manila date" perMember={report.trendPerMember} rows={trend.map((row) => ({ ...row, label: row.day }))} />
        </section>}
      </>}
    </section>
  );
}
