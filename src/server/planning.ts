import 'server-only';
import { and, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import type { Transaction } from '@/db/client';
import {
  draftVersions,
  notes,
  planningSessions,
  quarterlyOutcomes,
  sprintCommits,
  sprintGoals,
  sprints,
  yearGoals,
} from '@/db/schema';
import { nextSprintStart, todayIn } from '@/domain/dates';
import { changeDraft, checkCommit, type Draft, type DraftContext } from '@/domain/draft';
import { freeGoalSlot, SPRINT_DEFAULTS, type SprintSettings, checkSettings } from '@/domain/sprint';
import {
  datesOf,
  insertPlacement,
  longText,
  notFound,
  plannedMinutes,
  sprintFields,
  titleText,
} from './board';
import { must, present, reject, type MutationContext } from './mutate';

const id = z.uuid();
const year = z.int().min(2000).max(2100);
const base = { id, status: z.enum(['undecided', 'accepted', 'rejected']) };

export const draftItem = z.discriminatedUnion('kind', [
  z.strictObject({
    ...base,
    kind: z.literal('year_goal'),
    title: titleText,
    why: longText,
    year,
  }),
  z.strictObject({
    ...base,
    kind: z.literal('outcome'),
    yearGoalId: id,
    title: titleText,
    year,
    quarter: z.int().min(1).max(4),
  }),
  z.strictObject({
    ...base,
    kind: z.literal('goal'),
    outcomeId: id,
    title: titleText,
    doneStatement: longText,
  }),
  z.strictObject({
    ...base,
    kind: z.literal('note'),
    goalId: id,
    title: titleText,
    estimateMinutes: z.int().min(15).max(240),
    doneTest: longText,
    noteId: id.nullable(),
  }),
]);

const MAX_DRAFT_ITEMS = 100;
export const draftContent = z.strictObject({
  ...sprintFields,
  // Drafts saved before sprints could be customised do not have these fields.
  name: sprintFields.name.default(SPRINT_DEFAULTS.name),
  weeks: sprintFields.weeks.default(SPRINT_DEFAULTS.weeks),
  plannedPercent: sprintFields.plannedPercent.default(SPRINT_DEFAULTS.plannedPercent),
  goalLimit: sprintFields.goalLimit.default(SPRINT_DEFAULTS.goalLimit),
  doingLimit: sprintFields.doingLimit.default(SPRINT_DEFAULTS.doingLimit),
  items: z.array(draftItem).max(MAX_DRAFT_ITEMS),
  // Drafts saved before Claude could suggest changes do not have this field.
  suggestions: z
    .array(z.strictObject({ item: draftItem, clash: z.boolean() }))
    .max(MAX_DRAFT_ITEMS)
    .default([]),
});

export const sessionInput = z.object({ sessionId: id, expectedVersion: z.int().positive() });

export async function loadDraft(tx: Transaction, sessionId: string, number: number) {
  const [version] = await tx
    .select()
    .from(draftVersions)
    .where(and(eq(draftVersions.sessionId, sessionId), eq(draftVersions.number, number)));
  if (!version) throw new Error('A draft version is missing.');
  return { id: version.id, draft: draftContent.parse(version.content) as Draft };
}

export async function loadDraftContext(
  tx: Transaction,
  timezone: string,
  now: Date,
): Promise<DraftContext> {
  const allSprints = await tx.select().from(sprints);
  const planned = allSprints.find((sprint) => sprint.status === 'planned');
  const goals = planned
    ? await tx.select().from(sprintGoals).where(eq(sprintGoals.sprintId, planned.id))
    : [];
  const years = await tx
    .select({ id: yearGoals.id })
    .from(yearGoals)
    .where(isNull(yearGoals.archivedAt));
  const outcomes = await tx
    .select({
      id: quarterlyOutcomes.id,
      year: quarterlyOutcomes.year,
      quarter: quarterlyOutcomes.quarter,
    })
    .from(quarterlyOutcomes)
    .where(isNull(quarterlyOutcomes.archivedAt));
  const placeable = await tx
    .select({ id: notes.id })
    .from(notes)
    .where(inArray(notes.state, ['backlog', 'to_carry']));
  return {
    today: todayIn(timezone, now),
    yearGoalIds: years.map((goal) => goal.id),
    outcomes,
    planned: planned
      ? {
          goalIds: goals.map((goal) => goal.id),
          outcomeIds: goals.map((goal) => goal.outcomeId),
          plannedMinutes: await plannedMinutes(tx, planned.id),
        }
      : null,
    otherSprints: allSprints.filter((sprint) => sprint !== planned).map(datesOf),
    placeableNoteIds: placeable.map((note) => note.id),
  };
}

export const settingsOf = (sprint: Omit<SprintSettings, 'startsOn'> & { startsOn: string }) => ({
  ...datesOf(sprint),
  name: sprint.name,
  availableMinutes: sprint.availableMinutes,
  lifeAdminMinutes: sprint.lifeAdminMinutes,
  plannedPercent: sprint.plannedPercent,
  goalLimit: sprint.goalLimit,
  doingLimit: sprint.doingLimit,
});

/** Settings come with the first plan. Later plans copy the last sprint. */
export const openPlanInput = z.object({ settings: z.object(sprintFields).optional() });
export async function openPlan(
  { settings }: z.output<typeof openPlanInput>,
  { tx, planner, audit }: MutationContext,
) {
  const [open] = await tx
    .select()
    .from(planningSessions)
    .where(eq(planningSessions.status, 'open'));
  if (open) {
    return reject({ code: 'conflict', message: 'A plan is already open.', latest: null });
  }
  const [latest] = await tx.select().from(sprints).orderBy(desc(sprints.startsOn)).limit(1);
  const today = todayIn(planner.timezone, new Date());
  const last = latest
    ? settingsOf(latest)
    : { ...SPRINT_DEFAULTS, availableMinutes: 0, lifeAdminMinutes: 0 };
  const next = { name: null, startsOn: nextSprintStart(today, latest ? datesOf(latest) : null) };
  const draft: Draft = {
    ...last,
    ...(latest?.status === 'planned' ? datesOf(latest) : next),
    ...settings,
    items: [],
    suggestions: [],
  };
  if (settings) must(checkSettings(draft, { goals: 0, doing: 0 }));
  const [session] = await tx.insert(planningSessions).values({ headVersion: 1 }).returning();
  await tx
    .insert(draftVersions)
    .values({ sessionId: present(session).id, number: 1, cause: 'owner', content: draft });
  await audit({
    action: 'plan_opened',
    entity: 'plan',
    entityId: present(session).id,
    before: null,
    after: { version: 1 },
  });
  return { id: present(session).id };
}

export async function findOpen(tx: Transaction, input: z.output<typeof sessionInput>) {
  const [session] = await tx
    .select()
    .from(planningSessions)
    .where(eq(planningSessions.id, input.sessionId));
  if (session?.status !== 'open') return notFound('plan');
  const head = await loadDraft(tx, session.id, session.headVersion);
  if (session.headVersion !== input.expectedVersion) {
    reject({
      code: 'conflict',
      message: 'The draft changed somewhere else.',
      latest: { version: session.headVersion, draft: head.draft },
    });
  }
  return { session, head };
}

export async function saveDraft(
  tx: Transaction,
  session: { id: string; headVersion: number },
  cause: 'owner' | 'claude',
  content: Draft,
) {
  const number = session.headVersion + 1;
  await tx.insert(draftVersions).values({ sessionId: session.id, number, cause, content });
  await tx
    .update(planningSessions)
    .set({ headVersion: number })
    .where(eq(planningSessions.id, session.id));
  return number;
}

export const editPlanInput = sessionInput.extend({
  change: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('sprint'), settings: z.strictObject(sprintFields) }),
    z.strictObject({ type: z.literal('put'), item: draftItem }),
    z.strictObject({ type: z.literal('decide'), itemId: id, status: base.status }),
    z.strictObject({ type: z.literal('revise'), itemId: id, accept: z.boolean() }),
    z.strictObject({ type: z.literal('remove'), itemId: id }),
  ]),
});
export async function editPlan(
  input: z.output<typeof editPlanInput>,
  { tx, audit }: MutationContext,
) {
  const { session, head } = await findOpen(tx, input);
  const draft = must(changeDraft(head.draft, input.change));
  if (!draftContent.safeParse(draft).success) {
    reject({ code: 'invalid_input', message: 'A draft can hold at most 100 items.' });
  }
  const number = await saveDraft(tx, session, 'owner', draft);
  await audit({
    action: `plan_${input.change.type}`,
    entity: 'plan',
    entityId: session.id,
    before: { version: session.headVersion },
    after: { version: number },
  });
  return { version: number };
}

