import { sprintEnd, type IsoDate, type SprintDates } from './dates';

export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

const utc = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options });
const dayMonth = utc({ day: 'numeric', month: 'long' });
const weekday = utc({ weekday: 'short', day: 'numeric', month: 'short' });
const asDate = (date: IsoDate) => new Date(`${date}T00:00:00Z`);

export const formatDay = (date: IsoDate) => weekday.format(asDate(date));

export function formatSprint(dates: SprintDates): string {
  const { startsOn } = dates;
  const end = sprintEnd(dates);
  const sameMonth = startsOn.slice(0, 7) === end.slice(0, 7);
  const first = sameMonth
    ? String(asDate(startsOn).getUTCDate())
    : dayMonth.format(asDate(startsOn));
  return `${first} to ${dayMonth.format(asDate(end))}`;
}

export const formatWeeks = (weeks: number) => (weeks === 1 ? '1 week' : `${weeks} weeks`);
