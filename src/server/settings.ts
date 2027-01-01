import 'server-only';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { planner } from '@/db/schema';
import { isTimezone } from '@/domain/dates';
import { checkVersion, reject, type MutationContext } from './mutate';

export const timezoneInput = z.object({
  timezone: z.string().trim().min(1).max(64),
  expectedVersion: z.int().positive(),
});

export async function changeTimezone(
  input: z.output<typeof timezoneInput>,
  { tx, planner: current, audit }: MutationContext,
) {
  checkVersion(input.expectedVersion, { ...current });
  if (!isTimezone(input.timezone)) {
    reject({ code: 'invalid_timezone', message: 'That is not a known timezone.' });
  }
  const [saved] = await tx
    .update(planner)
    .set({ timezone: input.timezone, version: current.version + 1 })
    .where(eq(planner.id, current.id))
    .returning();
  if (!saved) throw new Error('The planner row is missing.');
  await audit({
    action: 'timezone_changed',
    entity: 'planner',
    entityId: String(current.id),
    before: { timezone: current.timezone },
    after: { timezone: saved.timezone },
  });
  return { timezone: saved.timezone, version: saved.version };
}
