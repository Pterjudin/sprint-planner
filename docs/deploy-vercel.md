# Deploy to Vercel and Neon

This puts the web app on Vercel and the database on Neon, both in London, on their free plans. Plan for about an hour. Limits and screens below were checked in Vercel's and Neon's documentation on 1 January 2027.

Vercel's free plan (Hobby) is for personal, non-commercial use.

You need Node 22, pnpm, the PostgreSQL client tools (`pg_dump`, the same version as the database or newer), the [Vercel CLI](https://vercel.com/docs/cli) and accounts on GitHub, Neon and Vercel. Turn on two-factor sign-in for all three.

## 1. Create the database

1. In Neon, create a project with **Postgres 17** in **AWS Europe West 2 (London)**.
2. Open **Connect** and copy the **direct** address, with connection pooling off. This is `MIGRATION_DATABASE_URL`. It owns the database, so it never goes to Vercel.
3. Make a password for the web app's own role: `openssl rand -hex 24`.
4. Build `DATABASE_URL` from the **pooled** address, whose host contains `-pooler`. Replace the user with `planner_app` and the password with the new one.

You can also create the database with Vercel's Neon integration. It gives you Postgres 18, which passes the same integration tests, but CI runs them on 17 only. Use `--no-connect`, because connecting puts the owner's address in your Vercel variables:

```sh
vercel integration add neon --name sprint-planner-db --billing-plan free_v3 \
  --meta region=lhr1 --meta auth=false --no-connect
```

If you choose another region, change `regions` in `vercel.json` to the Vercel region nearest to it. A page makes several database queries, so distance between the two shows.

## 2. Choose the address and create the GitHub sign-in

1. Run `vercel link` in this folder and create a project. Do not connect it to your Git repository.
2. In the project's **Domains**, note the production address, for example `https://your-planner.vercel.app`. This is `APP_URL`.
3. Create a [GitHub OAuth app](https://github.com/settings/developers) with the callback `<APP_URL>/api/auth/callback/github`.

## 3. Set the variables

Save these in a file outside this folder that only you can read, for example `~/.config/sprint-planner/production.env` with permissions `600`. You need it for migrations and backups.

| Variable                 | Vercel, Production only | Your computer | Value                                          |
| ------------------------ | ----------------------- | ------------- | ---------------------------------------------- |
| `DATABASE_URL`           | Yes, sensitive          | Yes           | Pooled address, `planner_app` role             |
| `MIGRATION_DATABASE_URL` | **Never**               | Yes           | Direct address, owner role                     |
| `APP_URL`                | Yes                     |               | The production address, with `https`           |
| `BETTER_AUTH_SECRET`     | Yes, sensitive          |               | `openssl rand -base64 32`                      |
| `GITHUB_CLIENT_ID`       | Yes                     |               | From the OAuth app                             |
| `GITHUB_CLIENT_SECRET`   | Yes, sensitive          |               | From the OAuth app                             |
| `OWNER_GITHUB_ID`        | Yes                     |               | `gh api user --jq .id`. Empty means no sign-in |
| `ANTHROPIC_API_KEY`      | Optional, sensitive     |               | From the Claude Console                        |
| `ANTHROPIC_MODEL`        | Optional                |               | `claude-sonnet-5-6` by default                 |

Add each one with `vercel env add NAME production`. Give the **Preview** and **Development** environments nothing. Without variables a preview cannot start, so it can never reach your real data.

## 4. Release

Every release, the first included, is the same four steps on an up-to-date `main` whose CI is green. Nothing migrates the database by itself: not a build, not the app starting.

```sh
set -a && . ~/.config/sprint-planner/production.env && set +a
pnpm install --frozen-lockfile
pnpm db:backup       # skip on the first release, when there is nothing to save
pnpm db:migrate
vercel deploy --prod
```

`vercel.json` turns off deployments from Git, so a merge alone never publishes anything.

Then check, in this order:

1. The address opens the sign-in page, and a private window cannot get further.
2. You can sign in with GitHub.
3. Add a to-do, reload, and it is still there. This proves that the `planner_app` role works through the pooler.
4. In **Settings**, set your timezone.
5. Run `pnpm db:backup`, then practise a restore as described below. A backup you have never restored is only a hope.

## 5. Undo a release

Migrations always work with the version before them, so you can put the old app back without touching the database.

```sh
vercel rollback
```

On Hobby you can go back to the previous production deployment only. After a rollback, Vercel stops giving your address to new deployments. When the fix is ready, deploy it and run `vercel promote <deployment address>`.

If a release damaged data, stop using the app and choose one:

- **A mistake in the last 6 hours:** Neon can restore the branch to an earlier moment. Everything after that moment is lost.
- **Anything older:** restore a backup into a new database, as below.

## Backup and restore

`pnpm db:backup` writes one file to `~/sprint-planner-backups`, or to `BACKUP_DIR`. Only your user can read it, but it is not encrypted, so keep it on an encrypted disk. It holds everything except sign-in sessions. Nothing runs it for you: do it before each release and after each planning session.

To restore:

1. In Neon, create a new, empty database in the same project.
2. Point both variables at the new database, then run `pnpm db:restore <backup file>`. It refuses a database that already holds anything.
3. Change `DATABASE_URL` in Vercel, run `vercel deploy --prod`, and sign in again.

## Erase everything

`pnpm db:erase` permanently deletes all data, history included, after you type the database name. It cannot reach your backup files, exports, Neon's own history or messages already sent to Anthropic, and it lists them when it finishes.

## Limits of the free plans

| Limit                        | Free amount                                     | If you pass it                          |
| ---------------------------- | ----------------------------------------------- | --------------------------------------- |
| Vercel function time         | 300 s for one request                           | The planner needs at most 180 s         |
| Vercel active CPU            | 4 hours a month                                 | The project can pause for up to 30 days |
| Vercel requests and transfer | 1 million and 100 GB a month                    | The same                                |
| Vercel logs                  | 1 hour                                          | Older logs are gone                     |
| Neon storage                 | 1 GB                                            | Writes fail                             |
| Neon compute                 | 100 CU-hours a month                            | The database sleeps until next month    |
| Neon transfer                | 5 GB a month                                    | The same                                |
| Neon history                 | 6 hours                                         | Only your backups go further back       |
| Neon sleep                   | After 5 idle minutes. This cannot be turned off | The first page then takes a bit longer  |

One person planning sprints stays far below these. Plans change, so check [Vercel](https://vercel.com/docs/plans/hobby) and [Neon](https://neon.com/docs/introduction/plans) before relying on them.
