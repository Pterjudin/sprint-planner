import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { connect, type Database } from '@/db/client';
import { migrateDatabase } from '@/db/migrate';

const ADMIN_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:54329/postgres';

export type TestDatabase = {
  app: Database;
  appPool: pg.Pool;
  owner: pg.Pool;
  appUrl: string;
  ownerUrl: string;
  drop: () => Promise<void>;
};

export function openPool(connectionString: string, max: number) {
  const pool = new pg.Pool({ connectionString, max });
  pool.on('error', (error: Error & { code?: string }) => {
    // `drop database … with (force)` can outrun a closing socket.
    if (error.code !== '57P01') throw error;
  });
  return pool;
}

/** A real database per test file, built by the same migration code as production. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `planner_test_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`create database ${name}`);

  const ownerUrl = new URL(ADMIN_URL);
  ownerUrl.pathname = `/${name}`;
  const appUrl = new URL(ownerUrl);
  appUrl.username = `${name}_app`;
  appUrl.password = randomBytes(12).toString('hex');
  await migrateDatabase(ownerUrl.href, appUrl.href);

  const owner = openPool(ownerUrl.href, 4);
  const appPool = openPool(appUrl.href, 12);
  return {
    app: connect(appPool),
    appPool,
    owner,
    appUrl: appUrl.href,
    ownerUrl: ownerUrl.href,
    drop: async () => {
      await appPool.end();
      await owner.end();
      await admin.query(`drop database ${name} with (force)`);
      await admin.query(`drop role ${appUrl.username}`);
      await admin.end();
    },
  };
}

export async function errorOf(query: Promise<unknown>) {
  try {
    await query;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
  return 'no error';
}
