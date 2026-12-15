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
- Bash, OpenSSL and curl. On Windows use Git Bash for these commands. The shell syntax does not run in PowerShell.

These ports must be free: `5433` (database), `4000` (API) and `3000` (web).

## Local demo setup

Clone your fork first. Run every command from the repo's root folder unless a step says otherwise.

**Upgrading an existing database**

Back up the database and any encryption key. Keep the original Compose project name and volume. Skip step 1. Stop the old API before migrating. For the starter database, start only the database with the old configuration and run `docker compose exec db psql -U hris -d hris`. Enter `\password hris` and paste a fresh value from `openssl rand -hex 32` twice, then exit with `\q`. Changing the environment alone cannot change an existing database password.

Save that new password as `POSTGRES_PASSWORD` in the root `.env`. Generate independent values for `API_DB_PASSWORD` and `JWT_SECRET` with separate runs of `openssl rand -hex 32`. This invalidates old tokens. Restore the original `PII_ENCRYPTION_KEY` if personal records are encrypted.

Continue with steps 2 and 3. Skip step 4 because it clears existing records. If migration fails, inspect `docker compose logs migrate` and correct credentials before retrying. Keep the volume intact.

**Fresh installation**

1. Generate local secrets in the root `.env` once. Preserve the file while the database volume exists.

   ```sh
   if [ ! -e .env ]; then
     (umask 077; printf 'POSTGRES_PASSWORD=%s\nAPI_DB_PASSWORD=%s\nJWT_SECRET=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env)
   fi
   ```

2. Start the database and the API. The first run downloads and builds images, so it takes a few minutes.

   ```sh
   docker compose up -d --build --wait
   ```

3. Compose waits for PostgreSQL readiness, successful migrations and API health. Check the API. Open <http://localhost:4000/health> in a browser, or run:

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
   npm ci
   npm run dev
   ```

7. Open <http://localhost:3000> and sign in with a test account below.

## Local demo accounts only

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
| `GET /employees/:id` | One employee |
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
2. Copy `api/.env.example` to `api/.env`. Set `DATABASE_URL` to `postgresql://hris_api:<API_DB_PASSWORD>@localhost:5433/hris` and `JWT_SECRET` to the value in the root `.env`.
3. In `api/`, run `npm ci`, then `npm run dev`.

### Connect to the database

Use any PostgreSQL client with host `localhost`, port `5433`, database `hris`, user `hris`, password from the root `.env`.
Or run `docker compose exec db psql -U hris -d hris`.

## Container deployment

Use a dedicated PostgreSQL cluster. Supply independent `POSTGRES_PASSWORD`, `API_DB_PASSWORD` and `JWT_SECRET` values through deployment secrets at runtime. Generate each with `openssl rand -hex 32`. Keep environment files private and avoid printing resolved Compose configuration. Keep the API and database bound to loopback and put the public endpoint behind HTTPS.

Before allowing traffic, rotate any starter database password using the upgrade procedure above, replace the signing secret and verify old tokens fail. Never run the demo loader on a server. Remove or disable every demo account, including Admin, or reset each password to a unique secret. Confirm demo sign-in fails.

After database readiness the migration container runs Prisma as database owner `hris` and provisions `hris_api` with limited grants. Reserve that role for this deployment. The API starts only after both steps succeed. To rotate its password, stop the API, change `API_DB_PASSWORD` and repeat step 2. Both Node containers run as the non-root OS user. Only the migration image needs the Prisma CLI, provisioning script and migrations.

With issue #5, require `PII_ENCRYPTION_KEY` in the root environment before migration or seeding. Generate 32 random bytes in hex for new data only. Preserve the original key on upgrade. Both migrate and api receive it. This setting is optional on the standalone Docker branch.

## Documentation

- [Data dictionary](docs/data-dictionary.md): every table and column.
- [Payroll rules](docs/payroll-rules.md): how pay is calculated.
- [Metrics](docs/metrics.md): how each goal metric is measured.
- [Architecture](docs/architecture.md): how the parts fit together.
- [Contributing](CONTRIBUTING.md): branches, commits and pull requests.

## Time zone

The company is in the Philippines. Business dates use Philippine time (Asia/Manila, UTC+08:00).
The database stores timestamps with their time zone.
