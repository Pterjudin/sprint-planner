import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const APPEND_ONLY = ['audit_events', 'draft_versions', 'sprint_commits'];
// The app archives its own records. Only auth and counters are ever deleted.
const DELETABLE = [
  'auth_user',
  'auth_session',
  'auth_account',
  'auth_verification',
  'auth_rate_limit',
  'rate_limits',
];

/** Runs migrations as the owning role, then gives the app role only what it needs. */
export async function migrateDatabase(ownerUrl: string, appUrl: string) {
  const app = new URL(appUrl);
  const role = decodeURIComponent(app.username);
  const password = decodeURIComponent(app.password);
  if (!role || !password) throw new Error('DATABASE_URL needs a username and a password.');

  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    const { rows } = await client.query<{ owner: string }>('select current_user as owner');
    if (rows[0]?.owner === role) {
      throw new Error('DATABASE_URL and MIGRATION_DATABASE_URL must use different roles.');
    }
    await migrate(drizzle(client), { migrationsFolder: 'drizzle' });

    const name = client.escapeIdentifier(role);
    const secret = client.escapeLiteral(password);
    await client.query('begin');
    const existing = await client.query('select 1 from pg_roles where rolname = $1', [role]);
    await client.query(
      `${existing.rowCount ? 'alter' : 'create'} role ${name} login password ${secret}`,
    );
    await client.query(`
      revoke all on all tables in schema public from ${name};
      revoke create on schema public from public;
      grant usage on schema public to ${name};
      grant select, insert, update on all tables in schema public to ${name};
      grant usage on all sequences in schema public to ${name};
      revoke update on ${APPEND_ONLY.join(', ')} from ${name};
      grant delete on ${DELETABLE.join(', ')} to ${name};
    `);
    await client.query('commit');
  } finally {
    await client.end();
  }
}
