# Kalinaw HRIS

An HR system for Kalinaw Support Services, Inc., a made-up customer support company with 100 employees.
It covers people, attendance, leave, overtime, payroll, team chat, computer activity and goals.
The database holds about 2 million rows, from 1 June to 30 November 2026.

All people, companies and numbers in this project are made up.

## What is in this repo

| Folder | What it is |
|---|---|
| `api/` | Backend API. Node 22, TypeScript, Express and Prisma. Runs in Docker. |
| `web/` | Frontend. Next.js, TypeScript and Tailwind. Runs on your machine. |
| `db/` | Data files, the loader and the data check. |
| `docs/` | Data dictionary, payroll rules, metric definitions and architecture. |
| `docker-compose.yml` | Starts the database and the API. |

Read [ASSIGNMENT.md](ASSIGNMENT.md) for the task. To work on it, fork this repo and open pull requests into its `dev` branch, as [CONTRIBUTING.md](CONTRIBUTING.md) explains.

## What you need

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine with Compose v2). Start it before you begin.
- [Node.js 22](https://nodejs.org/) or newer. It comes with npm.
- Git.
- A terminal. On Windows, use PowerShell or Git Bash.

These ports must be free: `5433` (database), `4000` (API) and `3000` (web).

## Set up

Clone your fork first. Run every command from the repo's root folder unless a step says otherwise.

1. Create the API settings file and generate a personal information key once:

   ```sh
   if [ ! -e api/.env ]; then
     (umask 077; cp api/.env.example api/.env; printf '\nPII_ENCRYPTION_KEY=%s\nJWT_SECRET=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" >> api/.env)
   fi
   ```

2. Start the database and the API. The first run downloads and builds images, so it takes a few minutes.

   ```sh
   docker compose up -d --build
   ```

3. Check that the API is up. Open <http://localhost:4000/health> in a browser, or run:

   ```sh
   curl http://localhost:4000/health
   ```

   You should see `{"status":"ok","database":"ok"}`.

4. Load the data. This takes less than a minute.

   ```sh
   npm run db:load
   ```

5. Check the data. Every line should say `PASS`.

   ```sh
   npm run db:check
   ```

6. Start the web app:

   ```sh
   cd web
   cp .env.example .env.local
   npm install
   npm run dev
   ```

7. Open <http://localhost:3000> and sign in with a test account below.

## Test accounts

Every employee can sign in with their work email. All accounts use the same password: `Kalinaw2026!`

| Role | Email | What the role is for |
|---|---|---|
| Admin | `joanna.espiritu@kalinaw.test` | Runs the system |
| HR | `ferdinand.lim@kalinaw.test` | Sees everyone's records and pay |
| Team lead | `juan.flores@kalinaw.test` | Leads a team |
| Employee | `lea.bautista@kalinaw.test` | A customer care agent |

Accounts of people who have left the company cannot sign in.

## API

The API runs at <http://localhost:4000>. Send the token from `/auth/login` in an `Authorization: Bearer <token>` header.

| Method and path | What it does |
|---|---|
| `GET /health` | Shows whether the API and the database are up |
| `POST /auth/login` | Signs in. Body: `{ "email": "...", "password": "..." }`. Returns a token |
| `GET /auth/me` | The signed-in user |
| `GET /employees?search=` | Lists employees. `search` matches name, employee number or email |
| `GET /employees/:id` | One employee, with audited personal fields when the current role permits |
| `GET /employees/:id/activity?from=YYYY-MM-DD&to=YYYY-MM-DD` | Messages sent and idle minutes per day |
| `GET /payroll/preview?employeeId=&periodId=` | Pay for one employee and one pay period |

## Everyday commands

| Command | Where | What it does |
|---|---|---|
| `docker compose up -d` | root | Starts the database and the API |
| `docker compose down` | root | Stops them. Your data stays |
| `docker compose logs api` | root | Shows the API's log |
| `npm run db:load` | root | Loads all data again. It empties the tables first |
| `npm run db:check` | root | Checks the data |
| `npm install`, then `npm test` | `api/` or `web/` | Runs the tests |
| `npm run lint` and `npm run typecheck` | `api/` or `web/` | Runs the same checks as CI |

### Run the API outside Docker

You may want to run the API on your machine while you work on it.

1. Stop the API container: `docker compose stop api`
2. In `api/.env`, change `@db:5432` to `@localhost:5433`.
3. In `api/`, run `npm install`, then `npm run dev`.

### Connect to the database

Use any PostgreSQL client with host `localhost`, port `5433`, database `hris`, user `hris`, password `hris_password`.
Or run `docker compose exec db psql -U hris -d hris`.

## Documentation

- [Data dictionary](docs/data-dictionary.md): every table and column.
- [Payroll rules](docs/payroll-rules.md): how pay is calculated.
- [Metrics](docs/metrics.md): how each goal metric is measured.
- [Architecture](docs/architecture.md): how the parts fit together.
- [Contributing](CONTRIBUTING.md): branches, commits and pull requests.

## Personal information

The directory returns work profile fields. Employee detail includes full personal and emergency contact information for HR and for employees viewing their own record. Admins see masked fields for every employee. Team leads see masked fields for teams where `teams.lead_employee_id` identifies them as lead. Membership alone does not grant access. Other detail requests return the work profile. The employee directory does not expose salary.

The API refuses to start with a missing or malformed key. Keep `PII_ENCRYPTION_KEY` in an environment secret store or restricted local `api/.env`. Use the same 64-hex-character key for the API, migration and seed. Before upgrading an existing database, configure the key and an independent JWT secret, then restart with migrations enabled. The migration encrypts the existing fields and rewrites the affected tables. Historical backups, WAL and storage snapshots may still hold historical plaintext. Treat them as sensitive. Use a trusted database and TLS for remote database connections because pgcrypto decrypts server-side. Preserve the key across restarts and restore it with the database. Changing it independently of the ciphertext prevents reads.

The seed loader stages the synthetic CSV rows in temporary tables and persists ciphertext. Each successful detail response with sensitive fields records the viewer, subject and timestamp. Seed reload is destructive and resets the audit log along with the seeded users.

On a disposable encrypted seed, run `TEST_SEEDED_PII=1 npm test -- personal-info` from `api/` with the matching `DATABASE_URL` and `PII_ENCRYPTION_KEY` exported.

Start the API before reseeding. The loader compares the seed key fingerprint with the running API before clearing data. If they differ, check for an exported shell override and verify the original key before recreating the API. The employee detail route reads both team memberships, personal data and the audit write in one repeatable-read transaction.

## Time zone

The company is in the Philippines. Business dates use Philippine time (Asia/Manila, UTC+08:00).
The database stores timestamps with their time zone.