export const planInput = sessionInput;
export async function abandonPlan(
  input: z.output<typeof planInput>,
  { tx, audit }: MutationContext,
) {
  const { session } = await findOpen(tx, input);
  await tx
    .update(planningSessions)
    .set({ status: 'abandoned' })
    .where(eq(planningSessions.id, session.id));
  await audit({
    action: 'plan_abandoned',
    entity: 'plan',
    entityId: session.id,
    before: { status: 'open', version: session.headVersion },
    after: { status: 'abandoned' },
  });
  return { id: session.id };
}

/** Turns one exact draft version into a sprint, or adds it to the planned sprint. */
export async function commitPlan(
  input: z.output<typeof planInput>,
  { tx, planner, audit }: MutationContext,
  now = new Date(),
) {
  const { session, head } = await findOpen(tx, input);
  const { draft } = head;
  const items = must(checkCommit(draft, await loadDraftContext(tx, planner.timezone, now)));
  const created = async (entity: string, row: { id: string }) =>
    audit({ action: `${entity}_planned`, entity, entityId: row.id, before: null, after: row });

  for (const item of items) {
    if (item.kind !== 'year_goal') continue;
    const { id: rowId, title, why, year: goalYear } = item;
    const values = { id: rowId, title, why, year: goalYear };
    const [row] = await tx.insert(yearGoals).values(values).returning();
    await created('year_goal', present(row));
  }
  for (const item of items) {
    if (item.kind !== 'outcome') continue;
    const { id: rowId, title, yearGoalId, year: outcomeYear, quarter } = item;
    const values = { id: rowId, title, yearGoalId, year: outcomeYear, quarter };
    const [row] = await tx.insert(quarterlyOutcomes).values(values).returning();
    await created('outcome', present(row));
  }

  const fields = settingsOf(draft);
  const [planned] = await tx.select().from(sprints).where(eq(sprints.status, 'planned'));
  const [sprint] = planned
    ? await tx
        .update(sprints)
        .set({ ...fields, version: planned.version + 1 })
        .where(eq(sprints.id, planned.id))
        .returning()
    : await tx.insert(sprints).values(fields).returning();
  await audit({
    action: planned ? 'sprint_replanned' : 'sprint_planned',
    entity: 'sprint',
    entityId: present(sprint).id,
    before: planned ?? null,
    after: sprint,
  });

  const slots = (
    await tx
      .select({ slot: sprintGoals.slot })
      .from(sprintGoals)
      .where(eq(sprintGoals.sprintId, present(sprint).id))
  ).map((goal) => goal.slot);
  for (const item of items) {
    if (item.kind !== 'goal') continue;
    const slot = must(freeGoalSlot(slots, draft.goalLimit));
    slots.push(slot);
    const { id: rowId, title, doneStatement, outcomeId } = item;
    const values = {
      id: rowId,
      sprintId: present(sprint).id,
      slot,
      title,
      doneStatement,
      outcomeId,
    };
    const [row] = await tx.insert(sprintGoals).values(values).returning();
    await created('sprint_goal', present(row));
  }

  for (const item of items) {
    if (item.kind !== 'note') continue;
    const { title, estimateMinutes, doneTest } = item;
    const content = { title, estimateMinutes, doneTest, state: 'in_sprint' as const };
    const [before] = item.noteId
      ? await tx.select().from(notes).where(eq(notes.id, item.noteId))
      : [];
    const [note] = before
      ? await tx
          .update(notes)
          .set({ ...content, version: before.version + 1 })
          .where(eq(notes.id, before.id))
          .returning()
      : await tx
          .insert(notes)
          .values({ id: item.id, ...content })
          .returning();
    const placement = await insertPlacement(tx, {
      noteId: present(note).id,
      sprintId: present(sprint).id,
      goalId: item.goalId,
      title,
      estimateMinutes,
      doneTest,
    });
    await audit({
      action: 'note_planned',
      entity: 'note',
      entityId: present(note).id,
      before: before ?? null,
      after: { ...note, placement },
    });
  }

  await tx
    .update(planningSessions)
    .set({ status: 'committed' })
    .where(eq(planningSessions.id, session.id));
  await tx.insert(sprintCommits).values({ sprintId: present(sprint).id, draftVersionId: head.id });
  await audit({
    action: 'plan_committed',
    entity: 'plan',
    entityId: session.id,
    before: { status: 'open', version: session.headVersion },
    after: { status: 'committed', sprintId: present(sprint).id },
  });
  return { sprintId: present(sprint).id };
}

