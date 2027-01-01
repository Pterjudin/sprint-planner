import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { connect } from '@/db/client';
import { SPRINT_DEFAULTS } from '@/domain/sprint';
import { addNote } from '@/server/board';
import { settleIdea, parkIdea } from '@/server/lists';
import {
  abandonPlan,
  commitPlan,
  editHierarchy,
  editPlan,
  loadDraft,
  openPlan,
} from '@/server/planning';
import { code, draftPlan, everything, ids, items, NOW, reset, run, START, value } from './planner';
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

describe('committing a plan', () => {
  it('creates the whole hierarchy and keeps the exact version', async () => {
    const plan = await draftPlan(t);
    expect(await code(plan.commit())).toBe('ok');
    const all = await everything(t);
    expect(all.sprints).toMatchObject([{ row: { starts_on: START, status: 'planned' } }]);
    expect(all.year_goals).toMatchObject([{ row: { id: plan.year } }]);
    expect(all.quarterly_outcomes).toMatchObject([{ row: { year_goal_id: plan.year } }]);
    expect(all.sprint_goals).toMatchObject([{ row: { outcome_id: plan.outcome, slot: 1 } }]);
    expect(all.sprint_notes).toHaveLength(2);
    expect(all.notes!.map(({ row }) => row.state)).toEqual(['in_sprint', 'in_sprint']);
    const committed = all.draft_versions!.find(
      ({ row }) => row.id === all.sprint_commits![0]!.row.draft_version_id,
    );
    expect(committed!.row.number).toBe(7);
  });

  it('saves nothing when it fails after any one of its writes', async () => {
    const plan = await draftPlan(t);
    const before = await everything(t);
    let writes = 0;
    let failAt = 0;
    class FailingClient extends pg.Client {
      override query(...args: unknown[]) {
        const [first] = args;
        const text = typeof first === 'string' ? first : (first as { text: string }).text;
        if (/^(insert|update|delete)/i.test(text) && ++writes > failAt) {
          return Promise.reject(new Error('injected')) as never;
        }
        return (super.query as (...all: unknown[]) => never)(...args);
      }
    }
    const pool = new pg.Pool({ connectionString: t.appUrl, max: 1, Client: FailingClient });
    const failing = connect(pool);
    const key = randomUUID();
    const input = { sessionId: plan.sessionId, expectedVersion: 7 };
    const commit = () =>
      run(failing, (i: typeof input, context) => commitPlan(i, context, NOW), input, key);
    let result = await commit();
    while (!result.ok) {
      expect(result.error.code).toBe('unavailable');
      expect(await everything(t)).toEqual(before);
      writes = 0;
      failAt++;
      result = await commit();
    }
    await pool.end();
    expect(failAt).toBeGreaterThan(15);
  });

  it('rejects a version that is no longer the latest, and returns the latest', async () => {
    const plan = await draftPlan(t);
    await plan.edit({ type: 'remove', itemId: plan.second });
    const result = await plan.commit(undefined, 7);
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'conflict', latest: { version: 8, draft: { startsOn: START } } },
    });
    expect((await everything(t)).sprints).toEqual([]);
  });

  it('makes one sprint when the same commit arrives ten times at once', async () => {
    const plan = await draftPlan(t);
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 10 }, () => plan.commit(key)));
    expect(results.every((result) => result.ok)).toBe(true);
    expect((await everything(t)).sprints).toHaveLength(1);
  });

  it('is blocked by an undecided item and by a rejected parent', async () => {
    const plan = await draftPlan(t);
    await plan.edit({ type: 'decide', itemId: plan.first, status: 'undecided' });
    expect(await code(plan.commit())).toBe('draft_undecided');
    await plan.edit({ type: 'decide', itemId: plan.first, status: 'accepted' });
    await plan.edit({ type: 'decide', itemId: plan.outcome, status: 'rejected' });
    expect(await code(plan.commit())).toBe('draft_parent');
  });

  it('is blocked over capacity, by the exact number of minutes', async () => {
    const plan = await draftPlan(t, ids(), 149);
    expect(await plan.commit()).toMatchObject({
      error: { code: 'over_capacity', details: { overMinutes: 1, limitMinutes: 119 } },
    });
  });

  it('commits a customised sprint, and the next plan starts from the same settings', async () => {
    const custom = { name: 'Reset', weeks: 3, goalLimit: 4, doingLimit: 2, plannedPercent: 70 };
    const plan = await draftPlan(t, ids(), 600, custom);
    await value(plan.commit());
    const { rows } = await t.owner.query(
      `select name, weeks, goal_limit as "goalLimit", doing_limit as "doingLimit",
         planned_percent as "plannedPercent", ends_on::text as "endsOn" from sprints`,
    );
    expect(rows).toEqual([{ ...custom, endsOn: '2027-02-07' }]);
    await t.owner.query(`update sprints set status = 'active'`);
    await value(run(t.app, openPlan, {}));
    const draft = (
      await t.owner.query<{ content: unknown }>(
        'select content from draft_versions order by created_at desc limit 1',
      )
    ).rows[0]?.content;
    expect(draft).toMatchObject({ ...custom, name: null, startsOn: '2027-02-08' });
  });

  it('still opens a draft saved before sprints could be customised', async () => {
    const { id } = await value(run(t.app, openPlan, {}));
    await t.owner.query(
      `insert into draft_versions (session_id, number, cause, content) values ($1, 2, 'owner', $2)`,
      [id, { startsOn: START, availableMinutes: 600, lifeAdminMinutes: 0, items: [] }],
    );
    const { draft } = await t.app.transaction((tx) => loadDraft(tx, id, 2));
    expect(draft).toMatchObject({ ...SPRINT_DEFAULTS, startsOn: START, suggestions: [] });
  });

  it('places an existing backlog note instead of copying it', async () => {
    const { id: noteId } = await value(
      run(t.app, addNote, {
        title: 'Old idea',
        estimateMinutes: null,
        doneTest: null,
        goalId: null,
      }),
    );
    const plan = await draftPlan(t);
    const note = items(plan)[3]!;
    if (note.kind !== 'note') throw new Error('expected a note');
    await plan.edit({ type: 'put', item: { ...note, title: 'Old idea', noteId } });
    expect(await code(plan.commit())).toBe('ok');
    const all = await everything(t);
    expect(all.notes).toHaveLength(2);
    expect(all.notes!.find(({ row }) => row.id === noteId)!.row).toMatchObject({
      state: 'in_sprint',
      estimate_minutes: 60,
    });
  });

  it('adds a second plan to the planned sprint, under the same limits', async () => {
    const plan = await draftPlan(t, ids(), 250);
    await value(plan.commit());
    const { id: sessionId } = await value(run(t.app, openPlan, {}));
    const extra = items(ids())[3]!;
    if (extra.kind !== 'note') throw new Error('expected a note');
    const put = (estimateMinutes: number, expectedVersion: number) =>
      value(
        run(t.app, editPlan, {
          sessionId,
          expectedVersion,
          change: { type: 'put', item: { ...extra, goalId: plan.goal, estimateMinutes } },
        }),
      );
    const commit = (expectedVersion: number) =>
      code(
        run(
          t.app,
          (i: { sessionId: string; expectedVersion: number }, c) => commitPlan(i, c, NOW),
          { sessionId, expectedVersion },
        ),
      );
    await put(81, 1);
    expect(await commit(2)).toBe('over_capacity');
    await put(80, 2);
    expect(await commit(3)).toBe('ok');
    const all = await everything(t);
    expect(all.sprints).toHaveLength(1);
    expect(all.sprint_notes).toHaveLength(3);
  });
});

