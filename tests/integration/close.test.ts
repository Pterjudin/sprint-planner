import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IsoDate } from '@/domain/dates';
import { moveNote, returnNote, startSprint } from '@/server/board';
import { closeSprint, closeSprintInput } from '@/server/close';
import type { Database } from '@/db/client';
import { editPlan, openPlan, commitPlan } from '@/server/planning';
import { SPRINT_DEFAULTS } from '@/domain/sprint';
import {
  code,
  everything,
  failAtEachWrite,
  NOW,
  reset,
  run,
  runningSprint,
  value,
} from './planner';
import { createTestDatabase, type TestDatabase } from './setup';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.drop());
beforeEach(async () => {
  for (const level of ['info', 'error'] as const) vi.spyOn(console, level).mockReturnValue();
  await reset(t);
});

/** The day after the sprint that starts on START. */
const ENDED = new Date('2027-02-01T12:00:00Z');
type Input = Parameters<typeof closeSprint>[0];
type Plan = Awaited<ReturnType<typeof runningSprint>>;

const answer = (plan: Plan, change: Partial<Input> = {}): Input => ({
  sprintId: plan.sprintId,
  expectedVersion: 2,
  goals: [{ goalId: plan.goal, expectedVersion: 1, met: false }],
  decisions: [{ noteId: plan.second, expectedVersion: 1, decision: 'carry', reason: '' }],
  slipped: 'The second run',
  why: 'A cold',
  nextChange: 'Plan one run less',
  closeEarly: false,
  ...change,
});
const close = (input: Input, now = ENDED, database: Database = t.app, key?: string) =>
  run(database, (i: Input, context) => closeSprint(i, context, now), input, key);
const rowOf = (all: Awaited<ReturnType<typeof everything>>, table: string, id: string) =>
  all[table]!.find(({ row }) => row.id === id || row.note_id === id)!.row;

