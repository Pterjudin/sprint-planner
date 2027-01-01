# Sprint planner

Self-hosted, single-owner app for personal goals in sprints. Next.js 16, React 19, TypeScript 6 strict, Postgres 17, Drizzle, Better Auth, Tailwind 4.

## Commands

| Task                                                    | Command                                            |
| ------------------------------------------------------- | -------------------------------------------------- |
| All static checks                                       | `pnpm format:check && pnpm lint && pnpm typecheck` |
| Unit tests                                              | `pnpm test:unit`                                   |
| Integration tests (Postgres on 54329, see CONTRIBUTING) | `pnpm test:integration`                            |
| Browser tests, desktop and phone in parallel            | `pnpm test:e2e`                                    |
| Backup, restore, erase (owner role)                     | `pnpm db:backup`, `db:restore`, `db:erase`         |
| Demo on port 3000                                       | `docker compose up --build`                        |
| New migration                                           | `pnpm db:generate`                                 |

## Architecture

- `src/domain`: pure rules with no framework imports. They return `Result`, never throw.
- `src/db`: schema and migration code. `drizzle/0001_rules.sql` holds triggers Drizzle cannot express.
- `src/server`: auth, logging and `mutate`, the only way to write.
- `src/server/{board,close,lists,planning}.ts`: one function per change. `views.ts` holds every read.
- `src/server/brainstorm.ts`: one turn with Claude. Reserve and save, call, then settle. `claude.ts` is the only file that calls Anthropic, and `claude-prompt.ts` defines all that is sent.
- `src/domain/proposal.ts`: how Claude's answer joins a draft.
- `src/db/recovery.ts`: backup, restore and erase. `src/server/export.ts`: the JSON export. A new table must be added to one of its lists.
- `src/app`: pages call `requireOwner()` first, then stream inside `Suspense`. `actions.ts` lists every Server Action.
- `src/app/ui/changes.tsx`: `useChanges().run` is the only way the browser saves. It handles retries, conflicts and offline.
- `src/demo` and `*.demo.ts`: local login and scripted Claude answers, compiled only when `APP_BUILD=demo`.

## Rules

- Claude proposes, the owner decides. Model output never writes to the board.
- The app enforces every limit, in the domain and again in the database.
- Every mutation has an idempotency key, an expected version and an audit event, in one transaction.
- `mutate` locks the `planner` row first. Never call an external service while holding it.
- Claude's items arrive undecided. A change to an item the owner accepted or edited is a suggestion beside it.
- Use an answer whole or not at all. Unknown cost keeps its reservation. A model without a price is blocked.
- Tests and CI never call the real API. Ask the owner before any paid call.
- When `Turn` in `claude-prompt.ts` changes, update "What is sent" in the README and `chat.tsx`.
- Dates are `YYYY-MM-DD` strings in the owner's timezone. Never do sprint arithmetic in hours.
- Length, start day, name and limits belong to each sprint. Never assume 14 days, a Monday, or a limit of 3. Defaults are in `SPRINT_DEFAULTS`.
- Closing sets the sprint's status last. Triggers refuse every change to a closed sprint.
- A limit can never drop below what the sprint already holds.
- Capacity: `planned * 100 <= (available - life admin) * planned percent`, in integer minutes.
- A note's `version` covers the note and its placement. Any change to either bumps it.
- Colours come from the theme tokens in `globals.css`, which hold a light and a dark value. Sticky notes look the same in both.
- During a drag dnd-kit animates notes. `Glide` animates every other move.
- No inline `style` in server-rendered markup. The CSP blocks it.
- Never log or return raw database errors. They contain row values.
- Every refusal tells the owner why. No empty catch blocks.
- Every drag action also has a keyboard path and a "Move to" menu.
- Fictional data only in code, tests and screenshots.
- Never push to main, merge, deploy, or skip a test to make CI pass.
