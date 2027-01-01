import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { backUp, describeContents, eraseEverything, NOT_BACKED_UP, restore } from '@/db/recovery';
import { closeSprint } from '@/server/close';
import { EXPORTED, NOT_EXPORTED, writeExport } from '@/server/export';
import { addTodo, parkIdea } from '@/server/lists';
import { everything, reset, run, runningSprint, value } from './planner';
import { createTestDatabase, errorOf, type TestDatabase } from './setup';

let t: TestDatabase;
let folder: string;
beforeAll(async () => {
  t = await createTestDatabase();
  folder = await mkdtemp(path.join(tmpdir(), 'planner-backup-'));
});
afterAll(async () => {
  await t.drop();
  await rm(folder, { recursive: true });
});
beforeEach(() => {
  for (const level of ['info', 'error'] as const) vi.spyOn(console, level).mockReturnValue();
});

/** A closed sprint, a to-do, an idea, a chat, a cost, a custom column and the owner's sign-in. */
async function fill() {
  await reset(t);
  const plan = await runningSprint(t);
  await value(
    run(
      t.app,
      (i: Parameters<typeof closeSprint>[0], c) => closeSprint(i, c, new Date('2027-02-01')),
      {
        sprintId: plan.sprintId,
        expectedVersion: 2,
        goals: [{ goalId: plan.goal, expectedVersion: 1, met: true }],
        decisions: [{ noteId: plan.second, expectedVersion: 1, decision: 'carry', reason: '' }],
        slipped: 'Café run — “later” 🏃',
        why: "It's\nraining",
        nextChange: 'Less',
        closeEarly: false,
      },
    ),
  );
  await value(run(t.app, addTodo, { title: 'Book dentist', dueOn: null }));
  await value(run(t.app, parkIdea, { body: 'Learn to juggle' }));
  await t.owner.query(`
    delete from auth_user;
    insert into board_columns (kind, name, position) values ('custom', 'Waiting', 1500);
    insert into chat_messages (session_id, role, body) select id, 'owner', 'Hello' from planning_sessions;
    insert into ai_calls (session_id, model, status, reserved_micros, price)
      select id, 'claude', 'unknown', 900, '{"in": 3}' from planning_sessions;
    insert into proposals (session_id, ai_call_id, base_version, content)
      select session_id, id, 1, '{"items": []}' from ai_calls;
    insert into auth_user (id, name, email) values ('u', 'Owner', 'owner@example.com');
    insert into auth_account (id, account_id, provider_id, user_id) values ('a', '1', 'github', 'u');
    insert into auth_session (id, expires_at, token, user_id) values ('s', now(), 'secret-token', 'u');
  `);
}
const without = (all: Awaited<ReturnType<typeof everything>>, tables: string[]) =>
  Object.fromEntries(Object.entries(all).filter(([name]) => !tables.includes(name)));

async function emptyDatabase(work: (ownerUrl: string, appUrl: string) => Promise<void>) {
  const name = `${new URL(t.ownerUrl).pathname.slice(1)}_restored`;
  await t.owner.query(`create database ${name}`);
  const at = (url: string) => Object.assign(new URL(url), { pathname: `/${name}` }).href;
  try {
    await work(at(t.ownerUrl), at(t.appUrl));
  } finally {
    await t.owner.query(`drop database ${name} with (force)`);
  }
}

