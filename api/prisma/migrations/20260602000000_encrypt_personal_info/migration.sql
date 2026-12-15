BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE employee_personal_info ADD COLUMN ciphertext bytea;
ALTER TABLE emergency_contacts ADD COLUMN ciphertext bytea;

DO $$
DECLARE
  secret text := current_setting('hris.pii_key', true);
BEGIN
  IF EXISTS (SELECT FROM employee_personal_info) OR EXISTS (SELECT FROM emergency_contacts) THEN
    IF secret IS NULL OR secret !~ '^[0-9a-fA-F]{64}$' THEN
      RAISE EXCEPTION 'Set PII_ENCRYPTION_KEY for migration of existing personal data';
    END IF;

    UPDATE employee_personal_info AS p SET ciphertext =
      pgp_sym_encrypt((to_jsonb(p) - 'employee_id' - 'ciphertext')::text, secret, 'cipher-algo=aes256');
    UPDATE emergency_contacts AS c SET ciphertext =
      pgp_sym_encrypt((to_jsonb(c) - 'id' - 'employee_id' - 'ciphertext')::text, secret, 'cipher-algo=aes256');
  END IF;
END $$;

ALTER TABLE employee_personal_info
  ALTER COLUMN ciphertext SET NOT NULL,
  DROP COLUMN birth_date, DROP COLUMN sex, DROP COLUMN civil_status,
  DROP COLUMN mobile_number, DROP COLUMN personal_email, DROP COLUMN home_address,
  DROP COLUMN sss_number, DROP COLUMN philhealth_number, DROP COLUMN pagibig_number,
  DROP COLUMN tin, DROP COLUMN bank_name, DROP COLUMN bank_account_number;
ALTER TABLE emergency_contacts ALTER COLUMN ciphertext SET NOT NULL,
  DROP COLUMN name, DROP COLUMN relationship, DROP COLUMN mobile_number;

-- Rewrite the live heaps to discard old tuple versions and dropped-column storage.
CLUSTER employee_personal_info USING employee_personal_info_pkey;
CLUSTER emergency_contacts USING emergency_contacts_pkey;


CREATE TABLE personal_info_views (
  id serial PRIMARY KEY,
  viewer_user_id integer NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  subject_employee_id integer NOT NULL REFERENCES employees(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  viewed_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX personal_info_views_subject_employee_id_viewed_at_idx ON personal_info_views(subject_employee_id, viewed_at);
COMMIT;
