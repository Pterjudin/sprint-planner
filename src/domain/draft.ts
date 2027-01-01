import { checkReady } from './board';
import { checkCapacity } from './capacity';
import { sprintEnd, sprintTouchesQuarter, type IsoDate, type SprintDates } from './dates';
import type { DomainError, Result } from './result';
import { fail, ok } from './result';
import { checkSettings, checkSprintDates, type SprintSettings } from './sprint';

export type DraftStatus = 'undecided' | 'accepted' | 'rejected';
type Item<K extends string, T> = T & { id: string; kind: K; status: DraftStatus };

export type DraftYearGoal = Item<'year_goal', { title: string; why: string; year: number }>;
export type DraftOutcome = Item<
  'outcome',
  { yearGoalId: string; title: string; year: number; quarter: number }
>;
export type DraftGoal = Item<'goal', { outcomeId: string; title: string; doneStatement: string }>;
export type DraftNote = Item<
  'note',
  {
    goalId: string;
    title: string;
    estimateMinutes: number;
    doneTest: string;
    /** Set when this places a note that already exists. */
    noteId: string | null;
  }
>;
export type DraftItem = DraftYearGoal | DraftOutcome | DraftGoal | DraftNote;
/** A change Claude proposes to an item the owner has already decided on or edited. */
export type Suggestion = {
  item: DraftItem;
  /** The owner edited the item after Claude read it. */
  clash: boolean;
};
export type Draft = SprintSettings & { items: DraftItem[]; suggestions: Suggestion[] };

/** What is already in the planner. A draft may build on any of it. */
export type DraftContext = {
  today: IsoDate;
  yearGoalIds: string[];
  outcomes: { id: string; year: number; quarter: number }[];
  /** The planned sprint this draft adds to, if there is one. */
  planned: { goalIds: string[]; outcomeIds: string[]; plannedMinutes: number } | null;
  otherSprints: SprintDates[];
  placeableNoteIds: string[];
};

export const KIND_NAMES: Record<DraftItem['kind'], string> = {
  year_goal: 'Year goal',
  outcome: 'Quarterly outcome',
  goal: 'Sprint goal',
  note: 'Note',
};

export const PARENT_KINDS = { outcome: 'year_goal', goal: 'outcome', note: 'goal' } as const;

export const parentOf = (item: DraftItem): string | null => {
  if (item.kind === 'outcome') return item.yearGoalId;
  if (item.kind === 'goal') return item.outcomeId;
  return item.kind === 'note' ? item.goalId : null;
};

export type DraftProblem = DomainError & { itemId?: string };

/** Everything that stops this draft being committed. The screen and the commit share it. */
export function draftProblems(draft: Draft, context: DraftContext): DraftProblem[] {
  const problems: DraftProblem[] = [];
  const add = (result: Result<unknown>, itemId?: string) => {
    if (!result.ok) problems.push(itemId ? { ...result.error, itemId } : result.error);
  };
  const accepted = draft.items.filter((item) => item.status === 'accepted');
  const known: Record<DraftItem['kind'], Set<string>> = {
    year_goal: new Set(context.yearGoalIds),
    outcome: new Set(context.outcomes.map((outcome) => outcome.id)),
    goal: new Set(context.planned?.goalIds),
    note: new Set(),
  };
  for (const item of accepted) known[item.kind].add(item.id);

  const goals = accepted.filter((item) => item.kind === 'goal');
  const goalCount = goals.length + (context.planned?.goalIds.length ?? 0);
  add(checkSettings(draft, { goals: goalCount, doing: 0 }));
  add(checkSprintDates(draft, context.otherSprints));
  if (context.today > sprintEnd(draft)) {
    add(fail('outside_sprint_dates', 'This sprint has already ended. Choose a later start.'));
  }

  const undecided = draft.items.filter((item) => item.status === 'undecided');
  const waiting = [...undecided, ...draft.suggestions.map(({ item }) => item)];
  if (waiting.length > 0) {
    add(
      fail('draft_undecided', `Accept or reject every suggestion. ${waiting.length} left.`, {
        itemIds: waiting.map((item) => item.id),
      }),
    );
  }

  const placed = new Set<string>();
  for (const item of accepted) {
    const parent = parentOf(item);
    if (
      item.kind !== 'year_goal' &&
      parent !== null &&
      !known[PARENT_KINDS[item.kind]].has(parent)
    ) {
      const needed = KIND_NAMES[PARENT_KINDS[item.kind]].toLowerCase();
      add(fail('draft_parent', `"${item.title}" needs an accepted ${needed}.`), item.id);
    }
    if (item.kind === 'note') {
      add(checkReady(item), item.id);
      if (item.noteId !== null) {
        if (!context.placeableNoteIds.includes(item.noteId) || placed.has(item.noteId)) {
          add(fail('note_unavailable', `"${item.title}" is no longer in the backlog.`), item.id);
        }
        placed.add(item.noteId);
      }
    }
  }

  const outcomes = [...context.outcomes, ...accepted.filter((item) => item.kind === 'outcome')];
  const usedOutcomes = [
    ...goals.map((goal) => ({ id: goal.outcomeId, itemId: goal.id, title: goal.title })),
    ...(context.planned?.outcomeIds ?? []).map((id) => ({
      id,
      itemId: undefined,
      title: 'A goal already in this sprint',
    })),
  ];
  for (const used of usedOutcomes) {
    const outcome = outcomes.find((candidate) => candidate.id === used.id);
    if (outcome && !sprintTouchesQuarter(draft, outcome)) {
      add(
        fail('outcome_quarter', `"${used.title}" belongs to a quarter this sprint does not touch.`),
        used.itemId,
      );
    }
  }

  if (goalCount === 0) add(fail('draft_empty', 'Add at least one sprint goal.'));
  add(checkCapacity(draft, draftMinutes(draft) + (context.planned?.plannedMinutes ?? 0)));
  return problems;
}

