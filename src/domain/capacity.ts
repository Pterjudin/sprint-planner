import { fail, ok, type Result } from './result';

export const PLANNED_PERCENT = 80;
export const MAX_SPRINT_MINUTES = 14 * 24 * 60;

export type Hours = { availableMinutes: number; lifeAdminMinutes: number };

export function checkHours({ availableMinutes, lifeAdminMinutes }: Hours): Result<Hours> {
  const valid =
    Number.isInteger(availableMinutes) &&
    Number.isInteger(lifeAdminMinutes) &&
    availableMinutes >= 0 &&
    availableMinutes <= MAX_SPRINT_MINUTES &&
    lifeAdminMinutes >= 0 &&
    lifeAdminMinutes <= availableMinutes;
  return valid
    ? ok({ availableMinutes, lifeAdminMinutes })
    : fail(
        'invalid_minutes',
        'Hours must be whole minutes, and life admin cannot exceed your available time.',
      );
}

export const capacityLimit = ({ availableMinutes, lifeAdminMinutes }: Hours) =>
  Math.floor(((availableMinutes - lifeAdminMinutes) * PLANNED_PERCENT) / 100);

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
