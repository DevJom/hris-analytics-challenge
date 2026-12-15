BEGIN;
CREATE TEMP TABLE source_personal (
  employee_id int, birth_date date, sex text, civil_status text, mobile_number text,
  personal_email text, home_address text, sss_number text, philhealth_number text,
  pagibig_number text, tin text, bank_name text, bank_account_number text
) ON COMMIT DROP;
CREATE TEMP TABLE source_contacts (
  id int, employee_id int, name text, relationship text, mobile_number text
) ON COMMIT DROP;
\copy source_personal FROM PROGRAM 'gzip -dc /seed/data/employee_personal_info.csv.gz' WITH (FORMAT csv, HEADER true)
\copy source_contacts FROM PROGRAM 'gzip -dc /seed/data/emergency_contacts.csv.gz' WITH (FORMAT csv, HEADER true)
INSERT INTO employee_personal_info (employee_id, ciphertext)
SELECT employee_id, pgp_sym_encrypt((to_jsonb(p) - 'employee_id')::text, current_setting('hris.pii_key'), 'cipher-algo=aes256')
FROM source_personal p;
INSERT INTO emergency_contacts (id, employee_id, ciphertext)
SELECT id, employee_id, pgp_sym_encrypt((to_jsonb(c) - 'employee_id' - 'id')::text, current_setting('hris.pii_key'), 'cipher-algo=aes256')
FROM source_contacts c;
COMMIT;
