import { ApiError, api } from '@/lib/api';
import { payrollCsv, summaryDigest, type Summary } from '@/lib/payroll';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const ids = params.getAll('periodId');
  if (ids.length !== 1 || !/^[1-9]\d*$/.test(ids[0])) {
    return Response.json({ error: 'Choose a pay period.' }, { status: 400 });
  }
  try {
    const summary = await api<Summary>(`/payroll/summary?periodId=${ids[0]}`);
    if (params.get('digest') !== summaryDigest(summary)) {
      return Response.json({ error: 'Payroll may have changed. Refresh Payroll and review the amounts before downloading again.' }, {
        status: 409, headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    const suffix = summary.period.status === 'closed' ? '' : '-provisional';
    return new Response(payrollCsv(summary), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="payroll-${summary.period.startDate}-${summary.period.endDate}${suffix}.csv"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 502;
    const message = error instanceof ApiError && status === 409
      ? error.message
      : 'The pay period could not be exported.';
    return Response.json({ error: message }, {
      status, headers: { 'Cache-Control': 'private, no-store' },
    });
  }
}
