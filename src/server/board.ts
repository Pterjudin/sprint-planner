import 'server-only';
import { and, asc, count, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Transaction } from '@/db/client';
import {
  boardColumns,
  notes,
  quarterlyOutcomes,
  sprintGoals,
  sprintNotes,
  sprints,
} from '@/db/schema';
import {
  checkColumnName,
  checkEnterSprint,
  checkEstimateChange,
  checkMove,
  checkRemoveColumn,
} from '@/domain/board';
import { checkCapacity } from '@/domain/capacity';
import {
  parseIsoDate,
  sprintTouchesQuarter,
  todayIn,
  type IsoDate,
  type SprintDates,
} from '@/domain/dates';
import { checkActivation, checkSettings, checkSprintDates } from '@/domain/sprint';
import { checkVersion, must, present, reject, type MutationContext } from './mutate';

const id = z.uuid();
const version = z.int().positive();
export const titleText = z.string().trim().min(1).max(200);
export const longText = z.string().trim().min(1).max(1000);
export const isoDate = z.string().transform((value, context): IsoDate => {
  const parsed = parseIsoDate(value);
  if (parsed.ok) return parsed.value;
  context.addIssue({ code: 'custom', message: parsed.error.message });
  return z.NEVER;
});
const estimate = z.int().min(15).max(240);

/** Only shapes. `checkSettings` holds the rules, and explains each refusal. */
export const sprintFields = {
  name: z
    .string()
    .trim()
    .max(200)
    .transform((name) => name || null)
    .nullable(),
  startsOn: isoDate,
  weeks: z.int(),
  availableMinutes: z.int(),
  lifeAdminMinutes: z.int(),
  plannedPercent: z.int(),
  goalLimit: z.int(),
  doingLimit: z.int(),
};

export const datesOf = (sprint: { startsOn: string; weeks: number }): SprintDates => ({
  startsOn: sprint.startsOn as IsoDate,
  weeks: sprint.weeks,
});

export const notFound = (what: string) =>
  reject({ code: 'not_found', message: `That ${what} no longer exists.` });

const openIn = (sprintId: string) =>
  and(eq(sprintNotes.sprintId, sprintId), isNull(sprintNotes.outcome));

export async function plannedMinutes(tx: Transaction, sprintId: string): Promise<number> {
  const [row] = await tx
    .select({ total: sql<number>`coalesce(sum(${sprintNotes.estimateMinutes}), 0)::int` })
    .from(sprintNotes)
    .where(openIn(sprintId));
  return row?.total ?? 0;
}

async function findNote(tx: Transaction, noteId: string, expectedVersion: number) {
  const [note] = await tx.select().from(notes).where(eq(notes.id, noteId));
  if (!note || note.state === 'archived') return notFound('note');
  checkVersion(expectedVersion, note);
  const [placement] = await tx
    .select()
    .from(sprintNotes)
    .where(and(eq(sprintNotes.noteId, noteId), isNull(sprintNotes.outcome)));
  return { note, placement };
}

async function findSprint(tx: Transaction, sprintId: string) {
  const [sprint] = await tx.select().from(sprints).where(eq(sprints.id, sprintId));
  return sprint ?? notFound('sprint');
}

async function findColumn(tx: Transaction, columnId: string) {
  const [column] = await tx
    .select()
    .from(boardColumns)
    .where(and(eq(boardColumns.id, columnId), isNull(boardColumns.archivedAt)));
  return column ?? notFound('column');
}

async function firstColumn(tx: Transaction) {
  const [column] = await tx.select().from(boardColumns).where(eq(boardColumns.kind, 'this_sprint'));
  if (!column) throw new Error('The This Sprint column is missing.');
  return column;
}

export type NewPlacement = {
  noteId: string;
  sprintId: string;
  goalId: string;
  title: string;
  estimateMinutes: number;
  doneTest: string;
};

