import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, errorOf, type TestDatabase } from './setup';

let t: TestDatabase;
let sprint: string;
let outcome: string;
let goal: string;
const column: Record<string, string> = {};

const one = async (q: pg.Pool | pg.PoolClient, text: string, values: unknown[] = []) =>
  (await q.query<{ id: string }>(text, values)).rows[0]!.id;

const addSprint = (startsOn: string, available = 600, admin = 0) =>
  one(
    t.appPool,
    `insert into sprints (starts_on, available_minutes, life_admin_minutes)
     values ($1, $2, $3) returning id`,
    [startsOn, available, admin],
  );
const addNote = () => one(t.appPool, `insert into notes (title) values ('Note') returning id`);

async function place(
  minutes: number,
  {
    kind = 'this_sprint',
    slot = null as number | null,
    q = t.appPool as pg.Pool | pg.PoolClient,
  } = {},
) {
  return one(
    q,
    `insert into sprint_notes
       (note_id, sprint_id, goal_id, column_id, column_kind, doing_slot, estimate_minutes, done_test, title)
     values ($1, $2, $3, $4, $5, $6, $7, 'Done', 'Note') returning id`,
    [await addNote(), sprint, goal, column[kind], kind, slot, minutes],
  );
}

beforeAll(async () => {
  t = await createTestDatabase();
  const { rows } = await t.owner.query<{ id: string; kind: string }>(
    'select id, kind from board_columns',
  );
  for (const row of rows) column[row.kind] = row.id;
  const year = await one(
    t.appPool,
    `insert into year_goals (year, title, why) values (2027, 'Goal', 'Why') returning id`,
  );
  outcome = await one(
    t.appPool,
    `insert into quarterly_outcomes (year_goal_id, year, quarter, title)
     values ($1, 2027, 1, 'Outcome') returning id`,
    [year],
  );
});
afterAll(() => t.drop());

beforeEach(async () => {
  // The replica role skips triggers, which is the only way to clear closed sprints between tests.
  await t.owner.query(`
    set session_replication_role = replica;
    delete from sprint_reviews; delete from sprint_notes; delete from sprint_goals;
    delete from sprints; delete from notes;
    set session_replication_role = default;
  `);
  sprint = await addSprint('2027-01-18');
  goal = await one(
    t.appPool,
    `insert into sprint_goals (sprint_id, outcome_id, slot, title, done_statement)
     values ($1, $2, 1, 'Goal', 'Done') returning id`,
    [sprint, outcome],
  );
});

const setStatus = (status: string) =>
  t.appPool.query('update sprints set status = $1 where id = $2', [status, sprint]);

const settle = () =>
  t.appPool.query(`
    update sprint_notes set outcome = 'returned';
    update sprint_goals set met = false;
    insert into sprint_reviews (sprint_id, slipped, why, next_change)
      values ('${sprint}', 'A run', 'A cold', 'Plan less');
  `);
const close = () =>
  t.appPool.query(`update sprints set status = 'closed', closed_at = now() where id = $1`, [
    sprint,
  ]);

