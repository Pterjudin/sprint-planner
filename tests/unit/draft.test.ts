import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { IsoDate } from '@/domain/dates';
import {
  changeDraft,
  checkCommit,
  describeDifference,
  draftProblems,
  type Draft,
  type DraftContext,
  type DraftItem,
  type DraftStatus,
} from '@/domain/draft';
import { formatMinutes, formatSprint } from '@/domain/format';
import { SPRINT_DEFAULTS } from '@/domain/sprint';

const d = (date: string) => date as IsoDate;
const goal = (id: string, status: DraftStatus = 'accepted'): DraftItem => ({
  id,
  kind: 'goal',
  status,
  outcomeId: 'o',
  title: id,
  doneStatement: 'Done',
});
const note = (id: string, estimateMinutes = 60, status: DraftStatus = 'accepted'): DraftItem => ({
  id,
  kind: 'note',
  status,
  goalId: 'g1',
  title: id,
  estimateMinutes,
  doneTest: 'Done',
  noteId: null,
});
const draft = (items: DraftItem[], extra: Partial<Draft> = {}): Draft => ({
  ...SPRINT_DEFAULTS,
  startsOn: d('2027-01-18'),
  availableMinutes: 600,
  lifeAdminMinutes: 0,
  items,
  suggestions: [],
  ...extra,
});
const context: DraftContext = {
  today: d('2027-01-10'),
  yearGoalIds: ['y'],
  outcomes: [{ id: 'o', year: 2027, quarter: 1 }],
  planned: null,
  otherSprints: [],
  placeableNoteIds: ['n'],
};
const codes = (value: Draft, over: Partial<DraftContext> = {}) =>
  draftProblems(value, { ...context, ...over }).map((problem) => problem.code);

describe('a draft', () => {
  it.each([
    ['nothing wrong', draft([goal('g1'), note('a')]), {}, []],
    ['no goals', draft([]), {}, ['draft_empty']],
    ['a fourth goal', draft(['g1', 'g2', 'g3', 'g4'].map((id) => goal(id))), {}, ['goal_limit']],
    ['a rejected fourth goal', draft([goal('g1'), goal('g4', 'rejected')]), {}, []],
    [
      'a rejected parent',
      draft([goal('g1', 'rejected'), goal('g2'), note('a')]),
      {},
      ['draft_parent'],
    ],
    [
      '481 of 480 minutes',
      draft([goal('g1'), note('a', 240), note('b', 241 - 1), note('c', 15)]),
      {},
      ['over_capacity'],
    ],
    ['a Tuesday start', draft([goal('g1')], { startsOn: d('2027-01-19') }), {}, []],
    [
      'an overlap',
      draft([goal('g1')]),
      { otherSprints: [{ startsOn: d('2027-01-11'), weeks: 2 }] },
      ['sprint_overlap'],
    ],
    [
      'a fourth goal when the limit is 4',
      draft(
        ['g1', 'g2', 'g3', 'g4'].map((id) => goal(id)),
        { goalLimit: 4 },
      ),
      {},
      [],
    ],
    [
      'a second goal when the limit is 1',
      draft([goal('g1'), goal('g2')], { goalLimit: 1 }),
      {},
      ['goal_limit'],
    ],
    [
      'everything planned when that is allowed',
      draft([goal('g1'), note('a', 240), note('b', 240), note('c', 120)], { plannedPercent: 100 }),
      {},
      [],
    ],
    [
      'a sprint already over',
      draft([goal('g1')]),
      { today: d('2027-02-01') },
      ['outside_sprint_dates'],
    ],
    [
      'the wrong quarter',
      draft([goal('g1')], { startsOn: d('2027-04-05') }),
      {},
      ['outcome_quarter'],
    ],
    [
      'either quarter of a crossing sprint',
      draft([goal('g1')], { startsOn: d('2027-03-29') }),
      {},
      [],
    ],
  ])('with %s', (_, value, over, expected) => {
    expect(codes(value, over)).toEqual(expected);
  });

  it('cannot place the same backlog note twice, or one that is gone', () => {
    const place = (id: string, noteId: string) => ({ ...note(id), noteId }) as DraftItem;
    expect(codes(draft([goal('g1'), place('a', 'n'), place('b', 'n')]))).toEqual([
      'note_unavailable',
    ]);
    expect(codes(draft([goal('g1'), place('a', 'gone')]))).toEqual(['note_unavailable']);
  });

  it('can never commit while anything is undecided', async () => {
    const status = fc.constantFrom<DraftStatus>('undecided', 'accepted', 'rejected');
    await fc.assert(
      fc.property(fc.array(status, { maxLength: 12 }), (statuses) => {
        const items = statuses.map((value, index) => note(`n${index}`, 15, value));
        const result = checkCommit(draft([goal('g1'), ...items]), context);
        expect(result.ok).toBe(!statuses.includes('undecided'));
        if (result.ok) {
          expect(result.value.every((item) => item.status === 'accepted')).toBe(true);
        }
      }),
    );
  });

  it('treats what the owner writes as accepted, whatever was sent', () => {
    const changed = changeDraft(draft([]), { type: 'put', item: goal('g1', 'undecided') });
    expect(changed).toMatchObject({ value: { items: [{ status: 'accepted' }] } });
  });

  it('keeps an item that others depend on', () => {
    const value = draft([goal('g1'), note('a')]);
    expect(changeDraft(value, { type: 'remove', itemId: 'g1' })).toMatchObject({
      error: { code: 'draft_parent' },
    });
    expect(changeDraft(value, { type: 'remove', itemId: 'a' }).ok).toBe(true);
  });

  it('describes each difference once', () => {
    const from = draft([goal('g1'), note('a'), note('b')]);
    const to = draft([goal('g1'), note('a', 90), note('c')], {
      availableMinutes: 700,
      name: 'Reset',
      weeks: 3,
      doingLimit: 2,
    });
    expect(describeDifference(from, to)).toEqual([
      'Your hours changed',
      'Name: Reset',
      'Weeks: 2 to 3',
      'Your limits changed',
      'Changed: a',
      'Added: c',
      'Removed: b',
    ]);
  });
});

describe('formatting', () => {
  it('shows minutes and sprint dates in words', () => {
    expect([15, 60, 75].map(formatMinutes)).toEqual(['15 min', '1 h', '1 h 15 min']);
    expect(formatSprint({ startsOn: d('2027-01-18'), weeks: 2 })).toBe('18 to 31 January');
    expect(formatSprint({ startsOn: d('2027-03-29'), weeks: 2 })).toBe('29 March to 11 April');
  });
});