/** Writes only. The caller has already checked the limits. */
export async function insertPlacement(tx: Transaction, placement: NewPlacement) {
  const column = await firstColumn(tx);
  const [{ next } = { next: 0 }] = await tx
    .select({ next: sql<number>`coalesce(max(${sprintNotes.position}) + 1, 0)::int` })
    .from(sprintNotes)
    .where(and(openIn(placement.sprintId), eq(sprintNotes.columnId, column.id)));
  const [saved] = await tx
    .insert(sprintNotes)
    .values({ ...placement, columnId: column.id, columnKind: column.kind, position: next })
    .returning();
  return present(saved);
}

async function enterSprint(
  { tx, audit }: MutationContext,
  note: typeof notes.$inferSelect,
  goalId: string,
) {
  const [goal] = await tx.select().from(sprintGoals).where(eq(sprintGoals.id, goalId));
  if (!goal) return notFound('goal');
  const sprint = await findSprint(tx, goal.sprintId);
  if (sprint.status === 'closed') {
    reject({ code: 'sprint_not_active', message: 'That sprint is closed.' });
  }
  const ready = must(
    checkEnterSprint({
      note,
      goalSprintId: goal.sprintId,
      sprintId: sprint.id,
      hours: sprint,
      plannedMinutes: await plannedMinutes(tx, sprint.id),
    }),
  );
  const placement = await insertPlacement(tx, {
    ...ready,
    noteId: note.id,
    sprintId: sprint.id,
    goalId,
    title: note.title,
  });
  const [saved] = await tx
    .update(notes)
    .set({ state: 'in_sprint', version: note.version + 1 })
    .where(eq(notes.id, note.id))
    .returning();
  await audit({
    action: 'note_entered_sprint',
    entity: 'note',
    entityId: note.id,
    before: note,
    after: { ...saved, placement },
  });
  return present(saved);
}

const noteFields = {
  title: titleText,
  estimateMinutes: estimate.nullable(),
  doneTest: longText.nullable(),
  color: z.int().min(1).max(6).nullable(),
};

export const addNoteInput = z.object({ ...noteFields, goalId: id.nullable() });
export async function addNote(input: z.output<typeof addNoteInput>, context: MutationContext) {
  const { goalId, ...fields } = input;
  const [note] = await context.tx.insert(notes).values(fields).returning();
  await context.audit({
    action: 'note_added',
    entity: 'note',
    entityId: present(note).id,
    before: null,
    after: note,
  });
  if (goalId) await enterSprint(context, present(note), goalId);
  return { id: present(note).id };
}

/** Saves the note's text and, when a goal is given, its place in that goal's sprint. */
export const editNoteInput = z.object({
  noteId: id,
  expectedVersion: version,
  ...noteFields,
  goalId: id.nullable(),
});
export async function editNote(input: z.output<typeof editNoteInput>, context: MutationContext) {
  const { tx, audit } = context;
  const { note, placement } = await findNote(tx, input.noteId, input.expectedVersion);
  const fields = {
    title: input.title,
    estimateMinutes: input.estimateMinutes,
    doneTest: input.doneTest,
    color: input.color,
  };
  let placed = null;
  if (placement) {
    const sprint = await findSprint(tx, placement.sprintId);
    if (input.estimateMinutes === null || input.doneTest === null) {
      return reject({
        code: 'note_not_ready',
        message: 'A note in a sprint needs an estimate and a "done" test.',
      });
    }
    if (input.estimateMinutes !== placement.estimateMinutes) {
      must(
        checkEstimateChange({
          kind: placement.columnKind,
          currentMinutes: placement.estimateMinutes,
          nextMinutes: input.estimateMinutes,
          hours: sprint,
          plannedMinutes: await plannedMinutes(tx, sprint.id),
        }),
      );
    }
    const goalId = input.goalId ?? placement.goalId;
    const [goal] = await tx.select().from(sprintGoals).where(eq(sprintGoals.id, goalId));
    if (goal?.sprintId !== sprint.id) {
      reject({ code: 'goal_not_in_sprint', message: 'Choose a goal from this sprint.' });
    }
    [placed] = await tx
      .update(sprintNotes)
      .set({
        title: input.title,
        estimateMinutes: input.estimateMinutes,
        doneTest: input.doneTest,
        goalId,
        version: placement.version + 1,
      })
      .where(eq(sprintNotes.id, placement.id))
      .returning();
  }
  const [saved] = await tx
    .update(notes)
    .set({ ...fields, version: note.version + 1 })
    .where(eq(notes.id, note.id))
    .returning();
  await audit({
    action: 'note_edited',
    entity: 'note',
    entityId: note.id,
    before: { ...note, placement },
    after: { ...saved, placement: placed },
  });
  if (!placement && input.goalId) await enterSprint(context, present(saved), input.goalId);
  return { id: note.id };
}

