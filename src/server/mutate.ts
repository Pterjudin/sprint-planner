import 'server-only';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Database, Transaction } from '@/db/client';
import { auditEvents, idempotencyKeys, planner } from '@/db/schema';
import type { DomainError, Result } from '@/domain/result';
import { describeError, log } from './log';

export type MutationError =
  | DomainError
  | { code: 'conflict'; message: string; latest: unknown }
  | {
      code:
        | 'invalid_input'
        | 'key_reused'
        | 'rate_limited'
        | 'forbidden'
        | 'not_found'
        | 'limit_reached'
        | 'unavailable';
      message: string;
    };

export type MutationResult<T> =
  { ok: true; value: T; replayed: boolean } | { ok: false; error: MutationError };

class Rejected extends Error {
  constructor(readonly reason: MutationError) {
    super(reason.code);
  }
}

export const reject = (reason: MutationError): never => {
  throw new Rejected(reason);
};

export function must<T>(result: Result<T>): T {
  return result.ok ? result.value : reject(result.error);
}

/** For a row the database has just returned. Missing means a bug, so nothing is saved. */
export function present<T>(row: T | undefined): T {
  if (row === undefined) throw new Error('The database returned no row.');
  return row;
}

export function checkVersion(expected: number, latest: { version: number }) {
  if (expected !== latest.version) {
    reject({ code: 'conflict', message: 'This changed somewhere else.', latest });
  }
}

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

function canonical(value: unknown): string {
  return JSON.stringify(value, (_, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
}

export const hashRequest = (action: string, input: unknown) =>
  createHash('sha256')
    .update(canonical([action, input]))
    .digest('hex');

export type AuditEntry = {
  action: string;
  entity: string;
  entityId: string;
  before: unknown;
  after: unknown;
};

export type MutationContext = {
  tx: Transaction;
  planner: typeof planner.$inferSelect;
  audit: (entry: AuditEntry) => Promise<void>;
};

export type MutationRequest = {
  action: string;
  key: string;
  actor: string;
  requestId: string;
  input: unknown;
  /** Saves the key without a result, for work that a later transaction completes. */
  pending?: boolean;
};

/**
 * The only way the app writes. One transaction holds the lock, the idempotency key,
 * the change and its audit events, so either all of them are saved or none are.
 */
export async function mutate<T extends Json>(
  database: Database,
  request: MutationRequest,
  change: (context: MutationContext) => Promise<T>,
): Promise<MutationResult<T>> {
  const startedAt = performance.now();
  const finish = (outcome: string, extra = {}) =>
    log(outcome === 'failed' ? 'error' : 'info', 'mutation', {
      requestId: request.requestId,
      action: request.action,
      outcome,
      durationMs: Math.round(performance.now() - startedAt),
      ...extra,
    });

  try {
    const done = await database.transaction(async (tx) => {
      const [owner] = await tx.select().from(planner).for('update');
      if (!owner) throw new Error('The planner row is missing.');

      const requestHash = hashRequest(request.action, request.input);
      const [saved] = await tx
        .select()
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.key, request.key));
      if (saved) {
        if (saved.requestHash !== requestHash) {
          reject({ code: 'key_reused', message: 'This request was already used for a change.' });
        }
        return { value: saved.result as T, replayed: true };
      }

      let audited = 0;
      const value = await change({
        tx,
        planner: owner,
        audit: async (entry) => {
          await tx
            .insert(auditEvents)
            .values({ ...entry, actor: request.actor, requestId: request.requestId });
          audited++;
        },
      });
      if (audited === 0) throw new Error(`${request.action} wrote no audit event.`);

      await tx.insert(idempotencyKeys).values({
        key: request.key,
        action: request.action,
        requestHash,
        status: request.pending ? 'in_progress' : 'complete',
        result: request.pending ? null : value,
      });
      return { value, replayed: false };
    });
    finish(done.replayed ? 'replayed' : 'saved');
    return { ok: true, ...done };
  } catch (error) {
    if (error instanceof Rejected) {
      finish(error.reason.code);
      return { ok: false, error: error.reason };
    }
    const described = describeError(error);
    finish('failed', described);
    return {
      ok: false,
      error:
        described.errorCode && ['23505', '23514', '23P01'].includes(described.errorCode)
          ? { code: 'limit_reached', message: 'That would break a planner limit. Nothing changed.' }
          : { code: 'unavailable', message: 'Nothing was saved. Try again in a moment.' },
    };
  }
}