describe('closing a sprint', () => {
  it('saves every decision, the goals and the review together', async () => {
    const plan = await runningSprint(t);
    await value(close(answer(plan)));
    const all = await everything(t);
    expect(all.sprints![0]!.row).toMatchObject({ status: 'closed', version: 3 });
    expect(all.sprint_goals![0]!.row).toMatchObject({ met: false });
    expect(rowOf(all, 'sprint_notes', plan.first)).toMatchObject({ outcome: 'done' });
    expect(rowOf(all, 'sprint_notes', plan.second)).toMatchObject({ outcome: 'carried' });
    expect(rowOf(all, 'notes', plan.first)).toMatchObject({ state: 'archived' });
    expect(rowOf(all, 'notes', plan.second)).toMatchObject({ state: 'to_carry', version: 2 });
    expect(all.sprint_reviews![0]!.row).toMatchObject({
      slipped: 'The second run',
      why: 'A cold',
      next_change: 'Plan one run less',
    });
    const actions = all.audit_events!.map(({ row }) => row.action);
    for (const action of [
      'sprint_closed',
      'goal_closed_not_met',
      'note_closed_done',
      'note_closed_carried',
    ]) {
      expect(actions.filter((saved) => saved === action)).toHaveLength(1);
    }
  });

  it.each([
    ['backlog', 'returned', 'backlog'],
    ['drop', 'dropped', 'archived'],
  ] as const)('%s ends the placement as %s', async (decision, outcome, state) => {
    const plan = await runningSprint(t);
    const decisions = [{ noteId: plan.second, expectedVersion: 1, decision, reason: '' }];
    await value(close(answer(plan, { decisions })));
    const all = await everything(t);
    expect(rowOf(all, 'sprint_notes', plan.second)).toMatchObject({ outcome });
    expect(rowOf(all, 'notes', plan.second)).toMatchObject({ state });
  });

  it('saves nothing when it fails after any one of its writes', async () => {
    const plan = await runningSprint(t);
    const key = randomUUID();
    const failures = await failAtEachWrite(t, (database) =>
      close(answer(plan), ENDED, database, key),
    );
    // Goal, two notes and placements, review, sprint, four audit events and the key.
    expect(failures).toBe(12);
  });

  it('refuses anything left undecided, and changes nothing', async () => {
    const plan = await runningSprint(t);
    const before = await everything(t);
    expect(await code(close(answer(plan, { goals: [] })))).toBe('goal_undecided');
    expect(await code(close(answer(plan, { decisions: [] })))).toBe('note_undecided');
    expect(await code(close(answer(plan, { nextChange: '' })))).toBe('review_incomplete');
    expect(await code(close(answer(plan, { why: '' })))).toBe('review_incomplete');
    const finished = { noteId: plan.first, expectedVersion: 2, decision: 'drop', reason: '' };
    expect(
      await code(close(answer(plan, { decisions: [finished as Input['decisions'][number]] }))),
    ).toBe('decision_invalid');
    expect(await everything(t)).toEqual(before);
  });

  it('closes early only when confirmed, and keeps the dates', async () => {
    const plan = await runningSprint(t);
    expect(await code(close(answer(plan), NOW))).toBe('close_early');
    await value(close(answer(plan, { closeEarly: true }), NOW));
    expect((await everything(t)).sprints![0]!.row).toMatchObject({ ends_on: '2027-01-31' });
  });

  it('conflicts when a note, a goal or the sprint changed in another tab', async () => {
    const plan = await runningSprint(t);
    const stale = answer(plan);
    const { rows } = await t.owner.query<{ id: string }>(
      `select id from board_columns where kind = 'doing'`,
    );
    await value(
      run(t.app, moveNote, {
        noteId: plan.second,
        expectedVersion: 1,
        columnId: rows[0]!.id,
        beforeNoteId: null,
      }),
    );
    expect(await code(close(stale))).toBe('conflict');
    const note = { ...stale.decisions[0]!, expectedVersion: 2 };
    expect(await code(close({ ...stale, decisions: [note], expectedVersion: 1 }))).toBe('conflict');
    const goals = [{ ...stale.goals[0]!, expectedVersion: 9 }];
    expect(await code(close({ ...stale, decisions: [note], goals }))).toBe('conflict');
    expect(await code(close({ ...stale, decisions: [note] }))).toBe('ok');
  });

  it('closes once when two tabs close at the same time, and once for a repeated request', async () => {
    const plan = await runningSprint(t);
    const results = await Promise.all([close(answer(plan)), close(answer(plan))]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toMatchObject({ error: { code: 'conflict' } });
    await reset(t);
    const again = await runningSprint(t);
    const key = randomUUID();
    const same = await Promise.all(
      Array.from({ length: 5 }, () => close(answer(again), ENDED, t.app, key)),
    );
    expect(same.every((result) => result.ok)).toBe(true);
    expect((await everything(t)).sprint_reviews).toHaveLength(1);
  });

  it('rejects text over the limit and decisions that do not exist', () => {
    const input = {
      sprintId: randomUUID(),
      expectedVersion: 1,
      goals: [],
      decisions: [{ noteId: randomUUID(), expectedVersion: 1, decision: 'later', reason: '' }],
      slipped: '',
      why: '',
      nextChange: 'x'.repeat(1001),
      closeEarly: false,
    };
    const paths = closeSprintInput.safeParse(input).error!.issues.map(({ path }) => path.join('.'));
    expect(paths).toEqual(['decisions.0.decision', 'nextChange']);
  });
});

/** Plans the next sprint around the carried note and returns its id. */
async function planNext(plan: Plan) {
  const { id: sessionId } = await value(run(t.app, openPlan, {}));
  const goal = randomUUID();
  const changes = [
    {
      type: 'sprint' as const,
      settings: {
        ...SPRINT_DEFAULTS,
        startsOn: '2027-02-01' as IsoDate,
        availableMinutes: 600,
        lifeAdminMinutes: 0,
      },
    },
    {
      type: 'put' as const,
      item: {
        kind: 'goal' as const,
        id: goal,
        status: 'accepted' as const,
        outcomeId: plan.outcome,
        title: 'Run 4 km',
        doneStatement: 'One 4 km run',
      },
    },
    {
      type: 'put' as const,
      item: {
        kind: 'note' as const,
        id: randomUUID(),
        status: 'accepted' as const,
        goalId: goal,
        title: 'Run number 2',
        estimateMinutes: 60,
        doneTest: 'Logged',
        noteId: plan.second,
      },
    },
  ];
  let expectedVersion = 1;
  for (const change of changes) {
    ({ version: expectedVersion } = await value(
      run(t.app, editPlan, { sessionId, expectedVersion, change }),
    ));
  }
  const { sprintId } = await value(
    run(t.app, (i: { sessionId: string; expectedVersion: number }, c) => commitPlan(i, c, ENDED), {
      sessionId,
      expectedVersion,
    }),
  );
  return { sprintId, goal };
}
const start = (sprintId: string, now = ENDED) =>
  run(t.app, (i: { sprintId: string; expectedVersion: number }, c) => startSprint(i, c, now), {
    sprintId,
    expectedVersion: 1,
  });

describe('after closing', () => {
  it('needs a written reason from the second carry, across sprints', async () => {
    const plan = await runningSprint(t);
    await value(close(answer(plan)));
    const next = await planNext(plan);
    await value(start(next.sprintId));
    const second = (reason: string) =>
      close(
        answer(plan, {
          sprintId: next.sprintId,
          goals: [{ goalId: next.goal, expectedVersion: 1, met: true }],
          decisions: [{ noteId: plan.second, expectedVersion: 3, decision: 'carry', reason }],
        }),
        new Date('2027-02-15T12:00:00Z'),
      );
    expect(await code(second(''))).toBe('reason_required');
    await value(second('The path was flooded'));
    const all = await everything(t);
    expect(
      all.sprint_notes!.filter(({ row }) => row.note_id === plan.second).map(({ row }) => row),
    ).toMatchObject(
      expect.arrayContaining([
        expect.objectContaining({ outcome: 'carried', carry_reason: null }),
        expect.objectContaining({ outcome: 'carried', carry_reason: 'The path was flooded' }),
      ]),
    );
  });

  it('the next sprint waits for the close, and then for the "to carry" list', async () => {
    const plan = await runningSprint(t);
    const next = await value(
      (async () => {
        await t.owner.query(
          `insert into sprints (starts_on, available_minutes) values ('2027-02-01', 600)`,
        );
        const { rows } = await t.owner.query<{ id: string }>(
          `select id from sprints where status = 'planned'`,
        );
        return { ok: true, value: rows[0]!.id };
      })(),
    );
    expect(await code(start(next))).toBe('another_sprint_active');
    await value(close(answer(plan)));
    expect(await code(start(next))).toBe('carry_unresolved');
    await value(run(t.app, returnNote, { noteId: plan.second, expectedVersion: 2 }));
    expect(await code(start(next))).toBe('ok');
  });
});
