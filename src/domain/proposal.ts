import { PARENT_KINDS, type Draft, type DraftContext, type DraftItem } from './draft';
import { fail, ok, type Result } from './result';

/** `ref` is the id of a draft item to change, or a short name for something new. */
export type ProposedItem =
  | { kind: 'year_goal'; ref: string; title: string; why: string; year: number }
  | {
      kind: 'outcome';
      ref: string;
      parent: string;
      title: string;
      year: number;
      quarter: number;
    }
  | { kind: 'goal'; ref: string; parent: string; title: string; doneStatement: string }
  | {
      kind: 'note';
      ref: string;
      parent: string;
      title: string;
      estimateMinutes: number;
      doneTest: string;
    };

function toItem(change: ProposedItem, id: string, parent: string, old?: DraftItem): DraftItem {
  const base = { id, status: 'undecided' as const };
  const { title } = change;
  switch (change.kind) {
    case 'year_goal':
      return { ...base, kind: 'year_goal', title, why: change.why, year: change.year };
    case 'outcome': {
      const { year, quarter } = change;
      return { ...base, kind: 'outcome', yearGoalId: parent, title, year, quarter };
    }
    case 'goal':
      return {
        ...base,
        kind: 'goal',
        outcomeId: parent,
        title,
        doneStatement: change.doneStatement,
      };
    case 'note': {
      const { estimateMinutes, doneTest } = change;
      const noteId = old?.kind === 'note' ? old.noteId : null;
      return { ...base, kind: 'note', goalId: parent, title, estimateMinutes, doneTest, noteId };
    }
  }
}

const same = (a: DraftItem, b: DraftItem) => {
  const text = (item: DraftItem) =>
    JSON.stringify(Object.entries({ ...item, status: null }).sort(([x], [y]) => (x < y ? -1 : 1)));
  return text(a) === text(b);
};

/**
 * Adds a whole proposal to the draft, or none of it. `base` is the version Claude read and
 * `head` is the latest. Nothing it adds is accepted, and nothing the owner decided is replaced.
 */
export function applyProposal(
  changes: ProposedItem[],
  base: Draft,
  head: Draft,
  context: DraftContext,
  newId: () => string,
): Result<Draft> {
  const invalid = (message: string) => fail('proposal_invalid', message);
  const kinds = new Map<string, DraftItem['kind']>([
    ...context.yearGoalIds.map((id) => [id, 'year_goal'] as const),
    ...context.outcomes.map(({ id }) => [id, 'outcome'] as const),
    ...(context.planned?.goalIds ?? []).map((id) => [id, 'goal'] as const),
  ]);
  const saved = new Set(kinds.keys());
  for (const item of base.items) kinds.set(item.id, item.kind);

  const ids = new Map<string, string>();
  for (const { ref, kind } of changes) {
    if (ids.has(ref)) return invalid('Two items share a name.');
    if (saved.has(ref)) return invalid('A saved goal cannot be changed from a draft.');
    const known = kinds.get(ref);
    if (known && known !== kind) return invalid('An item cannot change what it is.');
    ids.set(ref, known ? ref : newId());
    kinds.set(ref, kind);
  }

  let { items, suggestions } = head;
  for (const change of changes) {
    const id = ids.get(change.ref) ?? change.ref;
    let parent = '';
    if (change.kind !== 'year_goal') {
      if (kinds.get(change.parent) !== PARENT_KINDS[change.kind]) {
        return invalid('An item belongs to something that does not exist.');
      }
      parent = ids.get(change.parent) ?? change.parent;
    }
    const read = base.items.find((item) => item.id === id);
    const current = items.find((item) => item.id === id);
    const item = toItem(change, id, parent, current ?? read);
    if (!current) {
      items = [...items, item];
      continue;
    }
    if (same(current, item)) continue;
    const clash = !read || current.status !== read.status || !same(current, read);
    if (current.status === 'accepted' || clash) {
      suggestions = [...suggestions.filter((old) => old.item.id !== id), { item, clash }];
    } else {
      items = items.map((old) => (old.id === id ? item : old));
    }
  }
  return ok({ ...head, items, suggestions });
}
