import 'server-only';
import { attachDatabasePool } from '@vercel/functions';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '@/server/env';
import { describeError, log } from '@/server/log';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export const connect = (pool: pg.Pool): Database => drizzle(pool, { schema });

let database: Database | undefined;

export function db(): Database {
  if (!database) {
    const pool = new pg.Pool({
      connectionString: env().DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 5_000,
      connectionTimeoutMillis: 10_000,
    });
    // Managed Postgres closes idle connections when it sleeps. Unhandled, that ends the process.
    pool.on('error', (error) => log('warn', 'idle_connection_lost', describeError(error)));
    attachDatabasePool(pool);
    database = connect(pool);
  }
  return database;
}
