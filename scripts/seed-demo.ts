import pg from 'pg';
import { addDemoData } from './demo-data';

const ownerId = process.env.OWNER_GITHUB_ID;
if (!ownerId) throw new Error('Set OWNER_GITHUB_ID to the demo owner.');

const client = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
await client.connect();
try {
  const { rows } = await client.query<{ used: boolean }>(
    `select not (select is_demo from planner)
       and (exists (select 1 from audit_events) or exists (select 1 from auth_user)) as used`,
  );
  if (rows[0]?.used) throw new Error('This database holds real data, so it cannot become a demo.');
  await client.query('begin');
  await client.query('update planner set is_demo = true');
  await client.query(
    `insert into auth_user (id, name, email, email_verified)
     values ('demo-owner', 'Demo owner', 'demo@example.com', true) on conflict do nothing`,
  );
  await client.query(
    `insert into auth_account (id, account_id, provider_id, user_id)
     values ('demo-account', $1, 'github', 'demo-owner') on conflict do nothing`,
    [ownerId],
  );
  const sprints = await client.query('select 1 from sprints limit 1');
  if (sprints.rowCount === 0) await addDemoData(client);
  await client.query('commit');
  console.log('Demo database ready.');
} finally {
  await client.end();
}
