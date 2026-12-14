import { ApiError, api } from '@/lib/api';
import { payrollCsv, type Summary } from '@/lib/payroll';

export async function GET(request: Request) {
  const ids = new URL(request.url).searchParams.getAll('periodId');
  if (ids.length !== 1 || !/^[1-9]\d*$/.test(ids[0])) {
    return Response.json({ error: 'Choose a pay period.' }, { status: 400 });
  }
  try {
    const summary = await api<Summary>(`/payroll/summary?periodId=${ids[0]}`);
    return new Response(payrollCsv(summary), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="payroll-${summary.period.startDate}-${summary.period.endDate}.csv"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 502;
    const message = status === 409
      ? 'Multiple attendance records for one shift. Ask HR to reconcile attendance before exporting.'
      : 'The pay period could not be exported.';
    return Response.json({ error: message }, {
      status, headers: { 'Cache-Control': 'private, no-store' },
    });
  }
}