describe('sprint rows', () => {
  it('end after whole weeks', async () => {
    const end = async () => (await t.owner.query('select ends_on::text from sprints')).rows;
    expect(await end()).toEqual([{ ends_on: '2027-01-31' }]);
    await t.appPool.query('update sprints set weeks = 4');
    expect(await end()).toEqual([{ ends_on: '2027-02-14' }]);
  });
  it('can start on any day but must not overlap, whatever the lengths', async () => {
    await setStatus('active');
    expect(await errorOf(addSprint('2027-01-25'))).toMatchObject({
      constraint: 'sprints_no_overlap',
    });
    await addSprint('2027-02-02');
    expect(
      await errorOf(t.appPool.query('update sprints set weeks = 3 where id = $1', [sprint])),
    ).toMatchObject({ constraint: 'sprints_no_overlap' });
  });
  it.each([
    ['sprints_weeks', 'weeks = 0, available_minutes = 0'],
    ['sprints_weeks', 'weeks = 5'],
    ['sprints_limits', 'goal_limit = 7'],
    ['sprints_limits', 'doing_limit = 0'],
    ['sprints_limits', 'planned_percent = 110'],
    ['sprints_limits', 'planned_percent = 85'],
    ['sprints_name', `name = ' '`],
    ['sprints_available', 'weeks = 1, available_minutes = 10081'],
  ])('are refused by %s when %s', async (constraint, change) => {
    expect(await errorOf(t.appPool.query(`update sprints set ${change}`))).toMatchObject({
      constraint,
    });
  });
  it('allow one planned and one active', async () => {
    expect(await errorOf(addSprint('2027-02-01'))).toMatchObject({
      constraint: 'sprints_one_planned',
    });
    await setStatus('active');
    const next = await addSprint('2027-02-01');
    expect(
      await errorOf(t.appPool.query(`update sprints set status = 'active' where id = $1`, [next])),
    ).toMatchObject({ constraint: 'sprints_one_active' });
  });
  it('only move from planned to active to closed', async () => {
    expect(await errorOf(setStatus('closed'))).toMatchObject({ constraint: 'sprint_transition' });
    await setStatus('active');
    expect(await errorOf(setStatus('planned'))).toMatchObject({ constraint: 'sprint_transition' });
  });
  it.each([
    ['an open note', `update sprint_notes set outcome = null`],
    ['an undecided goal', `update sprint_goals set met = null`],
    ['no review', `delete from sprint_reviews`],
  ])('cannot close with %s', async (_, undo) => {
    await place(60);
    await setStatus('active');
    await settle();
    await t.owner.query(undo);
    expect(await errorOf(close())).toMatchObject({ constraint: 'sprint_close_incomplete' });
  });
  it('cannot change once closed, including goals, notes and review', async () => {
    const placed = await place(60);
    await setStatus('active');
    await settle();
    await close();
    const closed = { constraint: 'sprint_closed' };
    for (const sql of [
      `update sprints set available_minutes = 700 where id = '${sprint}'`,
      `update sprint_goals set met = true where id = '${goal}'`,
      `update sprint_notes set position = 2 where id = '${placed}'`,
      `insert into sprint_reviews (sprint_id, slipped, why, next_change) values ('${sprint}', '', '', 'x')`,
    ]) {
      expect(await errorOf(t.appPool.query(sql))).toMatchObject(closed);
    }
    for (const table of ['sprint_notes', 'sprint_goals', 'sprints']) {
      expect(await errorOf(t.owner.query(`delete from ${table}`))).toMatchObject(closed);
    }
  });
});

describe('limits', () => {
  it('refuse a goal over the limit, and a limit below the goals', async () => {
    const add = (slot: number) =>
      t.appPool.query(
        `insert into sprint_goals (sprint_id, outcome_id, slot, title, done_statement)
         values ($1, $2, $3, 'Goal', 'Done')`,
        [sprint, outcome, slot],
      );
    await add(2);
    await add(3);
    const over = { constraint: 'sprint_goal_limit' };
    expect(await errorOf(add(4))).toMatchObject(over);
    expect(await errorOf(add(3))).toMatchObject({ constraint: 'sprint_goals_one_per_slot' });
    await t.appPool.query('update sprints set goal_limit = 6');
    for (const slot of [4, 5, 6]) await add(slot);
    expect(await errorOf(add(7))).toMatchObject({ constraint: 'sprint_goals_slot' });
    expect(await errorOf(t.appPool.query('update sprints set goal_limit = 5'))).toMatchObject(over);
  });

  it('refuse a note over the Doing limit, a limit below the notes, and a missing slot', async () => {
    for (const slot of [1, 2, 3]) await place(15, { kind: 'doing', slot });
    expect(await errorOf(place(15, { kind: 'doing', slot: 3 }))).toMatchObject({
      constraint: 'sprint_notes_one_per_doing_slot',
    });
    const over = { constraint: 'sprint_doing_limit' };
    expect(await errorOf(place(15, { kind: 'doing', slot: 4 }))).toMatchObject(over);
    expect(await errorOf(t.appPool.query('update sprints set doing_limit = 2'))).toMatchObject(
      over,
    );
    expect(await errorOf(place(15, { kind: 'doing' }))).toMatchObject({
      constraint: 'sprint_notes_doing_has_slot',
    });
  });

  it('apply capacity to new notes, estimates and hours', async () => {
    const over = { constraint: 'sprint_capacity' };
    const first = await place(240);
    await place(240);
    expect(await errorOf(place(15))).toMatchObject(over);
    await t.appPool.query('update sprint_notes set estimate_minutes = 225 where id = $1', [first]);
    await place(15);
    expect(
      await errorOf(
        t.appPool.query('update sprint_notes set estimate_minutes = 226 where id = $1', [first]),
      ),
    ).toMatchObject(over);
    for (const change of [
      'available_minutes = 599',
      'life_admin_minutes = 1',
      'planned_percent = 70',
    ]) {
      expect(await errorOf(t.appPool.query(`update sprints set ${change}`))).toMatchObject(over);
    }
  });

  it('hold the Doing limit when slots race, even without the app lock', async () => {
    await t.appPool.query('update sprints set doing_limit = 2');
    const results = await Promise.all(
      [1, 2, 3, 4, 5, 6].map((slot) => errorOf(place(15, { kind: 'doing', slot }))),
    );
    expect(results.filter((result) => result === 'no error')).toHaveLength(2);
  });

  it('let only what fits through when requests race, even without the app lock', async () => {
    await place(240);
    await place(210);
    const noteIds = await Promise.all(Array.from({ length: 10 }, addNote));
    const results = await Promise.all(
      noteIds.map((noteId) =>
        errorOf(
          t.appPool.query(
            `insert into sprint_notes
               (note_id, sprint_id, goal_id, column_id, column_kind, estimate_minutes, done_test, title)
             values ($1, $2, $3, $4, 'this_sprint', 15, 'Done', 'Note')`,
            [noteId, sprint, goal, column.this_sprint],
          ),
        ),
      ),
    );
    expect(results.filter((result) => result === 'no error')).toHaveLength(2);
    const { rows } = await t.owner.query(
      'select sum(estimate_minutes)::int as total from sprint_notes',
    );
    expect(rows).toEqual([{ total: 480 }]);
  });
});

