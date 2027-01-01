import { describe, expect, it } from 'vitest';
import type { IsoDate } from '@/domain/dates';
import {
  checkActivation,
  checkClose,
  checkSprintDates,
  freeGoalSlot,
  isOverdueForClosing,
} from '@/domain/sprint';

const d = (value: string) => value as IsoDate;
const code = (result: { ok: boolean; error?: { code: string } }) =>
  result.ok ? 'ok' : result.error?.code;

describe('sprint dates', () => {
  it('must start on a Monday and must not overlap', () => {
    expect(code(checkSprintDates(d('2027-01-19'), []))).toBe('not_monday');
    expect(code(checkSprintDates(d('2027-01-25'), [d('2027-01-18')]))).toBe('sprint_overlap');
    expect(code(checkSprintDates(d('2027-02-01'), [d('2027-01-18')]))).toBe('ok');
  });
});

describe('activation', () => {
  const base = {
    status: 'planned' as const,
    startsOn: d('2027-01-18'),
    today: d('2027-01-18'),
    anotherSprintIsActive: false,
    notesToCarry: 0,
    hours: { availableMinutes: 600, lifeAdminMinutes: 0 },
    plannedMinutes: 480,
  };
  it.each([
    ['ok', {}],
    ['ok', { today: d('2027-01-31') }],
    ['outside_sprint_dates', { today: d('2027-01-17') }],
    ['outside_sprint_dates', { today: d('2027-02-01') }],
    ['another_sprint_active', { anotherSprintIsActive: true }],
    ['carry_unresolved', { notesToCarry: 1 }],
    ['over_capacity', { plannedMinutes: 481 }],
    ['sprint_not_planned', { status: 'closed' as const }],
  ])('gives %s for %o', (expected, change) => {
    expect(code(checkActivation({ ...base, ...change }))).toBe(expected);
  });

  it('shows an ended sprint as overdue instead of closing it', () => {
    expect(isOverdueForClosing('active', base.startsOn, d('2027-01-31'))).toBe(false);
    expect(isOverdueForClosing('active', base.startsOn, d('2027-02-01'))).toBe(true);
  });
});

describe('goals', () => {
  it('allows three at most and reuses a freed slot', () => {
    expect(freeGoalSlot([1, 3])).toEqual({ ok: true, value: 2 });
    expect(code(freeGoalSlot([1, 2, 3]))).toBe('goal_limit');
  });
});

describe('closing', () => {
  const base = {
    status: 'active' as const,
    goals: [{ id: 'g1', met: true }],
    notes: [
      { id: 'done', done: true, timesCarried: 0 },
      { id: 'a', done: false, timesCarried: 0 },
      { id: 'b', done: false, timesCarried: 1 },
    ],
  };
  const a = { noteId: 'a', decision: 'backlog' as const };

  it('needs a decision for every unfinished note and every goal', () => {
    expect(code(checkClose({ ...base, decisions: [a] }))).toBe('note_undecided');
    expect(code(checkClose({ ...base, goals: [{ id: 'g1', met: null }], decisions: [] }))).toBe(
      'goal_undecided',
    );
  });

  it('needs a reason from the second carry', () => {
    const carry = { noteId: 'b', decision: 'carry' as const };
    expect(code(checkClose({ ...base, decisions: [a, carry] }))).toBe('reason_required');
    expect(code(checkClose({ ...base, decisions: [a, { ...carry, reason: '  ' }] }))).toBe(
      'reason_required',
    );
    expect(
      checkClose({ ...base, decisions: [a, { ...carry, reason: 'Waiting for a part' }] }),
    ).toEqual({ ok: true, value: { carried: ['b'], returned: ['a'], dropped: [] } });
  });

  it('rejects decisions about finished, unknown or repeated notes', () => {
    for (const extra of ['done', 'unknown', 'a']) {
      const decisions = [
        a,
        { noteId: 'b', decision: 'drop' as const },
        { noteId: extra, decision: 'drop' as const },
      ];
      expect(code(checkClose({ ...base, decisions }))).toBe('decision_invalid');
    }
  });
});