describe('a draft', () => {
  it('allows one open plan, and abandoning it changes nothing else', async () => {
    const plan = await draftPlan(t);
    expect(await code(run(t.app, openPlan, {}))).toBe('conflict');
    await value(run(t.app, abandonPlan, { sessionId: plan.sessionId, expectedVersion: 7 }));
    expect(await code(plan.commit())).toBe('not_found');
    expect((await everything(t)).sprints).toEqual([]);
  });

  it('accepts one of two edits made from the same version', async () => {
    const plan = await draftPlan(t);
    const edit = (itemId: string) =>
      code(
        run(t.app, editPlan, {
          sessionId: plan.sessionId,
          expectedVersion: 7,
          change: { type: 'remove', itemId },
        }),
      );
    expect((await Promise.all([edit(plan.first), edit(plan.second)])).sort()).toEqual([
      'conflict',
      'ok',
    ]);
  });
});

describe('ideas and goals', () => {
  it('lets ideas be decided only while planning', async () => {
    const { id } = await value(run(t.app, parkIdea, { body: 'Try trail running' }));
    const settle = () => run(t.app, settleIdea, { id, expectedVersion: 1, decision: 'promoted' });
    expect(await code(settle())).toBe('forbidden');
    await value(run(t.app, openPlan, {}));
    expect(await code(settle())).toBe('ok');
    expect((await everything(t)).notes).toMatchObject([
      { row: { title: 'Try trail running', state: 'backlog' } },
    ]);
    expect(await code(settle())).toBe('not_found');
  });

  it('keeps a year goal and outcome while something open depends on them', async () => {
    const plan = await draftPlan(t);
    await value(plan.commit());
    const common = { expectedVersion: 1, title: 'x', archived: true };
    expect(
      await code(run(t.app, editHierarchy, { kind: 'outcome', id: plan.outcome, ...common })),
    ).toBe('draft_parent');
    expect(
      await code(
        run(t.app, editHierarchy, { kind: 'year_goal', id: plan.year, why: 'y', ...common }),
      ),
    ).toBe('draft_parent');
  });
});
