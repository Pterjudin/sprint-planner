import { checkCapacity, type Hours } from './capacity';
import { isoWeekday, sprintEnd, type IsoDate } from './dates';
import { fail, ok, type Result } from './result';

export type SprintStatus = 'planned' | 'active' | 'closed';
export const MAX_SPRINT_GOALS = 3;

export function checkSprintDates(
  startsOn: IsoDate,
  otherStarts: readonly IsoDate[],
): Result<{ startsOn: IsoDate; endsOn: IsoDate }> {
  if (isoWeekday(startsOn) !== 1) {
    return fail('not_monday', 'A sprint must start on a Monday.');
  }
  const endsOn = sprintEnd(startsOn);
  const clash = otherStarts.find((other) => other <= endsOn && sprintEnd(other) >= startsOn);
  return clash
    ? fail('sprint_overlap', `This overlaps the sprint starting ${clash}.`, { startsOn: clash })
    : ok({ startsOn, endsOn });
}

export function checkActivation(input: {
  status: SprintStatus;
  startsOn: IsoDate;
  today: IsoDate;
  anotherSprintIsActive: boolean;
  notesToCarry: number;
  hours: Hours;
  plannedMinutes: number;
}): Result<{ status: 'active' }> {
  if (input.status !== 'planned') {
    return fail('sprint_not_planned', 'Only a planned sprint can be started.');
  }
  if (input.anotherSprintIsActive) {
    return fail('another_sprint_active', 'Close the current sprint first.');
  }
  if (input.today < input.startsOn) {
    return fail('outside_sprint_dates', `This sprint can start on ${input.startsOn}.`);
  }
  if (input.today > sprintEnd(input.startsOn)) {
    return fail('outside_sprint_dates', 'This sprint has already ended. Move its dates first.');
  }
  if (input.notesToCarry > 0) {
    return fail('carry_unresolved', 'Decide what to do with the notes waiting to be carried.', {
      notes: input.notesToCarry,
    });
  }
  const capacity = checkCapacity(input.hours, input.plannedMinutes);
  return capacity.ok ? ok({ status: 'active' }) : capacity;
}

export const isOverdueForClosing = (status: SprintStatus, startsOn: IsoDate, today: IsoDate) =>
  status === 'active' && today > sprintEnd(startsOn);

export function freeGoalSlot(usedSlots: readonly number[]): Result<number> {
  for (let slot = 1; slot <= MAX_SPRINT_GOALS; slot++) {
    if (!usedSlots.includes(slot)) return ok(slot);
  }
  return fail('goal_limit', 'A sprint can have at most 3 goals.');
}

export type CloseDecision = {
  noteId: string;
  decision: 'carry' | 'backlog' | 'drop';
  reason?: string;
};

export function checkClose(input: {
  status: SprintStatus;
  goals: readonly { id: string; met: boolean | null }[];
  notes: readonly { id: string; done: boolean; timesCarried: number }[];
  decisions: readonly CloseDecision[];
}): Result<{ carried: string[]; returned: string[]; dropped: string[] }> {
  if (input.status !== 'active') {
    return fail('sprint_not_active', 'Only the active sprint can be closed.');
  }
  const undecidedGoals = input.goals.filter((goal) => goal.met === null).map((goal) => goal.id);
  if (undecidedGoals.length > 0) {
    return fail('goal_undecided', 'Mark every sprint goal as met or not met.', {
      goalIds: undecidedGoals,
    });
  }
  const byNote = new Map(input.decisions.map((decision) => [decision.noteId, decision]));
  const unfinished = input.notes.filter((note) => !note.done);
  if (
    byNote.size !== input.decisions.length ||
    input.decisions.some(({ noteId }) => !unfinished.some((note) => note.id === noteId))
  ) {
    return fail('decision_invalid', 'Decide once for each unfinished note, and no others.');
  }
  const outcome = { carried: [] as string[], returned: [] as string[], dropped: [] as string[] };
  const undecidedNotes: string[] = [];
  for (const note of unfinished) {
    const decision = byNote.get(note.id);
    if (!decision) {
      undecidedNotes.push(note.id);
    } else if (decision.decision === 'carry') {
      if (note.timesCarried >= 1 && !decision.reason?.trim()) {
        return fail('reason_required', 'Say why this note is being carried again.', {
          noteId: note.id,
        });
      }
      outcome.carried.push(note.id);
    } else if (decision.decision === 'backlog') {
      outcome.returned.push(note.id);
    } else {
      outcome.dropped.push(note.id);
    }
  }
  return undecidedNotes.length > 0
    ? fail('note_undecided', 'Decide what happens to every unfinished note.', {
        noteIds: undecidedNotes,
      })
    : ok(outcome);
}
