import { spawn } from 'node:child_process';
import { chmod, mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { migrateDatabase } from './migrate';

/** Sign-in sessions and counters. A backup must not let its holder sign in. */
export const NOT_BACKED_UP = [
  'auth_session',
  'auth_verification',
  'auth_rate_limit',
  'rate_limits',
];
const APPEND_ONLY = ['audit_events', 'draft_versions', 'sprint_commits'];

/** In the environment, because every user of a computer can read command arguments. */
function connection(databaseUrl: string) {
  const url = new URL(databaseUrl);
  if (url.hostname.includes('-pooler')) {
    throw new Error('Use the direct database address. This one goes through a pooler.');
  }
  const database = decodeURIComponent(url.pathname.slice(1));
  const sslmode = url.searchParams.get('sslmode');
  const encrypted = sslmode !== null && sslmode !== 'disable';
  const binding = url.searchParams.get('channel_binding');
  return {
    database,
    env: {
      ...process.env,
      PGHOST: url.hostname,
      PGPORT: url.port || '5432',
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGDATABASE: database,
      // "require" alone would accept any certificate. The app's own driver checks it, so this does too.
      ...(encrypted && { PGSSLMODE: 'verify-full', PGSSLROOTCERT: 'system' }),
      ...(binding && { PGCHANNELBINDING: binding }),
    },
  };
}

const command = (name: string, args: string[], env: NodeJS.ProcessEnv) =>
  new Promise<string>((resolve, reject) => {
    const child = spawn(name, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let problem = '';
    child.stdout.on('data', (chunk) => (out += String(chunk)));
    child.stderr.on('data', (chunk) => (problem += String(chunk)));
    child.on('error', (error: NodeJS.ErrnoException) =>
      reject(
        error.code === 'ENOENT'
          ? new Error(`${name} is missing. Install the PostgreSQL 17 client tools.`)
          : error,
      ),
    );
    child.on('close', (code) =>
      code === 0 ? resolve(out) : reject(new Error(`${name} failed.\n${problem.trim()}`)),
    );
  });

async function connected<T>(databaseUrl: string, work: (client: pg.Client) => Promise<T>) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Writes one file that only this user can read, and returns its path. */
export async function backUp(ownerUrl: string, folder: string, now = new Date()) {
  const fromProject = path.relative(process.cwd(), path.resolve(folder));
  if (!fromProject.startsWith('..') && !path.isAbsolute(fromProject)) {
    throw new Error('Choose a folder outside the project, so a backup is never committed.');
  }
  const { env } = connection(ownerUrl);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const file = path.join(folder, `planner-${now.toISOString().replace(/[:.]/g, '-')}.dump`);
  const partial = `${file}.partial`;
  const umask = process.umask(0o077);
  try {
    await command(
      'pg_dump',
      [
        '--format=custom',
        '--no-owner',
        '--no-privileges',
        ...NOT_BACKED_UP.map((table) => `--exclude-table-data=public.${table}`),
        `--file=${partial}`,
      ],
      env,
    );
    await command('pg_restore', ['--list', partial], env);
    await chmod(partial, 0o600);
    await rename(partial, file);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  } finally {
    process.umask(umask);
  }
  return file;
}

/** Fills an empty database, then brings its tables and the app's access up to date. */
export async function restore(ownerUrl: string, appUrl: string, file: string) {
  const { env, database } = connection(ownerUrl);
  const tables = await connected(ownerUrl, (client) =>
    client.query(
      `select 1 from pg_tables where schemaname not in ('pg_catalog', 'information_schema') limit 1`,
    ),
  );
  if (tables.rowCount) {
    throw new Error(`"${database}" is not empty. Restore into a new database, then switch to it.`);
  }
  await command(
    'pg_restore',
    [
      '--no-owner',
      '--no-privileges',
      '--single-transaction',
      '--exit-on-error',
      `--dbname=${database}`,
      file,
    ],
    env,
  );
  await migrateDatabase(ownerUrl, appUrl);
}

/** What an erase would delete, so the owner can see that this is the right database. */
export const describeContents = (ownerUrl: string) =>
  connected(ownerUrl, async (client) => {
    const { rows } = await client.query<{
      database: string;
      sprints: number;
      notes: number;
      events: number;
    }>(
      `select current_database() as database, (select count(*)::int from sprints) as sprints,
         (select count(*)::int from notes) as notes,
         (select count(*)::int from audit_events) as events`,
    );
    const [contents] = rows;
    if (!contents) throw new Error('The database did not answer.');
    return contents;
  });

/** The one exception to append-only history. Leaves the planner as a new install has it. */
export const eraseEverything = (ownerUrl: string) =>
  connected(ownerUrl, async (client) => {
    const triggers = (state: 'disable' | 'enable') =>
      APPEND_ONLY.map((table) => `alter table ${table} ${state} trigger user;`).join('\n');
    try {
      await client.query('begin');
      await client.query(`set local lock_timeout = '10s'`);
      await client.query(triggers('disable'));
      const { rows } = await client.query<{ name: string }>(
        `select quote_ident(tablename) as name from pg_tables where schemaname = 'public'`,
      );
      await client.query(`truncate ${rows.map(({ name }) => name).join(', ')} restart identity`);
      await client.query(`
        insert into planner (id) values (1);
        insert into board_columns (kind, name, position) values
          ('this_sprint', 'This Sprint', 0), ('doing', 'Doing', 1000), ('done', 'Done', 1000000);
      `);
      await client.query(triggers('enable'));
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  });
