import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  checkColumnName,
  checkEnterSprint,
  checkEstimateChange,
  checkMove,
  checkReady,
  checkRemoveColumn,
  type ColumnKind,
  type Destination,
} from '@/domain/board';
import type { IsoDate } from '@/domain/dates';
import { sortTodos } from '@/domain/todos';

const code = (result: { ok: boolean; error?: { code: string } }) =>
  result.ok ? 'ok' : result.error?.code;
const hours = { availableMinutes: 600, lifeAdminMinutes: 0, plannedPercent: 80 };

describe('entering a sprint', () => {
  it.each([null, 14, 241, 30.5])('rejects an estimate of %s', (estimateMinutes) => {
    expect(code(checkReady({ estimateMinutes, doneTest: 'Sent' }))).toBe('note_not_ready');
  });
  it('needs a "done" test, a goal in the same sprint and room', () => {
    const base = {
      note: { estimateMinutes: 60, doneTest: 'Sent' },
      goalSprintId: 's1',
      sprintId: 's1',
      hours,
      plannedMinutes: 420,
    };
    expect(code(checkEnterSprint(base))).toBe('ok');
    expect(code(checkEnterSprint({ ...base, plannedMinutes: 421 }))).toBe('over_capacity');
    expect(code(checkEnterSprint({ ...base, goalSprintId: 's2' }))).toBe('goal_not_in_sprint');
    expect(code(checkEnterSprint({ ...base, note: { estimateMinutes: 60, doneTest: ' ' } }))).toBe(
      'note_not_ready',
    );
  });
});

describe('moving a note', () => {
  const from = (kind: ColumnKind, doingSlot: number | null = null) => ({ kind, doingSlot });

  it('refuses a note over the Doing limit, from any column', () => {
    for (const kind of ['this_sprint', 'custom', 'done'] as const) {
      const move = { sprintActive: true, from: from(kind), to: 'doing' as const, doingLimit: 3 };
      expect(code(checkMove({ ...move, usedDoingSlots: [1, 2, 3] }))).toBe('doing_full');
      expect(checkMove({ ...move, usedDoingSlots: [1, 3] })).toMatchObject({
        value: { doingSlot: 2 },
      });
      const one = { ...move, doingLimit: 1 };
      expect(checkMove({ ...one, usedDoingSlots: [1] })).toMatchObject({
        error: { code: 'doing_full', message: expect.stringContaining('1 note.') as string },
      });
      expect(code(checkMove({ ...move, doingLimit: 6, usedDoingSlots: [1, 2, 3, 4, 5] }))).toBe(
        'ok',
      );
    }
  });

  it('counts notes, not slots, after the limit was lowered', () => {
    const move = { sprintActive: true, from: from('this_sprint'), to: 'doing' as const };
    expect(code(checkMove({ ...move, usedDoingSlots: [1, 4, 5], doingLimit: 3 }))).toBe(
      'doing_full',
    );
    expect(checkMove({ ...move, usedDoingSlots: [1, 5], doingLimit: 3 })).toMatchObject({
      value: { doingSlot: 2 },
    });
  });

  it('lets a note leave Done while the sprint is active, but not straight to the backlog', () => {
    const move = { sprintActive: true, from: from('done'), usedDoingSlots: [], doingLimit: 3 };
    expect(code(checkMove({ ...move, to: 'this_sprint' }))).toBe('ok');
    expect(code(checkMove({ ...move, to: 'custom' }))).toBe('ok');
    expect(code(checkMove({ ...move, to: 'backlog' }))).toBe('move_invalid');
    expect(code(checkMove({ ...move, to: 'this_sprint', sprintActive: false }))).toBe(
      'sprint_not_active',
    );
  });

  it('never exceeds the Doing limit over any series of moves', async () => {
    const destination = fc.constantFrom<Destination>('this_sprint', 'doing', 'custom', 'done');
    const limit = fc.integer({ min: 1, max: 6 });
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat({ max: 7 }), destination)),
        limit,
        (moves, doingLimit) => {
          const notes = Array.from({ length: 8 }, () => from('this_sprint'));
          for (const [index, to] of moves) {
            const current = notes[index]!;
            const usedDoingSlots = notes.flatMap((n) => (n.doingSlot ? [n.doingSlot] : []));
            const move = checkMove({
              sprintActive: true,
              from: current,
              to,
              usedDoingSlots,
              doingLimit,
            });
            if (move.ok) notes[index] = from(to as ColumnKind, move.value.doingSlot);
            const slots = notes.flatMap((n) => (n.doingSlot ? [n.doingSlot] : []));
            expect(new Set(slots).size).toBe(slots.length);
            expect(slots.length).toBe(notes.filter((n) => n.kind === 'doing').length);
            expect(slots.length).toBeLessThanOrEqual(doingLimit);
          }
        },
      ),
    );
  });

  it('checks capacity when an estimate changes and locks finished notes', () => {
    const base = { currentMinutes: 60, nextMinutes: 120, hours, plannedMinutes: 420 };
    expect(code(checkEstimateChange({ ...base, kind: 'doing' }))).toBe('ok');
    expect(code(checkEstimateChange({ ...base, kind: 'doing', nextMinutes: 121 }))).toBe(
      'over_capacity',
    );
    expect(code(checkEstimateChange({ ...base, kind: 'done' }))).toBe('done_locked');
  });
});

describe('custom columns', () => {
  it('tidies names and rejects empty, long, duplicate and core names', () => {
    expect(checkColumnName('  In   review ', [])).toEqual({ ok: true, value: 'In review' });
    for (const name of ['', '   ', 'x'.repeat(41), 'DONE', 'waiting']) {
      expect(code(checkColumnName(name, ['Waiting']))).toBe('column_name_invalid');
    }
  });
  it('removes only empty custom columns', () => {
    expect(code(checkRemoveColumn('custom', 0))).toBe('ok');
    expect(code(checkRemoveColumn('custom', 1))).toBe('column_not_empty');
    expect(code(checkRemoveColumn('doing', 0))).toBe('column_fixed');
  });
});

describe('to-dos', () => {
  it('sorts by overdue, today, upcoming, then no date', () => {
    const todos = [null, '2027-01-26', '2027-01-22', '2027-01-20', '2027-01-25'].map((dueOn) => ({
      dueOn: dueOn as IsoDate | null,
    }));
    expect(sortTodos(todos, '2027-01-22' as IsoDate).map((t) => t.dueOn)).toEqual([
      '2027-01-20',
      '2027-01-22',
      '2027-01-25',
      '2027-01-26',
      null,
    ]);
  });
});
