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

**Upgrading an existing database**

Back up the database first. Keep its original Compose project name and volume. Skip step 1. In the root `.env`, set `POSTGRES_PASSWORD` to the current password for the `hris` role. Preserve the existing `JWT_SECRET` or generate one with `openssl rand -hex 32` if none exists. If personal records are encrypted, restore the original `PII_ENCRYPTION_KEY` as well. Changing the environment alone cannot rotate database credentials.

Continue with steps 2 and 3. Skip the seed reload in step 4 because it clears existing records. If migrations report a password mismatch, correct the credentials and rerun step 2 without removing the volume.

**Fresh installation**

1. Generate local secrets in the root `.env` once. Preserve the file while the database volume exists.

   ```sh
   if [ ! -e .env ]; then
     (umask 077; printf 'POSTGRES_PASSWORD=%s\nJWT_SECRET=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env)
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
2. Copy `api/.env.example` to `api/.env`. Set `DATABASE_URL` to `postgresql://hris:<POSTGRES_PASSWORD>@localhost:5433/hris` and `JWT_SECRET` to the value in the root `.env`.
3. In `api/`, run `npm ci`, then `npm run dev`.

### Connect to the database

Use any PostgreSQL client with host `localhost`, port `5433`, database `hris`, user `hris`, password from the root `.env`.
Or run `docker compose exec db psql -U hris -d hris`.

## Container deployment

Supply `POSTGRES_PASSWORD` and `JWT_SECRET` through deployment secrets or an untracked Compose environment file. Use a URL-safe database password, such as the generated hex value above. Compose injects credentials at runtime. Keep the database and API on the loopback interface and place any public web endpoint behind HTTPS. PostgreSQL initializes its password on an empty volume; to rotate an existing password, update the database role and deployment secret together.

The migration service runs once as the unprivileged Node user after the database is healthy. The API starts only after it exits successfully. The API runtime contains compiled code and production dependencies. The separate migration target carries the Prisma CLI and migration files.

When combining this setup with issue #5, supply the existing 64-hex-character PII_ENCRYPTION_KEY in the root Compose environment. Both migrate and api receive it. Keep the same key in api/.env for the seed loader. This setting is optional on the standalone Docker branch.

## Documentation

- [Data dictionary](docs/data-dictionary.md): every table and column.
- [Payroll rules](docs/payroll-rules.md): how pay is calculated.
- [Metrics](docs/metrics.md): how each goal metric is measured.
- [Architecture](docs/architecture.md): how the parts fit together.
- [Contributing](CONTRIBUTING.md): branches, commits and pull requests.

## Time zone

The company is in the Philippines. Business dates use Philippine time (Asia/Manila, UTC+08:00).
The database stores timestamps with their time zone.
