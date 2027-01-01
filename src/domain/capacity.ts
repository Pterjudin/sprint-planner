import { fail, ok, type Result } from './result';

export const WEEK_MINUTES = 7 * 24 * 60;

export type Hours = {
  availableMinutes: number;
  lifeAdminMinutes: number;
  /** How much of the free time may be planned. The rest is a buffer. */
  plannedPercent: number;
};

export function checkHours(
  { availableMinutes, lifeAdminMinutes }: Hours,
  weeks: number,
): Result<null> {
  const valid =
    Number.isInteger(availableMinutes) &&
    Number.isInteger(lifeAdminMinutes) &&
    availableMinutes >= 0 &&
    availableMinutes <= weeks * WEEK_MINUTES &&
    lifeAdminMinutes >= 0 &&
    lifeAdminMinutes <= availableMinutes;
  return valid
    ? ok(null)
    : fail(
        'invalid_minutes',
        'Hours must fit in the sprint, and life admin cannot exceed your available time.',
      );
}

export const capacityLimit = ({ availableMinutes, lifeAdminMinutes, plannedPercent }: Hours) =>
  Math.floor(((availableMinutes - lifeAdminMinutes) * plannedPercent) / 100);

export function checkCapacity(hours: Hours, plannedMinutes: number): Result<{ free: number }> {
  const limit = capacityLimit(hours);
  const free = limit - plannedMinutes;
  return free < 0
    ? fail('over_capacity', `This plan is ${-free} minutes over your limit.`, {
        overMinutes: -free,
        limitMinutes: limit,
        plannedMinutes,
      })
    : ok({ free });
}