export const moveNoteInput = z.object({
  noteId: id,
  expectedVersion: version,
  columnId: id,
  /** The note it should sit above, or null for the end of the column. */
  beforeNoteId: id.nullable(),
});
export async function moveNote(
  input: z.output<typeof moveNoteInput>,
  { tx, audit }: MutationContext,
) {
  const { note, placement } = await findNote(tx, input.noteId, input.expectedVersion);
  if (!placement) {
    return reject({ code: 'move_invalid', message: 'Add this note to the sprint first.' });
  }
  const sprint = await findSprint(tx, placement.sprintId);
  const column = await findColumn(tx, input.columnId);
  const others = await tx
    .select()
    .from(sprintNotes)
    .where(and(openIn(sprint.id), ne(sprintNotes.id, placement.id)))
    .orderBy(asc(sprintNotes.position), asc(sprintNotes.createdAt));

  const stays = column.id === placement.columnId;
  const move = stays
    ? { doingSlot: placement.doingSlot, clearsBlocked: false }
    : must(
        checkMove({
          sprintActive: sprint.status === 'active',
          from: { kind: placement.columnKind, doingSlot: placement.doingSlot },
          to: column.kind,
          usedDoingSlots: others.flatMap((other) => other.doingSlot ?? []),
          doingLimit: sprint.doingLimit,
        }),
      );

  const inColumn = others.filter((other) => other.columnId === column.id);
  const before = inColumn.findIndex((other) => other.noteId === input.beforeNoteId);
  const position = before === -1 ? inColumn.length : before;
  for (const [index, other] of inColumn.entries()) {
    const shifted = index < position ? index : index + 1;
    if (other.position !== shifted) {
      await tx.update(sprintNotes).set({ position: shifted }).where(eq(sprintNotes.id, other.id));
    }
  }
  const [moved] = await tx
    .update(sprintNotes)
    .set({
      columnId: column.id,
      columnKind: column.kind,
      doingSlot: move.doingSlot,
      position,
      blockedReason: move.clearsBlocked ? null : placement.blockedReason,
      version: placement.version + 1,
    })
    .where(eq(sprintNotes.id, placement.id))
    .returning();
  await tx
    .update(notes)
    .set({ version: note.version + 1 })
    .where(eq(notes.id, note.id));
  await audit({
    action: placement.columnKind === 'done' && !stays ? 'note_reopened' : 'note_moved',
    entity: 'note',
    entityId: note.id,
    before: placement,
    after: moved,
  });
  return { version: note.version + 1 };
}

async function returnPlacement(
  { tx, audit }: MutationContext,
  note: typeof notes.$inferSelect,
  placement: typeof sprintNotes.$inferSelect,
) {
  must(
    checkMove({
      // A planned sprint can still be rearranged, so leaving it is always allowed.
      sprintActive: true,
      from: { kind: placement.columnKind, doingSlot: placement.doingSlot },
      to: 'backlog',
      usedDoingSlots: [],
      doingLimit: 0,
    }),
  );
  const [removed] = await tx
    .update(sprintNotes)
    .set({ outcome: 'removed', version: placement.version + 1 })
    .where(eq(sprintNotes.id, placement.id))
    .returning();
  await tx
    .update(notes)
    .set({ state: 'backlog', version: note.version + 1 })
    .where(eq(notes.id, note.id));
  await audit({
    action: 'note_returned_to_backlog',
    entity: 'note',
    entityId: note.id,
    before: placement,
    after: removed,
  });
}

export const noteInput = z.object({ noteId: id, expectedVersion: version });
export type NoteInput = z.output<typeof noteInput>;

