import type { IsoDate } from './dates';

export type DueGroup = 'overdue' | 'today' | 'upcoming' | 'no_date';
const ORDER: DueGroup[] = ['overdue', 'today', 'upcoming', 'no_date'];

export function dueGroup(dueOn: IsoDate | null, today: IsoDate): DueGroup {
  if (dueOn === null) return 'no_date';
  if (dueOn < today) return 'overdue';
  return dueOn === today ? 'today' : 'upcoming';
}

export function sortTodos<T extends { dueOn: IsoDate | null }>(
  todos: readonly T[],
  today: IsoDate,
) {
  return [...todos].sort(
    (a, b) =>
      ORDER.indexOf(dueGroup(a.dueOn, today)) - ORDER.indexOf(dueGroup(b.dueOn, today)) ||
      (a.dueOn ?? '').localeCompare(b.dueOn ?? ''),
  );
}
