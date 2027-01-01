import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IsoDate } from '@/domain/dates';
import * as board from '@/server/board';
import { addTodo, convertTodo, editTodo } from '@/server/lists';
import type { Json, MutationContext } from '@/server/mutate';
import { code, draftPlan, everything, ids, NOW, reset, run, value } from './planner';
import { createTestDatabase, type TestDatabase } from './setup';

let t: TestDatabase;
let plan: Awaited<ReturnType<typeof draftPlan>>;
let sprintId: string;
const column: Record<string, string> = {};

const versionOf = async (table: string, id: string) =>
  (await t.owner.query<{ version: number }>(`select version from ${table} where id = $1`, [id]))
    .rows[0]!.version;

const start = async (now = NOW) =>
  run(
    t.app,
    (input: { sprintId: string; expectedVersion: number }, c: MutationContext) =>
      board.startSprint(input, c, now),
    { sprintId, expectedVersion: await versionOf('sprints', sprintId) },
  );
const move = async (noteId: string, to: string, beforeNoteId: string | null = null) =>
  run(t.app, board.moveNote, {
    noteId,
    expectedVersion: await versionOf('notes', noteId),
    columnId: column[to]!,
    beforeNoteId,
  });
const noteIn = async (fn: typeof board.returnNote | typeof board.archiveNote, noteId: string) =>
  run<board.NoteInput, Json>(t.app, fn, {
    noteId,
    expectedVersion: await versionOf('notes', noteId),
  });
const add = (estimateMinutes: number | null, goalId: string | null = plan.goal) =>
  run(t.app, board.addNote, {
    title: 'Extra',
    estimateMinutes,
    doneTest: estimateMinutes === null ? null : 'Done',
    goalId,
  });
const hours = async (availableMinutes: number, returnNoteIds: string[] = []) =>
  run(t.app, board.changeHours, {
    sprintId,
    expectedVersion: await versionOf('sprints', sprintId),
    availableMinutes,
    lifeAdminMinutes: 0,
    returnNoteIds,
  });
const placement = async (noteId: string) =>
  (
    await t.owner.query(
      `select column_kind, doing_slot, position, blocked_reason, title, estimate_minutes
       from sprint_notes where note_id = $1 and outcome is null`,
      [noteId],
    )
  ).rows[0] as Record<string, unknown> | undefined;
const order = async (kind: string) =>
  (
    await t.owner.query<{ note_id: string }>(
      `select note_id from sprint_notes where column_id = $1 and outcome is null order by position`,
      [column[kind]],
    )
  ).rows.map((row) => row.note_id);

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.drop());
beforeEach(async () => {
  for (const level of ['info', 'error'] as const) vi.spyOn(console, level).mockReturnValue();
  await reset(t);
  const { rows } = await t.owner.query<{ id: string; kind: string }>(
    'select id, kind from board_columns',
  );
  for (const row of rows) column[row.kind] = row.id;
  plan = await draftPlan(t, ids());
  ({ sprintId } = await value(plan.commit()));
});

describe('starting a sprint', () => {
  it('waits for the start date in the owner timezone', async () => {
    expect(await code(start(new Date('2027-01-17T23:59:00Z')))).toBe('outside_sprint_dates');
    expect(await code(start(new Date('2027-01-18T00:00:00Z')))).toBe('ok');
  });
  it('waits until every carried note has a decision', async () => {
    const { id } = await value(add(null, null));
    await t.owner.query(`update notes set state = 'to_carry' where id = $1`, [id]);
    expect(await code(start())).toBe('carry_unresolved');
    await value(noteIn(board.returnNote, id));
    expect(await code(start())).toBe('ok');
  });
  it('can be rescheduled before it starts, and not after', async () => {
    const to = async (startsOn: string) =>
      run(t.app, board.reschedule, {
        sprintId,
        expectedVersion: await versionOf('sprints', sprintId),
        startsOn: startsOn as IsoDate,
      });
    expect(await code(to('2027-01-26'))).toBe('not_monday');
    expect(await code(to('2027-04-05'))).toBe('outcome_quarter');
    expect(await code(to('2027-01-25'))).toBe('ok');
    await value(start(new Date('2027-01-25T12:00:00Z')));
    expect(await code(to('2027-02-01'))).toBe('sprint_not_planned');
  });
});