describe('placements and columns', () => {
  it('need a goal from the same sprint', async () => {
    await setStatus('active');
    const other = await addSprint('2027-02-01');
    expect(
      await errorOf(
        t.appPool.query(
          `insert into sprint_notes
             (note_id, sprint_id, goal_id, column_id, column_kind, estimate_minutes, done_test, title)
           values ($1, $2, $3, $4, 'this_sprint', 15, 'Done', 'Note')`,
          [await addNote(), other, goal, column.this_sprint],
        ),
      ),
    ).toMatchObject({ constraint: 'sprint_notes_goal_in_sprint' });
  });

  it('accept custom columns but keep the core four', async () => {
    const add = (name: string, kind = 'custom') =>
      one(
        t.appPool,
        `insert into board_columns (kind, name, position) values ($1, $2, 2000) returning id`,
        [kind, name],
      );
    column.custom = await add('Waiting');
    await place(15, { kind: 'custom' });
    expect(await errorOf(add('WAITING'))).toMatchObject({ constraint: 'board_columns_live_name' });
    expect(await errorOf(add('Second', 'doing'))).toMatchObject({
      constraint: 'board_columns_one_core',
    });
    expect(
      await errorOf(
        t.appPool.query(`update board_columns set archived_at = now() where kind = 'done'`),
      ),
    ).toMatchObject({ constraint: 'board_columns_core_kept' });
    expect(
      await errorOf(
        t.appPool.query(
          `update sprint_notes set column_kind = 'doing', doing_slot = 1 where column_id = $1`,
          [column.custom],
        ),
      ),
    ).toMatchObject({ constraint: 'sprint_notes_column' });
  });
});

describe('permissions', () => {
  it('make history append-only for the app and for the table owner', async () => {
    await t.appPool.query(
      `insert into audit_events (request_id, actor, action, entity, entity_id)
       values (gen_random_uuid(), 'a', 'b', 'c', 'd')`,
    );
    const denied = { code: '42501' };
    for (const table of ['audit_events', 'draft_versions', 'sprint_commits']) {
      for (const sql of [
        `update ${table} set created_at = now()`,
        `delete from ${table}`,
        `truncate ${table} cascade`,
      ]) {
        expect(await errorOf(t.appPool.query(sql))).toMatchObject(denied);
        expect(await errorOf(t.owner.query(sql))).toMatchObject(denied);
      }
    }
  });
  it('stop the app deleting planner data or changing the schema', async () => {
    for (const sql of [
      'delete from notes',
      'create table public.x (id int)',
      'alter table audit_events disable trigger all',
      'set session_replication_role = replica',
    ]) {
      expect(await errorOf(t.appPool.query(sql))).toMatchObject({ code: '42501' });
    }
  });
});
