import 'server-only';
import { randomUUID } from 'node:crypto';
import { headers } from 'next/headers';
import { z } from 'zod';
import { db } from '@/db/client';
import { env } from './env';
import { describeError, log } from './log';
import { mutate, type Json, type MutationContext, type MutationResult } from './mutate';
import { getOwner, type Owner } from './owner';
import { withinRateLimit } from './rate-limit';

export const refuse = (
  code: 'forbidden' | 'rate_limited' | 'invalid_input' | 'unavailable',
  message: string,
) => ({ ok: false as const, error: { code, message } });

type Refused = ReturnType<typeof refuse>;
type Allowed<S extends z.ZodType> = { ok: true; owner: Owner; input: z.output<S> };

/** What every change must pass before it starts: origin, owner, rate limit, validation. */
export async function authorize<S extends z.ZodType>(
  request: { action: string; requestId: string; key: unknown; input: unknown },
  schema: S,
): Promise<Allowed<S> | Refused> {
  const { action, requestId } = request;
  if ((await headers()).get('origin') !== env().APP_URL) {
    log('warn', 'origin_rejected', { requestId, action });
    return refuse('forbidden', 'This request did not come from the planner.');
  }
  const owner = await getOwner();
  if (!owner) return refuse('forbidden', 'Sign in again to continue.');
  if (!(await withinRateLimit(db(), `mutate:${owner.userId}`, { max: 120, seconds: 60 }))) {
    return refuse('rate_limited', 'Too many changes at once. Wait a minute and try again.');
  }
  const parsed = schema.safeParse(request.input);
  if (!parsed.success || !z.uuid().safeParse(request.key).success) {
    return refuse('invalid_input', 'Check the form and try again.');
  }
  return { ok: true, owner, input: parsed.data };
}

/** Wraps every Server Action. */
export function ownerAction<S extends z.ZodType, T extends Json>(
  action: string,
  schema: S,
  change: (input: z.output<S>, context: MutationContext) => Promise<T>,
) {
  return async (key: string, input: z.input<S>): Promise<MutationResult<T>> => {
    const requestId = randomUUID();
    try {
      const allowed = await authorize({ action, requestId, key, input }, schema);
      if (!allowed.ok) return allowed;
      return await mutate(
        db(),
        { action, key, actor: allowed.owner.userId, requestId, input: allowed.input },
        (context) => change(allowed.input, context),
      );
    } catch (error) {
      log('error', 'action_failed', { requestId, action, ...describeError(error) });
      return refuse('unavailable', 'Nothing was saved. Try again in a moment.');
    }
  };
}
