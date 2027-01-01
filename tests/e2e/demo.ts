import { expect, test as base, type Page } from '@playwright/test';
import pg from 'pg';
import { addDemoData } from '../../scripts/demo-data';

const DEMO_DATABASE =
  process.env.E2E_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:54330/planner';

/** Puts the demo back to its first state, so no test depends on another. */
export async function withDemo<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: DEMO_DATABASE });
  await client.connect();
  try {
    const { rows } = await client.query<{ is_demo: boolean }>('select is_demo from planner');
    if (!rows[0]?.is_demo) throw new Error('This is not the demo database.');
    return await work(client);
  } finally {
    await client.end();
  }
}

export const clear = (client: pg.Client) =>
  client.query(`
    set session_replication_role = replica;
    delete from proposals; delete from ai_calls; delete from chat_messages;
    delete from sprint_commits; delete from draft_versions; delete from planning_sessions;
    delete from sprint_reviews; delete from sprint_notes; delete from sprint_goals;
    delete from sprints; delete from todos; delete from notes; delete from ideas;
    delete from quarterly_outcomes; delete from year_goals; delete from idempotency_keys;
    delete from audit_events; delete from board_columns where kind = 'custom';
    delete from rate_limits; delete from auth_rate_limit;
    set session_replication_role = default;
  `);

export const test = base.extend<{ demo: undefined }>({
  demo: [
    async ({}, provide) => {
      await withDemo(async (client) => {
        await clear(client);
        await addDemoData(client);
      });
      await provide(undefined);
    },
    { auto: true },
  ],
});
export { expect };

export async function signIn(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open the demo' }).click();
  await expect(page.getByRole('link', { name: 'Board' })).toBeVisible();
}
