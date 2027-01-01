import { restore } from '../src/db/recovery';

const { MIGRATION_DATABASE_URL, DATABASE_URL } = process.env;
const file = process.argv[2];
if (!MIGRATION_DATABASE_URL || !DATABASE_URL || !file) {
  console.error('Set MIGRATION_DATABASE_URL and DATABASE_URL to a new, empty database, then run:');
  console.error('pnpm db:restore <backup file>');
  process.exit(1);
}
await restore(MIGRATION_DATABASE_URL, DATABASE_URL, file);
console.log('Restored. Sign in again, because backups hold no sessions.');
