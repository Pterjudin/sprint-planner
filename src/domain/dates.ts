import { fail, ok, type Result } from './result';

/** A calendar date as YYYY-MM-DD. It has no time and no timezone. */
export type IsoDate = string & { readonly __brand: 'IsoDate' };

const DAY_MS = 86_400_000;
export const SPRINT_DAYS = 14;

const toDayNumber = (date: IsoDate) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const fromDayNumber = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10) as IsoDate;

export function parseIsoDate(input: string): Result<IsoDate> {
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(input) &&
    !Number.isNaN(Date.parse(`${input}T00:00:00Z`)) &&
    new Date(`${input}T00:00:00Z`).toISOString().startsWith(input);
  return valid ? ok(input as IsoDate) : fail('invalid_date', 'Enter a real date as YYYY-MM-DD.');
}

export const addDays = (date: IsoDate, days: number) => fromDayNumber(toDayNumber(date) + days);

export const daysBetween = (from: IsoDate, to: IsoDate) => toDayNumber(to) - toDayNumber(from);

/** 1 is Monday and 7 is Sunday. Day 0 of the Unix epoch was a Thursday. */
export const isoWeekday = (date: IsoDate) => ((((toDayNumber(date) + 3) % 7) + 7) % 7) + 1;

export const sprintEnd = (startsOn: IsoDate) => addDays(startsOn, SPRINT_DAYS - 1);

export function isTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function todayIn(timezone: string, now: Date): IsoDate {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}` as IsoDate;
}

export function nextSprintStart(today: IsoDate, lastSprintEnd: IsoDate | null): IsoDate {
  const earliest =
    lastSprintEnd !== null && lastSprintEnd >= today ? addDays(lastSprintEnd, 1) : today;
  return addDays(earliest, (8 - isoWeekday(earliest)) % 7);
}

export type Quarter = { year: number; quarter: number };

const quarterOf = (date: IsoDate): Quarter => ({
  year: Number(date.slice(0, 4)),
  quarter: Math.ceil(Number(date.slice(5, 7)) / 3),
});

export function sprintTouchesQuarter(startsOn: IsoDate, { year, quarter }: Quarter): boolean {
  return [quarterOf(startsOn), quarterOf(sprintEnd(startsOn))].some(
    (q) => q.year === year && q.quarter === quarter,
  );
}