/** From a sprint, or from the "to carry" list. */
export async function returnNote(input: z.output<typeof noteInput>, context: MutationContext) {
  const { tx, audit } = context;
  const { note, placement } = await findNote(tx, input.noteId, input.expectedVersion);
  if (placement) {
    await returnPlacement(context, note, placement);
  } else {
    await tx
      .update(notes)
      .set({ state: 'backlog', version: note.version + 1 })
      .where(eq(notes.id, note.id));
    await audit({
      action: 'note_returned_to_backlog',
      entity: 'note',
      entityId: note.id,
      before: { state: note.state },
      after: { state: 'backlog' },
    });
  }
  return { version: note.version + 1 };
}

export async function archiveNote(
  input: z.output<typeof noteInput>,
  { tx, audit }: MutationContext,
) {
  const { note, placement } = await findNote(tx, input.noteId, input.expectedVersion);
  if (placement) {
    reject({
      code: 'move_invalid',
      message: 'Return the note to the backlog before archiving it.',
    });
  }
  await tx
    .update(notes)
    .set({ state: 'archived', version: note.version + 1 })
    .where(eq(notes.id, note.id));
  await audit({
    action: 'note_archived',
    entity: 'note',
    entityId: note.id,
    before: { state: note.state },
    after: { state: 'archived' },
  });
  return { id: note.id };
}

export const blockNoteInput = noteInput.extend({
  reason: z.string().trim().min(1).max(200).nullable(),
});
export async function blockNote(
  input: z.output<typeof blockNoteInput>,
  { tx, audit }: MutationContext,
) {
  const { note, placement } = await findNote(tx, input.noteId, input.expectedVersion);
  if (!placement || placement.columnKind === 'done') {
    return reject({
      code: 'move_invalid',
      message: 'Only unfinished sprint notes can be blocked.',
    });
  }
  const [saved] = await tx
    .update(sprintNotes)
    .set({ blockedReason: input.reason, version: placement.version + 1 })
    .where(eq(sprintNotes.id, placement.id))
    .returning();
  await tx
    .update(notes)
    .set({ version: note.version + 1 })
    .where(eq(notes.id, note.id));
  await audit({
    action: input.reason ? 'note_blocked' : 'note_unblocked',
    entity: 'note',
    entityId: note.id,
    before: placement,
    after: saved,
  });
  return { version: note.version + 1 };
}

const liveColumns = (tx: Transaction) =>
  tx
    .select()
    .from(boardColumns)
    .where(isNull(boardColumns.archivedAt))
    .orderBy(asc(boardColumns.position));

export const addColumnInput = z.object({ name: z.string().max(200) });
export async function addColumn(
  input: z.output<typeof addColumnInput>,
  { tx, audit }: MutationContext,
) {
  const columns = await liveColumns(tx);
  const name = must(
    checkColumnName(
      input.name,
      columns.map((column) => column.name),
    ),
  );
  const last = Math.max(
    0,
    ...columns.filter((column) => column.kind !== 'done').map((column) => column.position),
  );
  const [saved] = await tx
    .insert(boardColumns)
    .values({ kind: 'custom', name, position: last + 1000 })
    .returning();
  await audit({
    action: 'column_added',
    entity: 'column',
    entityId: present(saved).id,
    before: null,
    after: saved,
  });
  return { id: present(saved).id };
}

const customOnly = (kind: string) => {
  if (kind !== 'custom') {
    reject({ code: 'column_fixed', message: 'The four core columns keep their name.' });
  }
};

const columnInput = z.object({ columnId: id, expectedVersion: version });
export const renameColumnInput = columnInput.extend({ name: z.string().max(200) });
export async function renameColumn(
  input: z.output<typeof renameColumnInput>,
  { tx, audit }: MutationContext,
) {
  const column = await findColumn(tx, input.columnId);
  checkVersion(input.expectedVersion, column);
  customOnly(column.kind);
  const others = (await liveColumns(tx)).filter((other) => other.id !== column.id);
  const name = must(
    checkColumnName(
      input.name,
      others.map((other) => other.name),
    ),
  );
  const [saved] = await tx
    .update(boardColumns)
    .set({ name, version: column.version + 1 })
    .where(eq(boardColumns.id, column.id))
    .returning();
  await audit({
    action: 'column_renamed',
    entity: 'column',
    entityId: column.id,
    before: column,
    after: saved,
  });
  return { version: present(saved).version };
}

