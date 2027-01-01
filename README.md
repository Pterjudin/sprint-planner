# Sprint planner

A self-hosted web app for running your own goals in short sprints. One owner per install.

**Status: v0.1, not yet released.** See [ROADMAP.md](ROADMAP.md) for what comes later.

## What it does

- Plan a few goals for a sprint, linked to your year, in a draft that changes nothing until you commit it.
- Shape each sprint: its name, its start day, and a length of 1 to 4 weeks. Two weeks from a Monday is the default.
- Brainstorm with Claude if you want to. Claude only suggests, and you accept, edit or reject each item.
- Move sticky notes by mouse, touch or keyboard, and add your own columns.
- Keep to limits the app enforces. They start at three goals, three notes in Doing and 80% of your free time planned, and you can change them for each sprint.
- Close each sprint with a decision for every unfinished note, a short review, and one change that greets you when you plan the next one.
- Compare each past sprint with the plan you committed.
- Give a note its goal's colour or one you pick.
- Switch between light and dark mode. The app follows your device until you choose.
- Park ideas from any page, and keep small to-dos beside the board.

## Try the demo

You need Docker with Compose.

```sh
docker compose up --build
```

Open <http://localhost:3000> and choose **Open the demo**. It uses fictional data and scripted answers in place of Claude, needs no accounts and only accepts connections from your computer. To remove it and its data, run `docker compose down -v`.

## Run your own

You need Node 22, pnpm and Postgres 17.

1. Create a [GitHub OAuth app](https://github.com/settings/developers) with the callback `<APP_URL>/api/auth/callback/github`.
2. Copy `.env.example` to `.env` and fill it in. `OWNER_GITHUB_ID` is your numeric ID, from `gh api user --jq .id`. If it is empty, nobody can sign in.
3. Install, create the tables and start:

```sh
pnpm install
set -a && . ./.env && set +a
pnpm db:migrate
pnpm dev
```

Migrations use `MIGRATION_DATABASE_URL`. They create the limited role in `DATABASE_URL`, which is all the web app should ever be given.

### Turn on Claude

Brainstorming is optional. Create an API key in the [Claude Console](https://platform.claude.com), set `ANTHROPIC_API_KEY` and restart. You pay Anthropic for what you use.

- The planner stops at $1 per plan and $5 per calendar month. Before each message it sets aside the most that message could cost, and corrects it afterwards. If the real cost is unknown, for example after a lost connection, the full amount stays counted.
- The caps are the `session_cap_micros` and `month_cap_micros` columns of the `planner` table, in millionths of a dollar. There is no screen for them yet.
- Set a spend limit in the Claude Console as well. It protects you if the key is ever used elsewhere.
- `ANTHROPIC_MODEL` can be `claude-sonnet-5-6` (the default) or `claude-opus-5-6`. The planner blocks any model whose price it does not know. Prices are in `src/server/claude.ts`.

### Put it online

[Deploy to Vercel and Neon](docs/deploy-vercel.md) explains the free plans, releases and how to undo one.

## Your data

Goals, notes and history stay in your Postgres database. Without an API key, nothing is sent to Anthropic.

With a key, data is sent only when you press **Send to Claude** or **Ask again**:

- the messages in this plan's chat
- the draft: its dates, hours, goal limit, items and pending suggestions, including rejected items
- today's date
- your saved year goals with their reasons, your quarterly outcomes, and the goals of the planned sprint

Never sent: notes on your board or in your backlog (unless you add one to the draft), to-dos, parked ideas, history, or your GitHub account. Anthropic's own terms decide how long it keeps what it receives.

### Keep, move or erase it

These commands need the variables from your `.env` and the PostgreSQL 17 client tools.

| Command                  | What it does                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `pnpm db:backup`         | Saves everything except sign-in sessions to `~/sprint-planner-backups`, or to `BACKUP_DIR`    |
| `pnpm db:restore <file>` | Fills a new, empty database from a backup                                                     |
| `pnpm db:erase`          | Permanently deletes everything, history included. It asks you to type the database name first |

A backup holds your goals in plain form and only your user can read it. Keep it on an encrypted disk. Nothing makes backups for you.

**Settings** also has a JSON download of your work and its history. It is for reading or for other tools, and cannot be restored.

## Licence

[MIT](LICENSE)
