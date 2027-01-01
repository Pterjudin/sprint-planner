# Sprint planner

A self-hosted web app for running your own goals in 2-week sprints. One owner per install.

**Status: in development.** You can plan a sprint, commit it and work through it on the board. Brainstorming with Claude and closing a sprint are being built. See [ROADMAP.md](ROADMAP.md).

## What it does

- Plan up to three goals for two weeks, linked to your year, in a draft that changes nothing until you commit it.
- Move sticky notes by mouse, touch or keyboard, and add your own columns.
- Keep to limits the app enforces: three notes in Doing, and no more than 80% of your free time planned.
- Park ideas from any page, and keep small to-dos beside the board.

## Try the demo

You need Docker with Compose.

```sh
docker compose up --build
```

Open <http://localhost:3000> and choose **Open the demo**. It uses fictional data, needs no accounts and only accepts connections from your computer. To remove it and its data, run `docker compose down -v`.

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

The guide for Vercel and Neon arrives with v0.1.

## Your data

Goals, notes and history stay in your Postgres database. Nothing is sent to Anthropic today. When brainstorming arrives it will be optional, and this page will list exactly what is sent.

## Licence

[MIT](LICENSE)
