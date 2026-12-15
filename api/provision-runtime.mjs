// Run after every deploy, including upgrades of an existing PostgreSQL volume.
import pg from 'pg';

const password = process.env.API_DB_PASSWORD;
if (!/^[a-f0-9]{64}$/i.test(password ?? '')) {
  throw new Error('API_DB_PASSWORD must be 32 hex-encoded bytes.');
}
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
if (password === db.password) throw new Error('Use separate database passwords.');

try {
  await db.connect();
  await db.query('BEGIN');
  // Bind the secret separately so the SQL text contains no credential.
  await db.query("SELECT set_config('hris.api_password', $1, true)", [password]);
  await db.query(`
    DO $setup$
    BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hris_api') THEN
        CREATE ROLE hris_api LOGIN;
        COMMENT ON ROLE hris_api IS 'Managed by Kalinaw Compose';
      ELSIF NOT EXISTS (
        SELECT FROM pg_roles WHERE rolname = 'hris_api'
          AND shobj_description(oid, 'pg_authid') = 'Managed by Kalinaw Compose'
          AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      ) THEN
        RAISE EXCEPTION 'Unexpected existing hris_api role';
      END IF;
      EXECUTE format('ALTER ROLE hris_api PASSWORD %L', current_setting('hris.api_password'));
      IF to_regclass('public.personal_info_views') IS NOT NULL THEN
        GRANT SELECT, INSERT ON public.personal_info_views TO hris_api;
        GRANT USAGE ON SEQUENCE public.personal_info_views_id_seq TO hris_api;
      END IF;
    END
    $setup$;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO hris_api;
    GRANT SELECT ON public.departments, public.positions, public.shifts, public.teams,
      public.employees, public.employee_personal_info, public.emergency_contacts,
      public.users, public.shift_assignments, public.holidays, public.attendance_logs,
      public.leave_types, public.leave_requests, public.overtime_requests,
      public.pay_periods, public.payroll_settings, public.payslips, public.messages,
      public.restricted_message_events, public.idle_periods, public.app_usage, public.kpi_metrics, public.goals TO hris_api;
    GRANT UPDATE (last_login_at) ON public.users TO hris_api;
  `);
  await db.query('COMMIT');
} catch (error) {
  // Closing the connection rolls back any unfinished transaction.
  throw new Error(`Runtime role provisioning failed (${error.code ?? 'connection error'}).`);
} finally {
  await db.end();
}