/** Swaps a custom column with its neighbour. This Sprint stays first and Done stays last. */
export const shiftColumnInput = columnInput.extend({ direction: z.enum(['left', 'right']) });
export async function shiftColumn(
  input: z.output<typeof shiftColumnInput>,
  { tx, audit }: MutationContext,
) {
  const column = await findColumn(tx, input.columnId);
  checkVersion(input.expectedVersion, column);
  if (column.kind !== 'custom' && column.kind !== 'doing') {
    reject({ code: 'column_fixed', message: 'This Sprint stays first and Done stays last.' });
  }
  const middle = (await liveColumns(tx)).filter(
    ({ kind }) => kind === 'custom' || kind === 'doing',
  );
  const index = middle.findIndex((other) => other.id === column.id);
  const neighbour = middle[index + (input.direction === 'left' ? -1 : 1)];
  if (!neighbour) {
    return reject({ code: 'move_invalid', message: 'It cannot move any further.' });
  }
  for (const [moved, position] of [
    [column, neighbour.position],
    [neighbour, column.position],
  ] as const) {
    await tx
      .update(boardColumns)
      .set({ position, version: moved.version + 1 })
      .where(eq(boardColumns.id, moved.id));
  }
  await audit({
    action: 'column_moved',
    entity: 'column',
    entityId: column.id,
    before: { position: column.position, swappedWith: neighbour.id },
    after: { position: neighbour.position },
  });
  return { version: column.version + 1 };
}

export const removeColumnInput = columnInput;
export async function removeColumn(
  input: z.output<typeof removeColumnInput>,
  { tx, audit }: MutationContext,
) {
  const column = await findColumn(tx, input.columnId);
  checkVersion(input.expectedVersion, column);
  const [held] = await tx
    .select({ notes: count() })
    .from(sprintNotes)
    .where(and(eq(sprintNotes.columnId, column.id), isNull(sprintNotes.outcome)));
  must(checkRemoveColumn(column.kind, held?.notes ?? 0));
  const [saved] = await tx
    .update(boardColumns)
    .set({ archivedAt: new Date(), version: column.version + 1 })
    .where(eq(boardColumns.id, column.id))
    .returning();
  await audit({
    action: 'column_removed',
    entity: 'column',
    entityId: column.id,
    before: column,
    after: saved,
  });
  return { id: column.id };
}

const sprintInput = z.object({ sprintId: id, expectedVersion: version });

export const startSprintInput = sprintInput;
export async function startSprint(
  input: z.output<typeof startSprintInput>,
  { tx, planner, audit }: MutationContext,
  now = new Date(),
) {
  const sprint = await findSprint(tx, input.sprintId);
  checkVersion(input.expectedVersion, sprint);
  const active = await tx.$count(sprints, eq(sprints.status, 'active'));
  must(
    checkActivation({
      status: sprint.status,
      dates: datesOf(sprint),
      today: todayIn(planner.timezone, now),
      anotherSprintIsActive: active > 0,
      notesToCarry: await tx.$count(notes, eq(notes.state, 'to_carry')),
      hours: sprint,
      plannedMinutes: await plannedMinutes(tx, sprint.id),
    }),
  );
  const [saved] = await tx
    .update(sprints)
    .set({ status: 'active', activatedAt: now, version: sprint.version + 1 })
    .where(eq(sprints.id, sprint.id))
    .returning();
  await audit({
    action: 'sprint_started',
    entity: 'sprint',
    entityId: sprint.id,
    before: sprint,
    after: saved,
  });
  return { version: present(saved).version };
}

