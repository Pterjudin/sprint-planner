import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { IsoDate } from '@/domain/dates';
import {
  changeDraft,
  describeDifference,
  draftProblems,
  type Draft,
  type DraftContext,
  type DraftItem,
  type DraftStatus,
} from '@/domain/draft';
import { applyProposal, type ProposedItem } from '@/domain/proposal';
import { SPRINT_DEFAULTS } from '@/domain/sprint';
import type { Result } from '@/domain/result';

const note = (id: string, title = id, status: DraftStatus = 'accepted'): DraftItem => ({
  id,
  kind: 'note',
  status,
  goalId: 'saved-goal',
  title,
  estimateMinutes: 60,
  doneTest: 'Done',
  noteId: null,
});
const change = (ref: string, title = ref, parent = 'saved-goal'): ProposedItem => ({
  kind: 'note',
  ref,
  parent,
  title,
  estimateMinutes: 60,
  doneTest: 'Done',
});
const draft = (...items: DraftItem[]): Draft => ({
  ...SPRINT_DEFAULTS,
  startsOn: '2027-01-18' as IsoDate,
  availableMinutes: 600,
  lifeAdminMinutes: 0,
  items,
  suggestions: [],
});
const context: DraftContext = {
  today: '2027-01-10' as IsoDate,
  yearGoalIds: ['saved-year'],
  outcomes: [{ id: 'saved-outcome', year: 2027, quarter: 1 }],
  planned: { goalIds: ['saved-goal'], outcomeIds: ['saved-outcome'], plannedMinutes: 0 },
  otherSprints: [],
  placeableNoteIds: [],
};
const apply = (changes: ProposedItem[], base: Draft, head = base) => {
  let next = 0;
  return applyProposal(changes, base, head, context, () => `new-${++next}`);
};
const value = <T>(result: Result<T>) => {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

describe('a proposal from Claude', () => {
  it('adds a linked chain, with every item waiting for the owner', () => {
    const result = value(
      apply(
        [
          change('step', 'Step', 'goal'),
          { kind: 'goal', ref: 'goal', parent: 'outcome', title: 'Goal', doneStatement: 'Done' },
          {
            kind: 'outcome',
            ref: 'outcome',
            parent: 'saved-year',
            title: 'Outcome',
            year: 2027,
            quarter: 1,
          },
        ],
        draft(),
      ),
    );
    expect(result.items).toMatchObject([
      { kind: 'note', id: 'new-1', goalId: 'new-2', status: 'undecided' },
      { kind: 'goal', id: 'new-2', outcomeId: 'new-3', status: 'undecided' },
      { kind: 'outcome', id: 'new-3', yearGoalId: 'saved-year', status: 'undecided' },
    ]);
    expect(draftProblems(result, context).map(({ code }) => code)).toContain('draft_undecided');
  });

  it.each([
    ['an unknown parent', [change('a', 'A', 'nowhere')]],
    ['a parent of the wrong kind', [change('a', 'A', 'saved-year')]],
    ['itself as a parent', [change('a', 'A', 'a')]],
    ['the same name twice', [change('a'), change('a')]],
    ['a saved goal to change', [change('saved-goal')]],
    ['a changed kind', [{ ...change('old'), kind: 'goal', doneStatement: 'x' } as ProposedItem]],
  ])('is refused whole when it has %s', (_, bad) => {
    expect(apply([change('good'), ...bad], draft(note('old')))).toMatchObject({
      ok: false,
      error: { code: 'proposal_invalid' },
    });
  });

  it('shows a change to an accepted item beside it, without replacing it', () => {
    const start = draft(note('a'));
    const result = value(apply([change('a', 'Better')], start));
    expect(result.items).toEqual(start.items);
    expect(result.suggestions).toMatchObject([{ clash: false, item: { title: 'Better' } }]);
    expect(draftProblems(result, context).map(({ code }) => code)).toEqual(['draft_undecided']);
    expect(describeDifference(start, result)).toEqual(['Claude suggested a change to: Better']);
  });

  it('marks a clash when the owner edited the item after Claude read it', () => {
    const head = draft(note('a', 'My words'));
    const result = value(apply([change('a', 'Claude')], draft(note('a', 'Old')), head));
    expect(result.items).toEqual(head.items);
    expect(result.suggestions).toMatchObject([{ clash: true }]);
  });

  it('marks a clash when the owner decided on the item after Claude read it', () => {
    const base = draft(note('a', 'Old', 'undecided'));
    const result = value(apply([change('a', 'New')], base, draft(note('a', 'Old', 'rejected'))));
    expect(result.items).toMatchObject([{ status: 'rejected', title: 'Old' }]);
    expect(result.suggestions).toMatchObject([{ clash: true }]);
  });

  it('updates an item that is still waiting, and offers a removed one again', () => {
    const waiting = draft(note('a', 'Old', 'undecided'));
    expect(value(apply([change('a', 'New')], waiting))).toMatchObject({
      items: [{ title: 'New', status: 'undecided' }],
      suggestions: [],
    });
    expect(value(apply([change('a', 'New')], waiting, draft())).items).toMatchObject([
      { id: 'a', title: 'New', status: 'undecided' },
    ]);
  });

  it('ignores a change that changes nothing', () => {
    const start = draft(note('a'));
    expect(value(apply([change('a')], start))).toEqual(start);
  });

  it('never accepts an item or changes one the owner accepted', async () => {
    const text = fc.constantFrom('a', 'b', 'c', 'd');
    const items = fc.uniqueArray(
      fc.tuple(text, text, fc.constantFrom<DraftStatus>('accepted', 'rejected', 'undecided')),
      { selector: ([id]) => id },
    );
    const proposal = fc.uniqueArray(fc.tuple(text, text), { selector: ([ref]) => ref });
    await fc.assert(
      fc.property(items, items, proposal, (read, latest, proposed) => {
        const build = (rows: typeof read) => draft(...rows.map((row) => note(...row)));
        const head = build(latest);
        const result = value(
          apply(
            proposed.map(([ref, title]) => change(ref, title)),
            build(read),
            head,
          ),
        );
        const accepted = (d: Draft) => d.items.filter(({ status }) => status === 'accepted');
        expect(accepted(result)).toEqual(accepted(head));
        expect(result.suggestions.every(({ item }) => item.status === 'undecided')).toBe(true);
      }),
    );
  });
});

describe('deciding on a suggested change', () => {
  const suggested = value(apply([change('a', 'Better')], draft(note('a'))));

  it('replaces the item only when the owner accepts', () => {
    const used = value(changeDraft(suggested, { type: 'revise', itemId: 'a', accept: true }));
    expect(used).toMatchObject({ items: [{ title: 'Better', status: 'accepted' }] });
    expect(used.suggestions).toEqual([]);
    expect(value(changeDraft(suggested, { type: 'revise', itemId: 'a', accept: false }))).toEqual(
      draft(note('a')),
    );
    expect(changeDraft(draft(), { type: 'revise', itemId: 'a', accept: true }).ok).toBe(false);
  });

  it('keeps waiting when the owner edits the item, and goes when the item goes', () => {
    const edited = value(changeDraft(suggested, { type: 'put', item: note('a', 'Mine') }));
    expect(edited).toMatchObject({ items: [{ title: 'Mine' }], suggestions: [{ clash: true }] });
    expect(value(changeDraft(suggested, { type: 'remove', itemId: 'a' }))).toEqual(draft());
  });
});
