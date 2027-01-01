import 'server-only';
import { randomUUID } from 'node:crypto';
import { headers } from 'next/headers';
import { z } from 'zod';
import { db } from '@/db/client';
import { env } from './env';
import { describeError, log } from './log';
import { mutate, type Json, type MutationContext, type MutationResult } from './mutate';
import { getOwner } from './owner';
import { withinRateLimit } from './rate-limit';

const refuse = (
  code: 'forbidden' | 'rate_limited' | 'invalid_input' | 'unavailable',
  message: string,
) => ({ ok: false as const, error: { code, message } });

/** Wraps every Server Action: origin, owner, rate limit, validation, then `mutate`. */
export function ownerAction<S extends z.ZodType, T extends Json>(
  action: string,
  schema: S,
  change: (input: z.output<S>, context: MutationContext) => Promise<T>,
) {
  return async (key: string, input: z.input<S>): Promise<MutationResult<T>> => {
    const requestId = randomUUID();
    try {
      if ((await headers()).get('origin') !== env().APP_URL) {
        log('warn', 'origin_rejected', { requestId, action });
        return refuse('forbidden', 'This request did not come from the planner.');
      }
      const owner = await getOwner();
      if (!owner) return refuse('forbidden', 'Sign in again to continue.');
      if (!(await withinRateLimit(db(), `mutate:${owner.userId}`, { max: 120, seconds: 60 }))) {
        return refuse('rate_limited', 'Too many changes at once. Wait a minute and try again.');
      }
      const parsed = schema.safeParse(input);
      if (!parsed.success || !z.uuid().safeParse(key).success) {
        return refuse('invalid_input', 'Check the form and try again.');
      }
      return await mutate(
        db(),
        { action, key, actor: owner.userId, requestId, input: parsed.data },
        (context) => change(parsed.data, context),
      );
    } catch (error) {
      log('error', 'action_failed', { requestId, action, ...describeError(error) });
      return refuse('unavailable', 'Nothing was saved. Try again in a moment.');
    }
  };
}
