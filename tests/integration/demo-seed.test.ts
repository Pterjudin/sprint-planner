import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createTestDatabase, type TestDatabase } from './setup';

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.drop());

const seed = () =>
  promisify(execFile)('pnpm', ['exec', 'tsx', 'scripts/seed-demo.ts'], {
    env: { ...process.env, MIGRATION_DATABASE_URL: database.ownerUrl, OWNER_GITHUB_ID: '1' },
  });
const isDemo = async () =>
  (await database.owner.query<{ is_demo: boolean }>('select is_demo from planner')).rows[0]
    ?.is_demo;

test('a planner someone has signed in to can never become a demo', async () => {
  await database.owner.query(
    `insert into auth_user (id, name, email, email_verified) values ('a', 'A', 'a@example.com', true)`,
  );
  await expect(seed()).rejects.toThrow('cannot become a demo');
  expect(await isDemo()).toBe(false);
});

test('an empty planner becomes a demo, and seeding again is harmless', async () => {
  await database.owner.query('delete from auth_user');
  await seed();
  await seed();
  expect(await isDemo()).toBe(true);
  expect((await database.owner.query('select id from auth_user')).rows).toEqual([
    { id: 'demo-owner' },
  ]);
  const { rows } = await database.owner.query(
    `select status, (select count(*)::int from sprint_notes) as notes from sprints`,
  );
  expect(rows).toEqual([{ status: 'active', notes: 10 }]);
});
