# Sprint planner

Self-hosted, single-owner app for personal goals in 2-week sprints. Next.js 16, React 19, TypeScript 6 strict, Postgres 17, Drizzle, Better Auth, Tailwind 4.

## Commands

| Task                                                    | Command                                             |
| ------------------------------------------------------- | --------------------------------------------------- |
| All static checks                                       | `pnpm format:check && pnpm lint && pnpm typecheck`  |
| Unit tests                                              | `pnpm test:unit`                                    |
| Integration tests (Postgres on 54329, see CONTRIBUTING) | `pnpm test:integration`                             |
| Demo, then browser tests                                | `docker compose up --build --wait && pnpm test:e2e` |
| New migration                                           | `pnpm db:generate`                                  |

## Architecture

- `src/domain`: pure rules with no framework imports. They return `Result`, never throw.
- `src/db`: schema and migration code. `drizzle/0001_rules.sql` holds triggers Drizzle cannot express.
- `src/server`: auth, logging and `mutate`, the only way to write.
- `src/app`: pages call `requireOwner()` first. Every Server Action is an `ownerAction(...)`.
- `src/demo` and `*.demo.ts`: local login, compiled only when `APP_BUILD=demo`.

## Rules

- Claude proposes, the owner decides. Model output never writes to the board.
- The app enforces every limit, in the domain and again in the database.
- Every mutation has an idempotency key, an expected version and an audit event, in one transaction.
- `mutate` locks the `planner` row first. Never call an external service while holding it.
- Dates are `YYYY-MM-DD` strings in the owner's timezone. Never do sprint arithmetic in hours.
- Capacity: `planned * 100 <= (available - life admin) * 80`, in integer minutes.
- Never log or return raw database errors. They contain row values.
- Every refusal tells the owner why. No empty catch blocks.
- Every drag action also has a keyboard path and a "Move to" menu.
- Fictional data only in code, tests and screenshots.
- Never push to main, merge, deploy, or skip a test to make CI pass.
