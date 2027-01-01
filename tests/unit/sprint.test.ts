import { describe, expect, it } from 'vitest';
import type { IsoDate } from '@/domain/dates';
import {
  checkActivation,
  checkClose,
  checkSettings,
  checkSprintDates,
  freeGoalSlot,
  isOverdueForClosing,
  SPRINT_DEFAULTS,
} from '@/domain/sprint';

const d = (value: string) => value as IsoDate;
const dates = (startsOn: string, weeks = 2) => ({ startsOn: d(startsOn), weeks });
const code = (result: { ok: boolean; error?: { code: string } }) =>
  result.ok ? 'ok' : result.error?.code;

describe('sprint dates', () => {
  it('can start on any day but must not overlap, whatever the lengths', () => {
    const others = [dates('2027-01-18')];
    expect(code(checkSprintDates(dates('2027-01-19'), []))).toBe('ok');
    expect(code(checkSprintDates(dates('2027-01-31'), others))).toBe('sprint_overlap');
    expect(code(checkSprintDates(dates('2027-02-01'), others))).toBe('ok');
    expect(code(checkSprintDates(dates('2027-02-01'), [dates('2027-01-18', 3)]))).toBe(
      'sprint_overlap',
    );
    expect(code(checkSprintDates(dates('2027-01-11', 1), others))).toBe('ok');
    expect(code(checkSprintDates(dates('2027-01-11', 2), others))).toBe('sprint_overlap');
  });
});

describe('sprint settings', () => {
  const base = {
    ...SPRINT_DEFAULTS,
    startsOn: d('2027-01-18'),
    availableMinutes: 600,
    lifeAdminMinutes: 0,
  };
  const none = { goals: 0, doing: 0 };
  it.each([
    ['ok', {}],
    ['ok', { name: 'January reset', weeks: 4, goalLimit: 6, doingLimit: 1, plannedPercent: 100 }],
    ['invalid_settings', { name: '  ' }],
    ['invalid_settings', { name: 'x'.repeat(61) }],
    ['invalid_settings', { weeks: 0 }],
    ['invalid_settings', { weeks: 5 }],
    ['invalid_settings', { weeks: 1.5 }],
    ['invalid_settings', { goalLimit: 0 }],
    ['invalid_settings', { goalLimit: 7 }],
    ['invalid_settings', { doingLimit: 0 }],
    ['invalid_settings', { doingLimit: 7 }],
    ['invalid_settings', { plannedPercent: 40 }],
    ['invalid_settings', { plannedPercent: 85 }],
    ['invalid_settings', { plannedPercent: 110 }],
    ['invalid_minutes', { weeks: 1, availableMinutes: 7 * 24 * 60 + 1 }],
  ])('gives %s for %o', (expected, change) => {
    expect(code(checkSettings({ ...base, ...change }, none))).toBe(expected);
  });

  it('cannot set a limit below what the sprint already holds', () => {
    const lower = { ...base, goalLimit: 2, doingLimit: 2 };
    expect(code(checkSettings(lower, { goals: 2, doing: 2 }))).toBe('ok');
    expect(code(checkSettings(lower, { goals: 3, doing: 0 }))).toBe('goal_limit');
    expect(code(checkSettings(lower, { goals: 0, doing: 3 }))).toBe('doing_full');
  });
});

describe('activation', () => {
  const base = {
    status: 'planned' as const,
    dates: dates('2027-01-18'),
    today: d('2027-01-18'),
    anotherSprintIsActive: false,
    notesToCarry: 0,
    hours: { availableMinutes: 600, lifeAdminMinutes: 0, plannedPercent: 80 },
    plannedMinutes: 480,
  };
  it.each([
    ['ok', {}],
    ['ok', { today: d('2027-01-31') }],
    ['outside_sprint_dates', { today: d('2027-01-17') }],
    ['outside_sprint_dates', { today: d('2027-02-01') }],
    ['ok', { today: d('2027-02-01'), dates: dates('2027-01-18', 3) }],
    ['outside_sprint_dates', { today: d('2027-01-25'), dates: dates('2027-01-18', 1) }],
    ['another_sprint_active', { anotherSprintIsActive: true }],
    ['carry_unresolved', { notesToCarry: 1 }],
    ['over_capacity', { plannedMinutes: 481 }],
    ['sprint_not_planned', { status: 'closed' as const }],
  ])('gives %s for %o', (expected, change) => {
    expect(code(checkActivation({ ...base, ...change }))).toBe(expected);
  });

  it('shows an ended sprint as overdue instead of closing it', () => {
    expect(isOverdueForClosing('active', base.dates, d('2027-01-31'))).toBe(false);
    expect(isOverdueForClosing('active', base.dates, d('2027-02-01'))).toBe(true);
    expect(isOverdueForClosing('active', dates('2027-01-18', 1), d('2027-01-25'))).toBe(true);
  });
});

describe('goals', () => {
  it('keep to the limit and reuse a freed slot', () => {
    expect(freeGoalSlot([1, 3], 3)).toEqual({ ok: true, value: 2 });
    expect(code(freeGoalSlot([1, 2, 3], 3))).toBe('goal_limit');
    expect(freeGoalSlot([1, 2, 3], 4)).toEqual({ ok: true, value: 4 });
    expect(code(freeGoalSlot([4], 1))).toBe('goal_limit');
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
    review: { slipped: 'Two runs', why: 'A cold', nextChange: 'Plan less' },
    daysLeft: 0,
    closeEarly: false,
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

  it('needs a confirmation while the sprint still has days left', () => {
    const input = { ...base, decisions: [a, { noteId: 'b', decision: 'drop' as const }] };
    expect(code(checkClose({ ...input, daysLeft: 1 }))).toBe('close_early');
    expect(code(checkClose({ ...input, daysLeft: 1, closeEarly: true }))).toBe('ok');
    expect(code(checkClose({ ...input, daysLeft: -3 }))).toBe('ok');
  });

  it('always needs one change, and needs what slipped and why only when something did', () => {
    const decisions = [a, { noteId: 'b', decision: 'drop' as const }];
    const review = (change: object) => ({ ...base.review, ...change });
    expect(code(checkClose({ ...base, decisions, review: review({ nextChange: ' ' }) }))).toBe(
      'review_incomplete',
    );
    expect(code(checkClose({ ...base, decisions, review: review({ why: '' }) }))).toBe(
      'review_incomplete',
    );
    const finished = { ...base, notes: base.notes.slice(0, 1), decisions: [] };
    const short = review({ slipped: '', why: '' });
    expect(code(checkClose({ ...finished, review: short }))).toBe('ok');
    expect(
      code(checkClose({ ...finished, goals: [{ id: 'g1', met: false }], review: short })),
    ).toBe('review_incomplete');
  });
});