export const draftMinutes = (draft: Draft) =>
  draft.items.reduce(
    (sum, item) =>
      item.kind === 'note' && item.status === 'accepted' ? sum + item.estimateMinutes : sum,
    0,
  );

export function checkCommit(draft: Draft, context: DraftContext): Result<DraftItem[]> {
  const [problem] = draftProblems(draft, context);
  return problem
    ? { ok: false, error: problem }
    : ok(draft.items.filter((item) => item.status === 'accepted'));
}

export type DraftChange =
  | { type: 'sprint'; settings: SprintSettings }
  | { type: 'put'; item: DraftItem }
  | { type: 'decide'; itemId: string; status: DraftStatus }
  | { type: 'revise'; itemId: string; accept: boolean }
  | { type: 'remove'; itemId: string };

/** An item the owner writes or edits counts as accepted, because those are their words. */
export function changeDraft(draft: Draft, change: DraftChange): Result<Draft> {
  if (change.type === 'sprint') {
    return ok({ ...draft, ...change.settings });
  }
  if (change.type === 'put') {
    const item: DraftItem = { ...change.item, status: 'accepted' };
    const current = draft.items.find(({ id }) => id === item.id);
    if (current && current.kind !== item.kind) {
      return fail('move_invalid', 'An item cannot change what it is.');
    }
    const items = current
      ? draft.items.map((other) => (other.id === item.id ? item : other))
      : [...draft.items, item];
    const suggestions = draft.suggestions.map((suggestion) =>
      suggestion.item.id === item.id ? { ...suggestion, clash: true } : suggestion,
    );
    return ok({ ...draft, items, suggestions });
  }
  const withoutSuggestion = draft.suggestions.filter(({ item }) => item.id !== change.itemId);
  if (change.type === 'revise') {
    const suggestion = draft.suggestions.find(({ item }) => item.id === change.itemId);
    if (!suggestion) return fail('note_unavailable', 'That suggestion is no longer in the draft.');
    const revised: DraftItem = { ...suggestion.item, status: 'accepted' };
    return ok({
      ...draft,
      items: change.accept
        ? draft.items.map((item) => (item.id === revised.id ? revised : item))
        : draft.items,
      suggestions: withoutSuggestion,
    });
  }
  const target = draft.items.find(({ id }) => id === change.itemId);
  if (!target) return fail('note_unavailable', 'That item is no longer in the draft.');
  if (change.type === 'decide') {
    return ok({
      ...draft,
      items: draft.items.map((item) =>
        item.id === target.id ? { ...item, status: change.status } : item,
      ),
    });
  }
  const children = draft.items.filter((item) => parentOf(item) === target.id);
  return children.length > 0
    ? fail('draft_parent', `Remove or move what depends on "${target.title}" first.`)
    : ok({
        ...draft,
        items: draft.items.filter((item) => item.id !== target.id),
        suggestions: withoutSuggestion,
      });
}

/** One line per difference, so the owner can see what a stale commit would have missed. */
export function describeDifference(from: Draft, to: Draft): string[] {
  const lines: string[] = [];
  if (from.startsOn !== to.startsOn) lines.push(`Start: ${from.startsOn} to ${to.startsOn}`);
  if (
    from.availableMinutes !== to.availableMinutes ||
    from.lifeAdminMinutes !== to.lifeAdminMinutes
  ) {
    lines.push('Your hours changed');
  }
  if (from.name !== to.name) lines.push(`Name: ${to.name ?? 'none'}`);
  if (from.weeks !== to.weeks) lines.push(`Weeks: ${from.weeks} to ${to.weeks}`);
  if (
    from.goalLimit !== to.goalLimit ||
    from.doingLimit !== to.doingLimit ||
    from.plannedPercent !== to.plannedPercent
  ) {
    lines.push('Your limits changed');
  }
  for (const item of to.items) {
    const old = from.items.find(({ id }) => id === item.id);
    if (!old) lines.push(`Added: ${item.title}`);
    else if (JSON.stringify(old) !== JSON.stringify(item)) lines.push(`Changed: ${item.title}`);
  }
  for (const item of from.items) {
    if (!to.items.some(({ id }) => id === item.id)) lines.push(`Removed: ${item.title}`);
  }
  for (const { item } of to.suggestions) {
    const known = from.suggestions.some((old) => JSON.stringify(old.item) === JSON.stringify(item));
    if (!known) lines.push(`Claude suggested a change to: ${item.title}`);
  }
  return lines;
}
