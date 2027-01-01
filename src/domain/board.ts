import { checkCapacity, type Hours } from './capacity';
import { fail, ok, type Result } from './result';

export type ColumnKind = 'this_sprint' | 'doing' | 'custom' | 'done';
export const MIN_ESTIMATE = 15;
export const MAX_ESTIMATE = 240;
export const MAX_COLUMN_NAME = 40;

export type NotePlan = { estimateMinutes: number | null; doneTest: string | null };
export type ReadyNote = { estimateMinutes: number; doneTest: string };

export function checkReady({ estimateMinutes, doneTest }: NotePlan): Result<ReadyNote> {
  const missing: string[] = [];
  if (
    estimateMinutes === null ||
    !Number.isInteger(estimateMinutes) ||
    estimateMinutes < MIN_ESTIMATE ||
    estimateMinutes > MAX_ESTIMATE
  ) {
    missing.push('estimate');
  }
  if (!doneTest?.trim()) missing.push('doneTest');
  return missing.length > 0 || estimateMinutes === null || !doneTest
    ? fail('note_not_ready', 'Add a 15 to 240 minute estimate and a "done" test first.', {
        missing,
      })
    : ok({ estimateMinutes, doneTest: doneTest.trim() });
}

export function checkEnterSprint(input: {
  note: NotePlan;
  goalSprintId: string;
  sprintId: string;
  hours: Hours;
  plannedMinutes: number;
}): Result<ReadyNote> {
  const ready = checkReady(input.note);
  if (!ready.ok) return ready;
  if (input.goalSprintId !== input.sprintId) {
    return fail('goal_not_in_sprint', 'Choose a goal from this sprint.');
  }
  const capacity = checkCapacity(input.hours, input.plannedMinutes + ready.value.estimateMinutes);
  return capacity.ok ? ready : capacity;
}

export type Destination = ColumnKind | 'backlog';

/** A lowered limit can leave high slots in use, so the count decides and not the slot number. */
export function freeSlot(used: readonly number[], limit: number): number | null {
  if (used.length >= limit) return null;
  let slot = 1;
  while (used.includes(slot)) slot++;
  return slot;
}

/** Returns the Doing slot the note now holds, or null for any other column. */
export function checkMove(input: {
  sprintActive: boolean;
  from: { kind: ColumnKind; doingSlot: number | null };
  to: Destination;
  usedDoingSlots: readonly number[];
  doingLimit: number;
}): Result<{ doingSlot: number | null; clearsBlocked: boolean }> {
  const { from, to } = input;
  if (!input.sprintActive) {
    return fail('sprint_not_active', 'Notes can only move while the sprint is active.');
  }
  if (from.kind === 'done' && to === 'backlog') {
    return fail('move_invalid', 'Move the note out of Done before returning it to the backlog.');
  }
  const clearsBlocked = to === 'done' || to === 'backlog';
  if (to !== 'doing') return ok({ doingSlot: null, clearsBlocked });
  if (from.kind === 'doing') return ok({ doingSlot: from.doingSlot, clearsBlocked });
  const limit = input.doingLimit;
  const doingSlot = freeSlot(input.usedDoingSlots, limit);
  return doingSlot === null
    ? fail(
        'doing_full',
        `Doing already has ${limit} ${limit === 1 ? 'note' : 'notes'}. Finish or move one first.`,
        { limit },
      )
    : ok({ doingSlot, clearsBlocked });
}

export function checkEstimateChange(input: {
  kind: ColumnKind;
  currentMinutes: number;
  nextMinutes: number;
  hours: Hours;
  plannedMinutes: number;
}): Result<{ free: number }> {
  if (input.kind === 'done') {
    return fail('done_locked', 'A finished note keeps its estimate.');
  }
  const ready = checkReady({ estimateMinutes: input.nextMinutes, doneTest: 'set' });
  if (!ready.ok) return ready;
  return checkCapacity(
    input.hours,
    input.plannedMinutes - input.currentMinutes + input.nextMinutes,
  );
}

const CORE_NAMES = ['backlog', 'this sprint', 'doing', 'done'];

export function checkColumnName(name: string, existing: readonly string[]): Result<string> {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  const taken = [...CORE_NAMES, ...existing.map((other) => other.toLowerCase())];
  if (trimmed.length === 0 || trimmed.length > MAX_COLUMN_NAME) {
    return fail('column_name_invalid', `Use 1 to ${MAX_COLUMN_NAME} characters.`);
  }
  return taken.includes(trimmed.toLowerCase())
    ? fail('column_name_invalid', 'You already have a column with that name.')
    : ok(trimmed);
}

export function checkRemoveColumn(kind: ColumnKind, notesInColumn: number): Result<null> {
  if (kind !== 'custom') {
    return fail('column_fixed', 'The four core columns cannot be removed.');
  }
  return notesInColumn > 0
    ? fail('column_not_empty', 'Move its notes to another column first.', { notes: notesInColumn })
    : ok(null);
}
