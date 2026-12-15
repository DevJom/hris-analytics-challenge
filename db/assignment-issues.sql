-- Validate every employed date in the reporting window, including rest days
-- and absences. Overnight shifts belong to shift_date, never the clock-out date.
CREATE TEMP VIEW assignment_issues AS
WITH windows AS (
  SELECT start_date AS first_day, end_date AS last_day FROM pay_periods
  UNION ALL SELECT month, (month + interval '1 month')::date - 1 FROM goals
  UNION ALL SELECT shift_date, shift_date FROM attendance_logs
), bounds AS (
  SELECT min(first_day) AS first_day, max(last_day) AS last_day FROM windows
), days AS (
  SELECT e.id, b.first_day + n AS day
  FROM employees e CROSS JOIN bounds b
  CROSS JOIN LATERAL generate_series(
    greatest(e.hire_date, b.first_day) - b.first_day,
    least(e.end_date, b.last_day) - b.first_day
  ) n
)
SELECT d.id AS employee_id, d.day, count(a.id) AS assignments
FROM days d LEFT JOIN shift_assignments a ON a.employee_id = d.id
  AND d.day BETWEEN a.effective_from AND coalesce(a.effective_to, 'infinity')
GROUP BY d.id, d.day HAVING count(a.id) <> 1;
