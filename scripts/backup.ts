import { homedir } from 'node:os';
import path from 'node:path';
import { backUp } from '../src/db/recovery';

const { MIGRATION_DATABASE_URL, BACKUP_DIR } = process.env;
if (!MIGRATION_DATABASE_URL) {
  console.error('Set MIGRATION_DATABASE_URL.');
  process.exit(1);
}
const folder = BACKUP_DIR || path.join(homedir(), 'sprint-planner-backups');
const file = await backUp(MIGRATION_DATABASE_URL, folder);
console.log(`Saved ${file}`);
console.log('It holds your goals in plain form. Keep it on an encrypted disk.');
