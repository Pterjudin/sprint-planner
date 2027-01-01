import { describe, expect, it } from 'vitest';
import type { DraftItem } from '@/domain/draft';
import { comparePlan, plannedNotes } from '@/domain/retro';

const draftNote = (id: string, change: object = {}) =>
  ({
    kind: 'note',
    id,
    status: 'accepted',
    goalId: 'g',
    title: id,
    estimateMinutes: 60,
    doneTest: 'x',
    noteId: null,
    ...change,
  }) as DraftItem;
const placed = (noteId: string, outcome: string, minutes = 60) => ({
  noteId,
  title: noteId,
  minutes,
  outcome,
});

describe('plan against result', () => {
  it('takes only accepted notes, from every commit, under the id they have on the board', () => {
    const drafts = [
      { items: [draftNote('a'), draftNote('no', { status: 'rejected' })] },
      { items: [draftNote('b', { noteId: 'old' })] },
    ];
    expect(plannedNotes(drafts).map(({ noteId }) => noteId)).toEqual(['a', 'old']);
  });

  it('marks added notes, keeps the planned minutes and counts a returning note once', () => {
    const planned = plannedNotes([{ items: [draftNote('a'), draftNote('b')] }]);
    const result = comparePlan(planned, [
      placed('a', 'removed'),
      placed('b', 'carried', 90),
      placed('a', 'done', 45),
      placed('extra', 'done', 15),
    ]);
    expect(result.planned).toEqual({ notes: 2, minutes: 120 });
    expect(result.finished).toEqual({ notes: 2, minutes: 60 });
    expect(result.notes).toMatchObject([
      { noteId: 'a', plannedMinutes: 60, minutes: 45, outcome: 'done' },
      { noteId: 'b', plannedMinutes: 60, minutes: 90, outcome: 'carried' },
      { noteId: 'extra', plannedMinutes: null, outcome: 'done' },
    ]);
  });
});
