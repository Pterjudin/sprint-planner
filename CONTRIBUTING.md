# Contributing

## Set up

You need Node 22, pnpm, Docker and the PostgreSQL 17 client tools, which the backup tests run.

```sh
pnpm install
docker run -d --rm --name planner-test-db -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:54329:5432 postgres:17-alpine
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test:unit && pnpm test:integration
```

Browser tests start four copies of the demo, two for desktop and two for phone, and remove them afterwards:

```sh
pnpm exec playwright install chromium
pnpm test:e2e
```

In the demo, Claude's answers are scripted. Put `[timeout]`, `[overloaded]`, `[refused]`, `[truncated]`, `[invalid]`, `[rate_limited]`, `[unreachable]`, `[hostile]` or `[slow]` in a message to see that case.

## Rules

- Work on a branch and use [conventional commits](https://www.conventionalcommits.org).
- A bug fix starts with a failing test.
- Never skip, weaken or delete a test to make CI pass.
- Use fictional data everywhere.
- After changing `src/db/schema.ts`, run `pnpm db:generate` and commit the result. Migrations must work with the version that is already live.
- Record real design decisions in `docs/adr`.
