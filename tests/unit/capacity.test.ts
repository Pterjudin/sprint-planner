import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { capacityLimit, checkCapacity, checkHours, WEEK_MINUTES } from '@/domain/capacity';
import { PLANNED_PERCENTS } from '@/domain/sprint';

const MAX_SPRINT_MINUTES = 2 * WEEK_MINUTES;

const hours = fc
  .tuple(
    fc.integer({ min: 0, max: MAX_SPRINT_MINUTES }),
    fc.integer({ min: 0, max: 100 }),
    fc.constantFrom(...PLANNED_PERCENTS),
  )
  .map(([availableMinutes, percent, plannedPercent]) => ({
    availableMinutes,
    plannedPercent,
    lifeAdminMinutes: Math.floor((availableMinutes * percent) / 100),
  }));

describe('capacity', () => {
  it('subtracts life admin before applying the planned share', () => {
    const h = { availableMinutes: 1200, lifeAdminMinutes: 120 };
    expect(capacityLimit({ ...h, plannedPercent: 80 })).toBe(864);
    expect(capacityLimit({ ...h, plannedPercent: 100 })).toBe(1080);
  });

  it('accepts exactly the limit and reports by how much a plan is over', () => {
    const h = { availableMinutes: 1200, lifeAdminMinutes: 120, plannedPercent: 80 };
    expect(checkCapacity(h, 864)).toEqual({ ok: true, value: { free: 0 } });
    expect(checkCapacity(h, 879)).toMatchObject({
      ok: false,
      error: { code: 'over_capacity', details: { overMinutes: 15 } },
    });
  });

  it('matches the integer inequality the database uses', async () => {
    await fc.assert(
      fc.property(hours, fc.integer({ min: 0, max: MAX_SPRINT_MINUTES }), (h, planned) => {
        const database =
          planned * 100 <= (h.availableMinutes - h.lifeAdminMinutes) * h.plannedPercent;
        expect(checkCapacity(h, planned).ok).toBe(database);
      }),
    );
  });

  it('never plans into the buffer', async () => {
    await fc.assert(
      fc.property(hours, (h) => {
        expect(capacityLimit(h) * 100).toBeLessThanOrEqual(
          (h.availableMinutes - h.lifeAdminMinutes) * h.plannedPercent,
        );
      }),
    );
  });

  it.each([
    { availableMinutes: 60, lifeAdminMinutes: 61 },
    { availableMinutes: -1, lifeAdminMinutes: 0 },
    { availableMinutes: 60.5, lifeAdminMinutes: 0 },
    { availableMinutes: MAX_SPRINT_MINUTES + 1, lifeAdminMinutes: 0 },
  ])('rejects impossible hours %o', (h) => {
    expect(checkHours({ ...h, plannedPercent: 80 }, 2).ok).toBe(false);
  });

  it('allows more hours in a longer sprint', () => {
    const h = { availableMinutes: MAX_SPRINT_MINUTES, lifeAdminMinutes: 0, plannedPercent: 80 };
    expect(checkHours(h, 2).ok).toBe(true);
    expect(checkHours(h, 1).ok).toBe(false);
  });
});
