import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  daysBetween,
  isoWeekday,
  isTimezone,
  nextSprintStart,
  parseIsoDate,
  sprintEnd,
  sprintTouchesQuarter,
  todayIn,
  type IsoDate,
} from '@/domain/dates';

const d = (value: string) => value as IsoDate;
const sprint = (startsOn: string, weeks = 2) => ({ startsOn: d(startsOn), weeks });
const anyDate = fc.integer({ min: -3650, max: 36500 }).map((n) => addDays(d('2027-01-01'), n));

describe('calendar dates', () => {
  it.each(['2027-02-29', '2027-13-01', '2027-1-4', '', '2027-04-31'])('rejects %s', (value) => {
    expect(parseIsoDate(value).ok).toBe(false);
  });

  it('accepts 29 February only in leap years', () => {
    expect(parseIsoDate('2028-02-29').ok).toBe(true);
    expect(addDays(d('2028-02-28'), 1)).toBe('2028-02-29');
    expect(addDays(d('2027-02-28'), 1)).toBe('2027-03-01');
  });

  it('runs a sprint for whole weeks from any day', () => {
    expect(sprintEnd(sprint('2027-01-18'))).toBe('2027-01-31');
    expect(isoWeekday(d('2027-01-18'))).toBe(1);
    expect(isoWeekday(d('2027-01-31'))).toBe(7);
    expect(sprintEnd(sprint('2027-01-20', 1))).toBe('2027-01-26');
    expect(sprintEnd(sprint('2027-01-20', 4))).toBe('2027-02-16');
  });

  it.each([
    ['spring clock change', '2027-03-15', '2027-03-28'],
    ['autumn clock change', '2027-10-18', '2027-10-31'],
    ['year end', '2027-12-20', '2028-01-02'],
    ['leap day', '2028-02-21', '2028-03-05'],
  ])('keeps 14 calendar days across %s', (_, start, end) => {
    expect(sprintEnd(sprint(start))).toBe(end);
    expect(daysBetween(d(start), d(end))).toBe(13);
  });

  it('changes day at local midnight on both sides of the UK clock changes', () => {
    expect(todayIn('Europe/London', new Date('2027-03-27T23:59:59Z'))).toBe('2027-03-27');
    expect(todayIn('Europe/London', new Date('2027-03-28T22:59:59Z'))).toBe('2027-03-28');
    expect(todayIn('Europe/London', new Date('2027-03-28T23:00:00Z'))).toBe('2027-03-29');
    expect(todayIn('Europe/London', new Date('2027-10-30T23:00:00Z'))).toBe('2027-10-31');
    expect(todayIn('Europe/London', new Date('2027-10-31T23:30:00Z'))).toBe('2027-10-31');
    expect(todayIn('Europe/London', new Date('2027-11-01T00:00:00Z'))).toBe('2027-11-01');
  });

  it("uses the owner's timezone, not the machine's", () => {
    const now = new Date('2027-01-18T05:00:00Z');
    expect(todayIn('America/Los_Angeles', now)).toBe('2027-01-17');
    expect(todayIn('Pacific/Kiritimati', now)).toBe('2027-01-18');
    expect(isTimezone('Europe/London')).toBe(true);
    expect(isTimezone('Mars/Olympus')).toBe(false);
  });

  it('suggests the next free Monday for a first sprint', () => {
    expect(nextSprintStart(d('2027-01-01'), null)).toBe('2027-01-04');
    expect(nextSprintStart(d('2027-01-04'), null)).toBe('2027-01-04');
  });

  it('follows the last sprint at once, and keeps its weekday after a gap', () => {
    expect(nextSprintStart(d('2027-01-20'), sprint('2027-01-18'))).toBe('2027-02-01');
    expect(nextSprintStart(d('2027-01-20'), sprint('2027-01-16', 1))).toBe('2027-01-23');
    expect(nextSprintStart(d('2027-03-01'), sprint('2027-01-16', 1))).toBe('2027-03-06');
  });

  it('never suggests a start inside the last sprint, or a different weekday', async () => {
    const weeks = fc.integer({ min: 1, max: 4 });
    await fc.assert(
      fc.property(anyDate, anyDate, weeks, (today, startsOn, length) => {
        const last = { startsOn, weeks: length };
        const start = nextSprintStart(today, last);
        expect(start > sprintEnd(last) && start >= today).toBe(true);
        expect(isoWeekday(start)).toBe(isoWeekday(startsOn));
      }),
    );
  });

  it('always suggests a first Monday within a week', async () => {
    await fc.assert(
      fc.property(anyDate, (today) => {
        const start = nextSprintStart(today, null);
        expect(isoWeekday(start)).toBe(1);
        expect(daysBetween(today, start)).toBeGreaterThanOrEqual(0);
        expect(daysBetween(today, start)).toBeLessThan(7);
      }),
    );
  });

  it('adds and subtracts days without loss', async () => {
    await fc.assert(
      fc.property(anyDate, fc.integer({ min: -800, max: 800 }), (date, n) => {
        expect(daysBetween(date, addDays(date, n))).toBe(n);
      }),
    );
  });

  it('links a sprint to either quarter it touches', () => {
    const start = sprint('2027-12-20');
    expect(sprintTouchesQuarter(start, { year: 2027, quarter: 4 })).toBe(true);
    expect(sprintTouchesQuarter(start, { year: 2028, quarter: 1 })).toBe(true);
    expect(sprintTouchesQuarter(start, { year: 2027, quarter: 1 })).toBe(false);
    expect(sprintTouchesQuarter(sprint('2027-12-20', 1), { year: 2028, quarter: 1 })).toBe(false);
  });
});