/** Settings, and the notes that no longer fit, as one change. */
export const editSprintInput = sprintInput.extend({
  ...sprintFields,
  returnNoteIds: z.array(id).max(200),
});
export async function editSprint(
  input: z.output<typeof editSprintInput>,
  context: MutationContext,
) {
  const { tx, audit } = context;
  const { sprintId, expectedVersion, returnNoteIds, ...settings } = input;
  const sprint = await findSprint(tx, sprintId);
  checkVersion(expectedVersion, sprint);
  if (sprint.status === 'closed') {
    reject({ code: 'sprint_not_active', message: 'That sprint is closed.' });
  }
  if (settings.startsOn !== sprint.startsOn || settings.weeks !== sprint.weeks) {
    if (sprint.status !== 'planned') {
      reject({ code: 'sprint_not_planned', message: 'A sprint keeps its dates once it starts.' });
    }
    await checkNewDates(tx, sprint.id, datesOf(settings));
  }
  const leaving = returnNoteIds.length
    ? await tx
        .select()
        .from(sprintNotes)
        .innerJoin(notes, eq(notes.id, sprintNotes.noteId))
        .where(and(openIn(sprint.id), inArray(sprintNotes.noteId, returnNoteIds)))
    : [];
  if (leaving.length !== new Set(returnNoteIds).size) notFound('note');
  for (const row of leaving) await returnPlacement(context, row.notes, row.sprint_notes);
  must(
    checkSettings(settings, {
      goals: await tx.$count(sprintGoals, eq(sprintGoals.sprintId, sprint.id)),
      doing: await tx.$count(
        sprintNotes,
        and(openIn(sprint.id), eq(sprintNotes.columnKind, 'doing')),
      ),
    }),
  );
  must(checkCapacity(settings, await plannedMinutes(tx, sprint.id)));
  const [saved] = await tx
    .update(sprints)
    .set({ ...settings, version: sprint.version + 1 })
    .where(eq(sprints.id, sprint.id))
    .returning();
  await audit({
    action: 'sprint_edited',
    entity: 'sprint',
    entityId: sprint.id,
    before: sprint,
    after: saved,
  });
  return { version: present(saved).version };
}

async function checkNewDates(tx: Transaction, sprintId: string, dates: SprintDates) {
  const others = await tx
    .select({ startsOn: sprints.startsOn, weeks: sprints.weeks })
    .from(sprints)
    .where(ne(sprints.id, sprintId));
  must(checkSprintDates(dates, others.map(datesOf)));
  const outcomes = await tx
    .select({
      title: sprintGoals.title,
      year: quarterlyOutcomes.year,
      quarter: quarterlyOutcomes.quarter,
    })
    .from(sprintGoals)
    .innerJoin(quarterlyOutcomes, eq(quarterlyOutcomes.id, sprintGoals.outcomeId))
    .where(eq(sprintGoals.sprintId, sprintId));
  const stranded = outcomes.find((outcome) => !sprintTouchesQuarter(dates, outcome));
  if (stranded) {
    reject({
      code: 'outcome_quarter',
      message: `"${stranded.title}" belongs to a quarter those dates do not touch.`,
    });
  }
}

export const editGoalInput = z.object({
  goalId: id,
  expectedVersion: version,
  title: titleText,
  doneStatement: longText,
  met: z.boolean(),
});
export async function editGoal(
  input: z.output<typeof editGoalInput>,
  { tx, audit }: MutationContext,
) {
  const [goal] = await tx.select().from(sprintGoals).where(eq(sprintGoals.id, input.goalId));
  if (!goal) return notFound('goal');
  checkVersion(input.expectedVersion, goal);
  const sprint = await findSprint(tx, goal.sprintId);
  if (sprint.status !== 'active' && input.met) {
    reject({ code: 'sprint_not_active', message: 'Start the sprint before finishing a goal.' });
  }
  const [saved] = await tx
    .update(sprintGoals)
    .set({
      title: input.title,
      doneStatement: input.doneStatement,
      // Not met is only decided at close. Until then the goal is simply open.
      met: input.met ? true : null,
      version: goal.version + 1,
    })
    .where(eq(sprintGoals.id, goal.id))
    .returning();
  const changed = input.met !== (goal.met === true);
  await audit({
    action: changed ? (input.met ? 'goal_met' : 'goal_reopened') : 'goal_edited',
    entity: 'sprint_goal',
    entityId: goal.id,
    before: goal,
    after: saved,
  });
  return { version: present(saved).version };
}
