import { randomUUID } from 'node:crypto';
import type { Database } from '@/db/client';
import type { IsoDate } from '@/domain/dates';
import { SPRINT_DEFAULTS, type SprintSettings } from '@/domain/sprint';
import { mutate, type Json, type MutationContext } from '@/server/mutate';
import * as planning from '@/server/planning';
import type { TestDatabase } from './setup';

export const START = '2027-01-18' as IsoDate;
/** Noon on a day inside the sprint that starts on START. */
export const NOW = new Date('2027-01-20T12:00:00Z');

export const run = <I, T extends Json>(
  database: Database,
  change: (input: I, context: MutationContext) => Promise<T>,
  input: I,
  key: string = randomUUID(),
) =>
  mutate(
    database,
    { action: 'test', key, actor: 'owner', requestId: randomUUID(), input },
    (context) => change(input, context),
  );

export async function value<T>(result: Promise<{ ok: boolean; value?: T; error?: unknown }>) {
  const settled = await result;
  if (!settled.ok) throw new Error(`Refused: ${JSON.stringify(settled.error)}`);
  return settled.value as T;
}

export const code = async (result: Promise<{ ok: boolean; error?: { code: string } }>) => {
  const settled = await result;
  return settled.ok ? 'ok' : settled.error?.code;
};

/** The replica role skips triggers, which is the only way to clear append-only tables. */
export const reset = (t: TestDatabase) =>
  t.owner.query(`
    set session_replication_role = replica;
    delete from proposals; delete from ai_calls; delete from chat_messages;
    delete from sprint_commits; delete from draft_versions; delete from planning_sessions;
    delete from sprint_reviews; delete from sprint_notes; delete from sprint_goals;
    delete from sprints; delete from todos; delete from notes; delete from ideas;
    delete from quarterly_outcomes; delete from year_goals; delete from idempotency_keys;
    delete from audit_events; delete from board_columns where kind = 'custom';
    update planner set session_cap_micros = default, month_cap_micros = default;
    set session_replication_role = default;
  `);

export const everything = async (t: TestDatabase) => {
  const tables = await t.owner.query<{ name: string }>(
    `select tablename as name from pg_tables where schemaname = 'public' order by 1`,
  );
  const rows = await Promise.all(
    tables.rows.map(async ({ name }) => [
      name,
      (await t.owner.query(`select to_jsonb(x) as row from ${name} x order by 1::text`)).rows,
    ]),
  );
  return Object.fromEntries(rows) as Record<string, { row: Record<string, unknown> }[]>;
};

export const ids = () => ({
  year: randomUUID(),
  outcome: randomUUID(),
  goal: randomUUID(),
  first: randomUUID(),
  second: randomUUID(),
});

const accepted = { status: 'accepted' as const };
export function items(i: ReturnType<typeof ids>) {
  return [
    { ...accepted, kind: 'year_goal', id: i.year, title: 'Run 10 km', why: 'Health', year: 2027 },
    {
      ...accepted,
      kind: 'outcome',
      id: i.outcome,
      yearGoalId: i.year,
      title: 'Run 5 km',
      year: 2027,
      quarter: 1,
    },
    {
      ...accepted,
      kind: 'goal',
      id: i.goal,
      outcomeId: i.outcome,
      title: 'Run 3 km',
      doneStatement: 'One 3 km run without stopping',
    },
    ...[i.first, i.second].map((id, index) => ({
      ...accepted,
      kind: 'note' as const,
      id,
      goalId: i.goal,
      title: `Run number ${index + 1}`,
      estimateMinutes: 60,
      doneTest: 'Logged',
      noteId: null,
    })),
  ] as Parameters<typeof planning.editPlan>[0]['change'] extends infer C
    ? C extends { type: 'put'; item: infer I }
      ? I[]
      : never
    : never;
}

/** Opens a plan with one goal and two notes, and returns its version. */
export async function draftPlan(
  t: TestDatabase,
  i = ids(),
  availableMinutes = 600,
  custom: Partial<SprintSettings> = {},
) {
  const { id: sessionId } = await value(run(t.app, planning.openPlan, {}));
  let version = 1;
  const edit = async (change: Parameters<typeof planning.editPlan>[0]['change']) => {
    const saved = await value(
      run(t.app, planning.editPlan, { sessionId, expectedVersion: version, change }),
    );
    version = saved.version;
    return version;
  };
  await edit({
    type: 'sprint',
    settings: {
      ...SPRINT_DEFAULTS,
      startsOn: START,
      availableMinutes,
      lifeAdminMinutes: 0,
      ...custom,
    },
  });
  for (const item of items(i)) await edit({ type: 'put', item });
  const commit = (key?: string, expectedVersion = version) =>
    run(
      t.app,
      (input: { sessionId: string; expectedVersion: number }, context) =>
        planning.commitPlan(input, context, NOW),
      { sessionId, expectedVersion },
      key,
    );
  return { ...i, sessionId, edit, commit };
}
