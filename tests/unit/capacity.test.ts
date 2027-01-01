import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { capacityLimit, checkCapacity, checkHours, MAX_SPRINT_MINUTES } from '@/domain/capacity';

const hours = fc
  .tuple(fc.integer({ min: 0, max: MAX_SPRINT_MINUTES }), fc.integer({ min: 0, max: 100 }))
  .map(([availableMinutes, percent]) => ({
    availableMinutes,
    lifeAdminMinutes: Math.floor((availableMinutes * percent) / 100),
  }));

describe('capacity', () => {
  it('subtracts life admin before applying 80%', () => {
    expect(capacityLimit({ availableMinutes: 1200, lifeAdminMinutes: 120 })).toBe(864);
  });

  it('accepts exactly the limit and reports by how much a plan is over', () => {
    const h = { availableMinutes: 1200, lifeAdminMinutes: 120 };
    expect(checkCapacity(h, 864)).toEqual({ ok: true, value: { free: 0 } });
    expect(checkCapacity(h, 879)).toMatchObject({
      ok: false,
      error: { code: 'over_capacity', details: { overMinutes: 15 } },
    });
  });

  it('matches the integer inequality the database uses', async () => {
    await fc.assert(
      fc.property(hours, fc.integer({ min: 0, max: MAX_SPRINT_MINUTES }), (h, planned) => {
        const database = planned * 100 <= (h.availableMinutes - h.lifeAdminMinutes) * 80;
        expect(checkCapacity(h, planned).ok).toBe(database);
      }),
    );
  });

  it('never plans into the 20% buffer', async () => {
    await fc.assert(
      fc.property(hours, (h) => {
        expect(capacityLimit(h) * 5).toBeLessThanOrEqual(
          (h.availableMinutes - h.lifeAdminMinutes) * 4,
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
    expect(checkHours(h).ok).toBe(false);
  });
});
