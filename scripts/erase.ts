import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { describeContents, eraseEverything } from '../src/db/recovery';

const { MIGRATION_DATABASE_URL } = process.env;
if (!MIGRATION_DATABASE_URL) {
  console.error('Set MIGRATION_DATABASE_URL.');
  process.exit(1);
}
const { values } = parseArgs({ options: { confirm: { type: 'string' } } });
const { database, sprints, notes, events } = await describeContents(MIGRATION_DATABASE_URL);
const host = new URL(MIGRATION_DATABASE_URL).hostname;
console.log(`This permanently erases "${database}" on ${host}:`);
console.log(`${sprints} sprints, ${notes} notes, ${events} history events, and everything else.`);

let typed = values.confirm;
if (typed === undefined) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  typed = await terminal.question('Type the database name to erase it: ');
  terminal.close();
}
if (typed !== database) {
  console.error('That is not the database name. Nothing was erased.');
  process.exit(1);
}
await eraseEverything(MIGRATION_DATABASE_URL);
console.log(`Erased. These copies are out of reach of this command. Delete them yourself:
- Backup files. By default they are in ~/sprint-planner-backups.
- JSON exports in your downloads.
- Your database host's own history. On Neon, delete the project, or wait for its restore window.
- Messages sent to Anthropic, which follow the retention rules of your Anthropic account.
- Your web host's logs. They hold no goals or notes.`);
