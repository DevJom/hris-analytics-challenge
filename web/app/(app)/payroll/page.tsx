import Form from 'next/form';
import Link from 'next/link';
import { ApiError, api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { deductions, earnings, summaryDigest, periodTotal, peso, type PayRow, type Period, type Summary } from '@/lib/payroll';

function Payslip({ row, back }: { row: PayRow; back: string }) {
  return <section className="space-y-5 rounded-lg border border-slate-200 bg-white p-5" id="payslip">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold">Payslip for {fullName(row.employee)}</h2>
        <p className="text-sm text-slate-600">{row.employee.employeeNo}</p>
      </div>
      <Link className="text-sm text-teal-800 underline" href={back}>Close payslip</Link>
    </div>
    {row.pay.hoursWorked === null && <p role="status">Hours unavailable. Missing schedules for {row.pay.missingScheduleDates.join(', ')}.</p>}
    <div className="grid gap-6 text-sm sm:grid-cols-2">
      {[{ title: 'Earnings', lines: earnings }, { title: 'Deductions', lines: deductions }].map(({ title, lines }) => (
        <section key={title}>
          <h3 className="mb-2 font-semibold">{title}</h3>
          <dl className="divide-y divide-slate-100 border-y border-slate-200">
            {lines.map(([key, label]) => <div key={key} className="flex justify-between gap-3 py-2">
              <dt>{label}</dt><dd className="tabular-nums">{peso.format(row.pay[key])}</dd>
            </div>)}
          </dl>
        </section>
      ))}
    </div>
    <dl className="flex flex-wrap justify-end gap-6 border-t border-slate-200 pt-4 text-sm">
      <div><dt>Gross pay</dt><dd className="font-semibold tabular-nums">{peso.format(row.pay.grossPay)}</dd></div>
      <div><dt>Net pay</dt><dd className="text-lg font-semibold tabular-nums text-teal-800">{peso.format(row.pay.netPay)}</dd></div>
    </dl>
  </section>;
}

export default async function PayrollPage({ searchParams }: {
  searchParams: Promise<{ periodId?: string; employeeId?: string }>;
}) {
  const filters = await searchParams;
  let periods: Period[] = [];
  let summary: Summary | undefined;
  let error: string | undefined;
  try {
    periods = await api<Period[]>('/payroll/periods');
    const selected = filters.periodId ?? periods[0]?.id;
    if (selected !== undefined) {
      const query = new URLSearchParams({ periodId: String(selected) });
      summary = await api<Summary>(`/payroll/summary?${query}`);
    }
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 403) {
      return <section><h1 className="text-2xl font-semibold">Payroll</h1>
        <p role="alert" className="mt-4 rounded-md border border-slate-200 bg-white p-4">Payroll access is limited to HR and admins.</p>
      </section>;
    }
    if (!periods.length) {
      return <section className="space-y-4">
        <h1 className="text-2xl font-semibold">Payroll</h1>
        <p role="alert">Pay periods could not load. <a className="underline" href="/payroll">Retry loading pay periods</a></p>
      </section>;
    }
    error = cause instanceof ApiError && cause.status === 409 ? cause.message : 'Payroll could not load. Choose a pay period and try again.';
  }

  const row = summary?.rows.find(({ employee }) => String(employee.id) === filters.employeeId);
  const selected = summary?.period.id ?? filters.periodId ?? periods[0]?.id;
  const path = `/payroll?periodId=${selected}`;

  return <section className="space-y-6">
    <h1 className="text-2xl font-semibold">Payroll</h1>
    <div className="flex flex-wrap items-end justify-between gap-3 border-y border-slate-200 py-4">
      <Form action="/payroll" className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">Pay period
          <select name="periodId" defaultValue={selected} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
            {periods.map((period) => <option key={period.id} value={period.id}>{period.startDate} to {period.endDate} ({period.status})</option>)}
          </select>
        </label>
        <button disabled={periods.length === 0} className="rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">View period</button>
      </Form>
      {summary && summary.rows.length > 0 &&
        <a href={`/payroll/export?periodId=${summary.period.id}&digest=${summaryDigest(summary)}`} className="rounded-md border border-teal-700 px-4 py-2 text-sm font-medium text-teal-800">Download CSV for {summary.period.startDate} to {summary.period.endDate}</a>}
    </div>
    {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-red-900">{error}</p>}
    {!error && (!summary || summary.rows.length === 0) &&
      <p className="rounded-md border border-dashed border-slate-300 p-6">{summary ? 'No employees were paid in this period.' : 'No pay periods are available.'}</p>}
    {summary && <p className="font-medium">Loaded pay period {summary.period.startDate} to {summary.period.endDate}{summary.period.status !== 'closed' && ' · Provisional'}</p>}
    {row && <Payslip row={row} back={path} />}
    {summary && filters.employeeId && !row && <p role="alert">No payslip exists for that employee in this period.</p>}
    {summary && summary.rows.length > 0 && <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Employee pay for the selected period</caption>
        <thead className="bg-slate-100">
          <tr>{['Employee no.', 'Employee', 'Gross pay', 'Net pay', 'HR review days'].map((item, index) =>
            <th key={item} scope="col" className={`whitespace-nowrap px-4 py-3 font-medium ${index > 1 ? 'text-right' : ''}`}>{item}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {summary.rows.map(({ employee, pay }) => <tr key={employee.id}>
            <td className="px-4 py-2">{employee.employeeNo}</td>
            <th scope="row" className="whitespace-nowrap px-4 py-2 font-medium">
              <Link href={`${path}&employeeId=${employee.id}#payslip`} className="text-teal-800 underline underline-offset-2">{fullName(employee)}</Link>
            </th>
            <td className="px-4 py-2 text-right tabular-nums">{peso.format(pay.grossPay)}</td>
            <td className="px-4 py-2 text-right tabular-nums">{peso.format(pay.netPay)}</td>
            <td className="px-4 py-2 text-right tabular-nums">{pay.reviewDays}</td>
          </tr>)}
        </tbody>
        <tfoot className="border-t border-slate-200 bg-slate-100 font-semibold">
          <tr>
            <th scope="row" colSpan={2} className="px-4 py-3">Total ({summary.rows.length} employees)</th>
            <td className="px-4 py-3 text-right tabular-nums">{peso.format(periodTotal(summary.rows, 'grossPay'))}</td>
            <td className="px-4 py-3 text-right tabular-nums">{peso.format(periodTotal(summary.rows, 'netPay'))}</td>
            <td className="px-4 py-3 text-right tabular-nums">{summary.rows.reduce((sum, row) => sum + row.pay.reviewDays, 0)}</td>
          </tr>
        </tfoot>
      </table>
    </div>}
  </section>;
}