const texts = { id, expectedVersion: z.int().positive(), title: titleText };
export const editHierarchyInput = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('year_goal'), ...texts, why: longText, archived: z.boolean() }),
  z.strictObject({ kind: z.literal('outcome'), ...texts, archived: z.boolean() }),
]);
export async function editHierarchy(
  input: z.output<typeof editHierarchyInput>,
  { tx, audit }: MutationContext,
) {
  const archivedAt = input.archived ? new Date() : null;
  const table = input.kind === 'year_goal' ? yearGoals : quarterlyOutcomes;
  const [before] = await tx.select().from(table).where(eq(table.id, input.id));
  if (!before) return notFound('goal');
  if (before.version !== input.expectedVersion) {
    reject({ code: 'conflict', message: 'This changed somewhere else.', latest: before });
  }
  if (input.kind === 'year_goal' && input.archived) {
    const live = await tx.$count(
      quarterlyOutcomes,
      and(eq(quarterlyOutcomes.yearGoalId, input.id), isNull(quarterlyOutcomes.archivedAt)),
    );
    if (live > 0) {
      reject({ code: 'draft_parent', message: 'Archive its quarterly outcomes first.' });
    }
  }
  if (input.kind === 'outcome' && input.archived) {
    const [used] = await tx
      .select({ title: sprintGoals.title })
      .from(sprintGoals)
      .innerJoin(sprints, eq(sprints.id, sprintGoals.sprintId))
      .where(and(eq(sprintGoals.outcomeId, input.id), ne(sprints.status, 'closed')));
    if (used) {
      reject({ code: 'draft_parent', message: `"${used.title}" in an open sprint depends on it.` });
    }
  }
  const change = { title: input.title, archivedAt, version: before.version + 1 };
  const [saved] =
    input.kind === 'year_goal'
      ? await tx
          .update(yearGoals)
          .set({ ...change, why: input.why })
          .where(eq(yearGoals.id, input.id))
          .returning()
      : await tx
          .update(quarterlyOutcomes)
          .set(change)
          .where(eq(quarterlyOutcomes.id, input.id))
          .returning();
  await audit({
    action: input.archived ? `${input.kind}_archived` : `${input.kind}_edited`,
    entity: input.kind,
    entityId: input.id,
    before,
    after: saved,
  });
  return { version: present(saved).version };
}