describe('backup and restore', () => {
  it('brings back every row in an empty database, without sessions, and with its rules', async () => {
    await fill();
    const before = await everything(t);
    const empty = Object.keys(without(before, NOT_BACKED_UP)).filter(
      (table) => before[table]!.length === 0,
    );
    expect(empty, 'every table needs a row, or this proves nothing about it').toEqual([]);
    const file = await backUp(t.ownerUrl, folder);

    await emptyDatabase(async (ownerUrl, appUrl) => {
      await restore(ownerUrl, appUrl, file);
      const owner = new pg.Pool({ connectionString: ownerUrl, max: 4 });
      const app = new pg.Pool({ connectionString: appUrl, max: 1 });
      try {
        const after = await everything({ ...t, owner });
        expect(without(after, NOT_BACKED_UP)).toEqual(without(before, NOT_BACKED_UP));
        for (const table of NOT_BACKED_UP) expect(after[table], table).toEqual([]);
        expect(await errorOf(app.query(`update sprints set name = 'x'`))).toMatchObject({
          constraint: 'sprint_closed',
        });
        expect(await errorOf(app.query('delete from audit_events'))).toMatchObject({
          code: '42501',
        });
        const next = await app.query<{ id: string }>(
          `insert into audit_events (request_id, actor, action, entity, entity_id)
           values (gen_random_uuid(), 'a', 'a', 'a', 'a') returning id`,
        );
        const used = before.audit_events!.map(({ row }) => Number(row.id));
        expect(Number(next.rows[0]!.id)).toBeGreaterThan(Math.max(...used));
      } finally {
        await owner.end();
        await app.end();
      }
    });
  });

  it('writes a file and a folder that only the owner can open', async () => {
    const fresh = path.join(folder, 'new');
    const file = await backUp(t.ownerUrl, fresh);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(fresh)).mode & 0o777).toBe(0o700);
    expect(await readdir(fresh)).toEqual([path.basename(file)]);
  });

  it('refuses a folder in the project, a pooled address, and leaves nothing after a failure', async () => {
    await expect(backUp(t.ownerUrl, 'backups')).rejects.toThrow('outside the project');
    await expect(backUp('postgres://u:p@ep-x-pooler.example.test/planner', folder)).rejects.toThrow(
      'direct database address',
    );
    const wrong = Object.assign(new URL(t.ownerUrl), { pathname: '/missing', password: 'hunter2' });
    const fresh = path.join(folder, 'failed');
    const failure = await backUp(wrong.href, fresh).catch((error: Error) => error.message);
    expect(failure).toContain('pg_dump failed');
    expect(failure).not.toContain('hunter2');
    expect(await readdir(fresh)).toEqual([]);
  });

  it('never restores over data, and a damaged file restores nothing', async () => {
    const file = await backUp(t.ownerUrl, folder);
    const before = await everything(t);
    await expect(restore(t.ownerUrl, t.appUrl, file)).rejects.toThrow('not empty');
    expect(await everything(t)).toEqual(before);
    const damaged = path.join(folder, 'damaged.dump');
    await writeFile(damaged, 'not a backup');
    await emptyDatabase(async (ownerUrl, appUrl) => {
      await expect(restore(ownerUrl, appUrl, damaged)).rejects.toThrow('pg_restore failed');
      const owner = new pg.Pool({ connectionString: ownerUrl });
      const { rows } = await owner.query(`select 1 from pg_tables where schemaname = 'public'`);
      await owner.end();
      expect(rows).toEqual([]);
    });
  });
});

describe('export', () => {
  it('names every table as exported or left out', async () => {
    expect([...EXPORTED, ...NOT_EXPORTED].sort()).toEqual(Object.keys(await everything(t)).sort());
  });

  it('is one JSON document with every row, and nothing about signing in', async () => {
    await fill();
    // More rows than one batch.
    await t.owner.query(
      `insert into ideas (body) select 'Idea ' || n from generate_series(1, 450) n`,
    );
    let text = '';
    await writeExport(t.app, async (piece) => void (text += piece));
    const { tables } = JSON.parse(text) as { tables: Record<string, unknown[]> };
    const all = await everything(t);
    expect(Object.keys(tables)).toEqual(EXPORTED);
    const sorted = (rows: unknown[]) => rows.map((row) => JSON.stringify(row)).sort();
    for (const table of EXPORTED) {
      expect(sorted(tables[table]!), table).toEqual(sorted(all[table]!.map(({ row }) => row)));
    }
    expect(text).not.toContain('secret-token');
    expect(text).not.toContain('owner@example.com');
  });
});

describe('permanent erase', () => {
  it('leaves the planner as new, history included, and the rules still work', async () => {
    await fill();
    expect(await describeContents(t.ownerUrl)).toMatchObject({ sprints: 1, notes: 2 });
    await eraseEverything(t.ownerUrl);
    const fresh = await createTestDatabase();
    try {
      const plain = (all: Awaited<ReturnType<typeof everything>>) =>
        JSON.parse(
          JSON.stringify(all, (key, item: unknown) => (key === 'id' ? undefined : item)),
        ) as unknown;
      const sorted = async (database: TestDatabase) => {
        const all = await everything(database);
        all.board_columns!.sort((a, b) => Number(a.row.position) - Number(b.row.position));
        return plain(all);
      };
      expect(await sorted(t)).toEqual(await sorted(fresh));
    } finally {
      await fresh.drop();
    }
    await value(run(t.app, parkIdea, { body: 'A new start' }));
    expect(await errorOf(t.owner.query('delete from audit_events'))).toMatchObject({
      code: '42501',
    });
  });

  it('erases nothing when it cannot finish', async () => {
    await fill();
    const before = await everything(t);
    await t.owner.query(`create function stop() returns trigger language plpgsql as
      $$ begin raise exception 'stopped'; end $$`);
    await t.owner.query(
      `create trigger stop before insert on board_columns execute function stop()`,
    );
    await expect(eraseEverything(t.ownerUrl)).rejects.toThrow('stopped');
    await t.owner.query(`drop trigger stop on board_columns; drop function stop()`);
    expect(await everything(t)).toEqual(before);
    expect(await errorOf(t.owner.query('delete from audit_events'))).toMatchObject({
      code: '42501',
    });
  });

  it('is out of reach of the web app', async () => {
    await expect(eraseEverything(t.appUrl)).rejects.toThrow('must be owner');
  });
});
