\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE pay_periods AS SELECT DATE '2026-06-01' start_date, DATE '2026-06-30' end_date;
CREATE TEMP TABLE goals (month date);
CREATE TEMP TABLE employees AS SELECT 1 id, DATE '2026-06-05' hire_date, DATE '2026-06-07' end_date;
CREATE TEMP TABLE attendance_logs AS
  SELECT 1 employee_id, DATE '2026-06-07' shift_date, TIMESTAMPTZ '2026-06-08 07:00+08' time_out;
CREATE TEMP TABLE shift_assignments AS
  SELECT 1 id, 1 employee_id, DATE '2026-06-05' effective_from, DATE '2026-06-07' effective_to;
\ir assignment-issues.sql
DO $$
BEGIN
  IF EXISTS (SELECT FROM assignment_issues) THEN RAISE EXCEPTION 'partial employment / overnight'; END IF;
  UPDATE shift_assignments SET effective_to = '2026-06-05';
  INSERT INTO shift_assignments VALUES (2, 1, '2026-06-07', NULL);
  IF (SELECT count(*) FROM assignment_issues WHERE day = '2026-06-06' AND assignments = 0) <> 1
    THEN RAISE EXCEPTION 'missing gap on absent day'; END IF;
  UPDATE shift_assignments SET effective_to = '2026-06-07' WHERE id = 1;
  IF (SELECT count(*) FROM assignment_issues WHERE day = '2026-06-07' AND assignments = 2) <> 1
    THEN RAISE EXCEPTION 'missing inclusive overlap'; END IF;
END $$;
ROLLBACK;
