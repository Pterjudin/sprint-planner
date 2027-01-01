import { freeSlot } from './board';
import { checkCapacity, checkHours, type Hours } from './capacity';
import { sprintEnd, type IsoDate, type SprintDates } from './dates';
import { fail, ok, type Result } from './result';

export type SprintStatus = 'planned' | 'active' | 'closed';
export const MAX_WEEKS = 4;
export const MAX_LIMIT = 6;
export const PLANNED_PERCENTS = [50, 60, 70, 80, 90, 100];
export const MAX_SPRINT_NAME = 60;

/** Everything the owner can customise about one sprint. */
export type SprintSettings = Hours &
  SprintDates & { name: string | null; goalLimit: number; doingLimit: number };

export const SPRINT_DEFAULTS = {
  name: null,
  weeks: 2,
  plannedPercent: 80,
  goalLimit: 3,
  doingLimit: 3,
};

/** `used` is what the sprint already holds, so a limit can never drop below it. */
export function checkSettings(
  settings: SprintSettings,
  used: { goals: number; doing: number },
): Result<null> {
  const { name, weeks, goalLimit, doingLimit, plannedPercent } = settings;
  const within = (value: number, max: number) =>
    Number.isInteger(value) && value >= 1 && value <= max;
  if (name !== null && (name.trim() === '' || name.length > MAX_SPRINT_NAME)) {
    return fail('invalid_settings', `A sprint name can have at most ${MAX_SPRINT_NAME} letters.`);
  }
  if (!within(weeks, MAX_WEEKS)) {
    return fail('invalid_settings', `A sprint lasts 1 to ${MAX_WEEKS} weeks.`);
  }
  if (!within(goalLimit, MAX_LIMIT) || !within(doingLimit, MAX_LIMIT)) {
    return fail('invalid_settings', `Goal and Doing limits go from 1 to ${MAX_LIMIT}.`);
  }
  if (!PLANNED_PERCENTS.includes(plannedPercent)) {
    return fail('invalid_settings', 'Plan between 50% and 100% of your free time.');
  }
  if (used.goals > goalLimit) return tooManyGoals(goalLimit, used.goals);
  if (used.doing > doingLimit) {
    return fail(
      'doing_full',
      `Doing holds ${used.doing} notes, so its limit cannot be ${doingLimit}. Move some out first.`,
      { limit: doingLimit },
    );
  }
  return checkHours(settings, weeks);
}

const tooManyGoals = (limit: number, goals: number) =>
  fail('goal_limit', `This sprint has a limit of ${limit}, and this makes ${goals} goals.`, {
    limit,
  });

export function checkSprintDates(dates: SprintDates, others: readonly SprintDates[]): Result<null> {
  const endsOn = sprintEnd(dates);
  const clash = others.find(
    (other) => other.startsOn <= endsOn && sprintEnd(other) >= dates.startsOn,
  );
  return clash
    ? fail('sprint_overlap', `This overlaps the sprint starting ${clash.startsOn}.`, {
        startsOn: clash.startsOn,
      })
    : ok(null);
}

export function checkActivation(input: {
  status: SprintStatus;
  dates: SprintDates;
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
  if (input.today < input.dates.startsOn) {
    return fail('outside_sprint_dates', `This sprint can start on ${input.dates.startsOn}.`);
  }
  if (input.today > sprintEnd(input.dates)) {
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

export const isOverdueForClosing = (status: SprintStatus, dates: SprintDates, today: IsoDate) =>
  status === 'active' && today > sprintEnd(dates);

export function freeGoalSlot(usedSlots: readonly number[], limit: number): Result<number> {
  const slot = freeSlot(usedSlots, limit);
  return slot === null ? tooManyGoals(limit, usedSlots.length + 1) : ok(slot);
}

export type CloseDecision = {
  noteId: string;
  decision: 'carry' | 'backlog' | 'drop';
  reason?: string;
};

export type SprintReview = { slipped: string; why: string; nextChange: string };

export function checkClose(input: {
  status: SprintStatus;
  goals: readonly { id: string; met: boolean | null }[];
  notes: readonly { id: string; done: boolean; timesCarried: number }[];
  decisions: readonly CloseDecision[];
  review: SprintReview;
  daysLeft: number;
  closeEarly: boolean;
}): Result<{ carried: string[]; returned: string[]; dropped: string[] }> {
  if (input.status !== 'active') {
    return fail('sprint_not_active', 'Only the active sprint can be closed.');
  }
  if (input.daysLeft > 0 && !input.closeEarly) {
    return fail('close_early', 'This sprint has not ended. Confirm that you want to close it now.');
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
  if (undecidedNotes.length > 0) {
    return fail('note_undecided', 'Decide what happens to every unfinished note.', {
      noteIds: undecidedNotes,
    });
  }
  const { slipped, why, nextChange } = input.review;
  if (nextChange.trim() === '') {
    return fail('review_incomplete', 'Write one thing to change next time.');
  }
  if (somethingSlipped(input) && (slipped.trim() === '' || why.trim() === '')) {
    return fail('review_incomplete', 'Write what slipped, and why.');
  }
  return ok(outcome);
}

export const somethingSlipped = (input: {
  goals: readonly { met: boolean | null }[];
  notes: readonly { done: boolean }[];
}) => input.goals.some(({ met }) => !met) || input.notes.some(({ done }) => !done);