describe('moving notes', () => {
  it('only works while the sprint is active, except to reorder', async () => {
    expect(await code(move(plan.first, 'doing'))).toBe('sprint_not_active');
    expect(await code(move(plan.second, 'this_sprint', plan.first))).toBe('ok');
    expect(await order('this_sprint')).toEqual([plan.second, plan.first]);
  });

  it('goes to Done and back, and records the return', async () => {
    await value(start());
    await value(move(plan.first, 'done'));
    await value(move(plan.first, 'doing'));
    expect(await placement(plan.first)).toMatchObject({ column_kind: 'doing', doing_slot: 1 });
    const { rows } = await t.owner.query(
      `select action, before->>'columnKind' as "from", after->>'columnKind' as "to"
       from audit_events where entity_id = $1 and action in ('note_moved', 'note_reopened') order by id`,
      [plan.first],
    );
    expect(rows).toEqual([
      { action: 'note_moved', from: 'this_sprint', to: 'done' },
      { action: 'note_reopened', from: 'done', to: 'doing' },
    ]);
  });

  it('admits exactly three notes to Doing when five moves race', async () => {
    await value(start());
    const extra = await Promise.all([15, 15, 15].map((minutes) => value(add(minutes))));
    const all = [plan.first, plan.second, ...extra.map(({ id }) => id)];
    const results = await Promise.all(all.map((id) => code(move(id, 'doing'))));
    expect(results.filter((result) => result === 'ok')).toHaveLength(3);
    expect(results.filter((result) => result === 'doing_full')).toHaveLength(2);
  });

  it('keeps the order it was dropped in', async () => {
    const { id: third } = await value(add(15));
    await value(move(third, 'this_sprint', plan.second));
    expect(await order('this_sprint')).toEqual([plan.first, third, plan.second]);
    await value(move(plan.first, 'this_sprint'));
    expect(await order('this_sprint')).toEqual([third, plan.second, plan.first]);
  });

  it('accepts one of two moves made from the same version', async () => {
    await value(start());
    const expectedVersion = await versionOf('notes', plan.first);
    const to = (kind: string) =>
      code(
        run(t.app, board.moveNote, {
          noteId: plan.first,
          expectedVersion,
          columnId: column[kind]!,
          beforeNoteId: null,
        }),
      );
    expect((await Promise.all([to('doing'), to('done')])).sort()).toEqual(['conflict', 'ok']);
  });

  it('clears the blocked flag in Done and keeps the reason in history', async () => {
    await value(start());
    const block = async (reason: string | null) =>
      run(t.app, board.blockNote, {
        noteId: plan.first,
        expectedVersion: await versionOf('notes', plan.first),
        reason,
      });
    await value(block('Waiting for shoes'));
    await value(move(plan.first, 'done'));
    expect(await placement(plan.first)).toMatchObject({ blocked_reason: null });
    expect(await code(block('Late'))).toBe('move_invalid');
    const { rows } = await t.owner.query(
      `select before->>'blockedReason' as reason from audit_events
       where entity_id = $1 and action = 'note_moved'`,
      [plan.first],
    );
    expect(rows).toEqual([{ reason: 'Waiting for shoes' }]);
  });
});

describe('capacity after the plan', () => {
  it('applies to notes added mid-sprint, and finished notes still count', async () => {
    await value(start());
    await value(move(plan.first, 'done'));
    expect(await code(add(240))).toBe('ok');
    expect(await add(121)).toMatchObject({
      error: { code: 'over_capacity', details: { overMinutes: 1 } },
    });
    expect((await everything(t)).notes).toHaveLength(3);
  });

  it('lets only what fits through when ten additions race', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => code(add(120))));
    expect(results.filter((result) => result === 'ok')).toHaveLength(3);
  });

  it('applies to estimate changes and locks a finished estimate', async () => {
    await value(start());
    const edit = async (estimateMinutes: number | null) =>
      run(t.app, board.editNote, {
        noteId: plan.first,
        expectedVersion: await versionOf('notes', plan.first),
        title: 'Renamed',
        estimateMinutes,
        doneTest: 'Logged',
        goalId: null,
      });
    await value(add(240));
    expect(await code(edit(181))).toBe('over_capacity');
    expect(await code(edit(null))).toBe('note_not_ready');
    expect(await code(edit(180))).toBe('ok');
    expect(await placement(plan.first)).toMatchObject({ title: 'Renamed', estimate_minutes: 180 });
    await value(move(plan.first, 'done'));
    expect(await code(edit(60))).toBe('done_locked');
  });

  it('reduces hours and returns notes as one change', async () => {
    await value(start());
    const before = await everything(t);
    expect(await code(hours(149))).toBe('over_capacity');
    expect(await code(hours(74, [plan.first]))).toBe('over_capacity');
    expect(await everything(t)).toEqual(before);
    expect(await code(hours(75, [plan.first]))).toBe('ok');
    expect(await placement(plan.first)).toBeUndefined();
  });

  it('frees minutes when a note returns, and refuses that from Done', async () => {
    await value(start());
    await value(move(plan.first, 'done'));
    expect(await code(noteIn(board.returnNote, plan.first))).toBe('move_invalid');
    expect(await code(noteIn(board.archiveNote, plan.second))).toBe('move_invalid');
    await value(noteIn(board.returnNote, plan.second));
    expect(await code(noteIn(board.archiveNote, plan.second))).toBe('ok');
    expect((await everything(t)).notes).toHaveLength(2);
  });
});

