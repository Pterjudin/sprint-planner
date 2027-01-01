import { migrateDatabase } from '../src/db/migrate';

const { MIGRATION_DATABASE_URL, DATABASE_URL } = process.env;
if (!MIGRATION_DATABASE_URL || !DATABASE_URL) {
  console.error('Set MIGRATION_DATABASE_URL and DATABASE_URL.');
  process.exit(1);
}
await migrateDatabase(MIGRATION_DATABASE_URL, DATABASE_URL);
console.log('Migrations applied.');
