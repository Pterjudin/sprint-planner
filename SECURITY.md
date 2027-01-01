# Security

Please report problems privately through [GitHub security advisories](https://github.com/Pterjudin/sprint-planner/security/advisories/new), not in an issue. Only the latest version is supported.

## What the app protects

- Only one GitHub account can sign in, matched by its numeric ID. This is checked at sign-in, when a session is created and on every request.
- The web app uses a database role that cannot edit history, delete planner records or change tables.
- Backups leave out sign-in sessions, and only your user can read the files. They are not encrypted.
- Only the migration password can erase history. The web app never has it.
- Logs hold request IDs, action names and error codes. They never hold goal text, chat or secrets.

## What it cannot protect

Someone with the migration password, your server, or your GitHub, Vercel, Neon or Anthropic account can read or change everything. Use two-factor sign-in on each.