describe('custom columns', () => {
  const change = async (fn: 'removeColumn', columnId: string) =>
    run(t.app, board[fn], {
      columnId,
      expectedVersion: await versionOf('board_columns', columnId),
    });
  const names = async () =>
    (
      await t.owner.query<{ name: string }>(
        'select name from board_columns where archived_at is null order by position',
      )
    ).rows.map((row) => row.name);

  it('can be added, renamed, moved and removed when empty', async () => {
    await value(start());
    const { id } = await value(run(t.app, board.addColumn, { name: '  Waiting ' }));
    column.waiting = id;
    expect(await names()).toEqual(['This Sprint', 'Doing', 'Waiting', 'Done']);
    expect(await code(run(t.app, board.addColumn, { name: 'waiting' }))).toBe(
      'column_name_invalid',
    );
    await value(
      run(t.app, board.shiftColumn, { columnId: id, expectedVersion: 1, direction: 'left' }),
    );
    expect(await names()).toEqual(['This Sprint', 'Waiting', 'Doing', 'Done']);
    await value(
      run(t.app, board.renameColumn, { columnId: id, expectedVersion: 2, name: 'Review' }),
    );
    await value(move(plan.first, 'waiting'));
    expect(await code(change('removeColumn', id))).toBe('column_not_empty');
    await value(move(plan.first, 'done'));
    expect(await code(change('removeColumn', id))).toBe('ok');
    expect(await names()).toEqual(['This Sprint', 'Doing', 'Done']);
  });

  it('never replace the four core columns', async () => {
    expect(await code(change('removeColumn', column.doing!))).toBe('column_fixed');
    expect(
      await code(
        run(t.app, board.renameColumn, {
          columnId: column.done!,
          expectedVersion: await versionOf('board_columns', column.done!),
          name: 'Finished',
        }),
      ),
    ).toBe('column_fixed');
  });
});

describe('goals and to-dos', () => {
  it('marks a goal met only in an active sprint, and can undo it', async () => {
    const edit = async (met: boolean) =>
      run(t.app, board.editGoal, {
        goalId: plan.goal,
        expectedVersion: await versionOf('sprint_goals', plan.goal),
        title: 'Run 3 km',
        doneStatement: 'One run',
        met,
      });
    expect(await code(edit(true))).toBe('sprint_not_active');
    await value(start());
    await value(edit(true));
    await value(edit(false));
    const { rows } = await t.owner.query(
      `select action from audit_events where entity = 'sprint_goal' and action like 'goal_%' order by id`,
    );
    expect(rows).toEqual([{ action: 'goal_met' }, { action: 'goal_reopened' }]);
  });

  it('turns a to-do into one linked backlog note', async () => {
    const { id } = await value(run(t.app, addTodo, { title: 'Call the gym', dueOn: null }));
    await value(
      run(t.app, editTodo, {
        id,
        expectedVersion: 1,
        title: 'Call the gym',
        dueOn: null,
        done: true,
      }),
    );
    const convert = () => code(run(t.app, convertTodo, { id, expectedVersion: 2 }));
    expect((await Promise.all([convert(), convert()])).sort()).toEqual(['not_found', 'ok']);
    const all = await everything(t);
    const made = all.notes!.filter(({ row }) => row.title === 'Call the gym');
    expect(made).toHaveLength(1);
    expect(all.todos).toMatchObject([{ row: { note_id: made[0]!.row.id } }]);
    expect(all.todos![0]!.row.archived_at).not.toBeNull();
  });
});
