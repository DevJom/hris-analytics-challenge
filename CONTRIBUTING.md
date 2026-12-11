# Contributing

## Branches

- `main` is the main branch. Keep it working.
- Make one branch per issue. Name it after the issue, for example `issue-1-pay-summary`.
- Start each branch from the latest `main`.

## Commits

- Make small commits that each do one thing.
- Write the message in the present tense, for example `Add pay summary endpoint`.
- Do not commit secrets, `.env` files or generated files.

## Pull requests

- Open one pull request per issue, into `main`.
- Link the issue by full URL.
- Fill in every section of the pull request template.
- Make sure CI passes.
- Add screenshots for any change you can see in the browser.
- Update the docs in `docs/` and the README when you change how something works.

## Before you push

Run these in `api/` and in `web/`:

```sh
npm run lint
npm run typecheck
npm test
```

## Tests

- Add tests for new logic, especially anything about money or dates.
- API tests are in `api/test/`. Web tests are in `web/test/`.

## Database changes

- Change `api/prisma/schema.prisma`.
- Point `api/.env` at `localhost:5433`, as in the README section "Run the API outside Docker".
- In `api/`, run `npx prisma migrate dev --name <short-name>` to make a migration.
- Commit the new folder in `api/prisma/migrations/`.
- The API applies migrations when it starts.
