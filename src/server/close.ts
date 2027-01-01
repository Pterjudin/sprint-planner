import 'server-only';
import { and, asc, count, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Transaction } from '@/db/client';
import { notes, sprintGoals, sprintNotes, sprintReviews, sprints } from '@/db/schema';
import { daysBetween, sprintEnd, todayIn } from '@/domain/dates';
import { checkClose, type CloseDecision } from '@/domain/sprint';
import { datesOf, notFound } from './board';
import { checkVersion, must, present, type MutationContext } from './mutate';

const id = z.uuid();
const version = z.int().positive();
const reviewText = z.string().trim().max(1000);

export const closeSprintInput = z.object({
  sprintId: id,
  expectedVersion: version,
  goals: z.array(z.object({ goalId: id, expectedVersion: version, met: z.boolean() })).max(6),
  decisions: z
    .array(
      z.object({
        noteId: id,
        expectedVersion: version,
        decision: z.enum(['carry', 'backlog', 'drop']),
        reason: reviewText,
      }),
    )
    .max(500),
  slipped: reviewText,
  why: reviewText,
  nextChange: reviewText,
  closeEarly: z.boolean(),
});

/** Every note still placed in the sprint, with how often it has been carried in its life. */
export async function openPlacements(tx: Transaction, sprintId: string) {
  const rows = await tx
    .select({ placement: sprintNotes, note: notes })
    .from(sprintNotes)
    .innerJoin(notes, eq(notes.id, sprintNotes.noteId))
    .where(and(eq(sprintNotes.sprintId, sprintId), isNull(sprintNotes.outcome)))
    .orderBy(asc(sprintNotes.position), asc(sprintNotes.createdAt));
  const noteIds = rows.map(({ note }) => note.id);
  const carried = await tx
    .select({ noteId: sprintNotes.noteId, times: count() })
    .from(sprintNotes)
    .where(and(inArray(sprintNotes.noteId, noteIds), eq(sprintNotes.outcome, 'carried')))
    .groupBy(sprintNotes.noteId);
  return rows.map((row) => ({
    ...row,
    done: row.placement.columnKind === 'done',
    timesCarried: carried.find(({ noteId }) => noteId === row.note.id)?.times ?? 0,
  }));
}

const RESULTS = {
  done: { outcome: 'done', state: 'archived' },
  carry: { outcome: 'carried', state: 'to_carry' },
  backlog: { outcome: 'returned', state: 'backlog' },
  drop: { outcome: 'dropped', state: 'archived' },
} as const;

export async function closeSprint(
  input: z.output<typeof closeSprintInput>,
  { tx, planner, audit }: MutationContext,
  now = new Date(),
) {
  const [sprint] = await tx.select().from(sprints).where(eq(sprints.id, input.sprintId));
  if (!sprint) return notFound('sprint');
  checkVersion(input.expectedVersion, sprint);
  const goals = await tx.select().from(sprintGoals).where(eq(sprintGoals.sprintId, sprint.id));
  const placed = await openPlacements(tx, sprint.id);
  for (const { goalId, expectedVersion } of input.goals) {
    const goal = goals.find((row) => row.id === goalId);
    if (!goal) return notFound('goal');
    checkVersion(expectedVersion, goal);
  }
  for (const { noteId, expectedVersion } of input.decisions) {
    const open = placed.find(({ note }) => note.id === noteId);
    if (open) checkVersion(expectedVersion, open.note);
  }

  const { slipped, why, nextChange } = input;
  const decisions: CloseDecision[] = input.decisions;
  must(
    checkClose({
      status: sprint.status,
      goals: goals.map((goal) => ({
        id: goal.id,
        met: input.goals.find(({ goalId }) => goalId === goal.id)?.met ?? null,
      })),
      notes: placed.map(({ note, done, timesCarried }) => ({ id: note.id, done, timesCarried })),
      decisions,
      review: { slipped, why, nextChange },
      daysLeft: daysBetween(todayIn(planner.timezone, now), sprintEnd(datesOf(sprint))),
      closeEarly: input.closeEarly,
    }),
  );

  for (const { goalId, met } of input.goals) {
    const before = present(goals.find((goal) => goal.id === goalId));
    const [after] = await tx
      .update(sprintGoals)
      .set({ met, version: before.version + 1 })
      .where(eq(sprintGoals.id, goalId))
      .returning();
    await audit({
      action: met ? 'goal_closed_met' : 'goal_closed_not_met',
      entity: 'sprint_goal',
      entityId: goalId,
      before,
      after,
    });
  }

  for (const { note, placement, done } of placed) {
    const decision = input.decisions.find(({ noteId }) => noteId === note.id);
    const { outcome, state } = RESULTS[done ? 'done' : present(decision).decision];
    const carryReason = outcome === 'carried' ? decision?.reason || null : null;
    const [after] = await tx
      .update(sprintNotes)
      .set({ outcome, carryReason, version: placement.version + 1 })
      .where(eq(sprintNotes.id, placement.id))
      .returning();
    await tx
      .update(notes)
      .set({ state, version: note.version + 1 })
      .where(eq(notes.id, note.id));
    await audit({
      action: `note_closed_${outcome}`,
      entity: 'note',
      entityId: note.id,
      before: { state: note.state, placement },
      after: { state, placement: after },
    });
  }

  const [review] = await tx
    .insert(sprintReviews)
    .values({ sprintId: sprint.id, slipped, why, nextChange })
    .returning();
  // Last, because the database refuses every change to a closed sprint.
  const [closed] = await tx
    .update(sprints)
    .set({ status: 'closed', closedAt: now, version: sprint.version + 1 })
    .where(eq(sprints.id, sprint.id))
    .returning();
  await audit({
    action: 'sprint_closed',
    entity: 'sprint',
    entityId: sprint.id,
    before: sprint,
    after: { ...closed, review },
  });
  return { sprintId: sprint.id };
}
