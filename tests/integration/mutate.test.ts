import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ideas } from '@/db/schema';
import { mutate, reject, type MutationContext } from '@/server/mutate';
import { withinRateLimit } from '@/server/rate-limit';
import { changeTimezone } from '@/server/settings';
import { createTestDatabase, type TestDatabase } from './setup';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.drop());

const output: string[] = [];
beforeEach(() => {
  output.length = 0;
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((line: string) => void output.push(line));
  }
});

const request = (input: unknown, key = randomUUID(), action = 'park_idea') => ({
  action,
  key,
  actor: 'owner',
  requestId: randomUUID(),
  input,
});

async function parkIdea({ tx, audit }: MutationContext, body: string) {
  const [idea] = await tx.insert(ideas).values({ body }).returning();
  await audit({ action: 'parked', entity: 'idea', entityId: idea!.id, before: null, after: idea });
  return { id: idea!.id };
}

const TABLES = ['ideas', 'audit_events', 'idempotency_keys', 'planner'];
const snapshot = async () =>
  Promise.all(
    TABLES.map(
      async (table) =>
        (await t.owner.query(`select to_jsonb(x) as row from ${table} x order by 1::text`)).rows,
    ),
  );

describe('idempotency', () => {
  it('returns the first result for the same key and input', async () => {
    const r = request({ b: 1, a: 'x' });
    const first = await mutate(t.app, r, (c) => parkIdea(c, 'x'));
    const before = await snapshot();
    const again = await mutate(t.app, { ...r, input: { a: 'x', b: 1 } }, (c) => parkIdea(c, 'x'));
    expect(first).toMatchObject({ ok: true, replayed: false });
    expect(again).toEqual({ ...first, replayed: true });
    expect(await snapshot()).toEqual(before);
  });

  it('rejects the same key with a different input or action', async () => {
    const r = request({ a: 'x' });
    await mutate(t.app, r, (c) => parkIdea(c, 'x'));
    const before = await snapshot();
    for (const change of [{ input: { a: 'y' } }, { action: 'other' }]) {
      expect(await mutate(t.app, { ...r, ...change }, (c) => parkIdea(c, 'y'))).toMatchObject({
        ok: false,
        error: { code: 'key_reused' },
      });
    }
    expect(await snapshot()).toEqual(before);
  });

  it('saves once when ten identical requests arrive together', async () => {
    const r = request({ a: 'race' });
    const results = await Promise.all(
      Array.from({ length: 10 }, () => mutate(t.app, r, (c) => parkIdea(c, 'race'))),
    );
    expect(results.filter((result) => result.ok && !result.replayed)).toHaveLength(1);
    expect(results.filter((result) => result.ok && result.replayed)).toHaveLength(9);
    const { rows } = await t.owner.query(
      `select count(*)::int as n from ideas where body = 'race'`,
    );
    expect(rows).toEqual([{ n: 1 }]);
  });
});

describe('all or nothing', () => {
  const steps: [string, (c: MutationContext) => Promise<{ id: string }>][] = [
    ['before any write', async () => Promise.reject(new Error('injected'))],
    [
      'after the change, before the audit event',
      async ({ tx }) => {
        await tx.insert(ideas).values({ body: 'partial' });
        throw new Error('injected');
      },
    ],
    [
      'after the audit event',
      async (c) => {
        await parkIdea(c, 'partial');
        throw new Error('injected');
      },
    ],
    [
      'when a rule rejects the change late',
      async (c) => {
        await parkIdea(c, 'partial');
        return reject({ code: 'not_found', message: 'Gone.' });
      },
    ],
    [
      'when the change forgets its audit event',
      async ({ tx }) => {
        await tx.insert(ideas).values({ body: 'partial' });
        return { id: 'x' };
      },
    ],
  ];
  it.each(steps)('saves nothing if it fails %s', async (_, change) => {
    const before = await snapshot();
    const r = request({ a: 'retry' });
    expect((await mutate(t.app, r, change)).ok).toBe(false);
    expect(await snapshot()).toEqual(before);
    expect(await mutate(t.app, r, (c) => parkIdea(c, 'retry'))).toMatchObject({ replayed: false });
  });

  it('holds a real interactive transaction: reads see its own writes and others do not', async () => {
    await mutate(t.app, request({}), async (c) => {
      const saved = await parkIdea(c, 'visible inside');
      const inside = await c.tx.$count(ideas);
      const outside = await t.app.$count(ideas);
      expect(inside).toBe(outside + 1);
      return saved;
    });
  });
});

describe('versions and history', () => {
  const save = (timezone: string, expectedVersion: number) =>
    mutate(t.app, request({ timezone, expectedVersion }), (c) =>
      changeTimezone({ timezone, expectedVersion }, c),
    );

  it('accepts one of two edits made from the same version and returns the latest to the other', async () => {
    const results = await Promise.all([save('Europe/Paris', 1), save('Asia/Tokyo', 1)]);
    const winner = results.find((result) => result.ok);
    const loser = results.find((result) => !result.ok);
    expect(winner).toMatchObject({ value: { version: 2 } });
    expect(loser).toMatchObject({
      error: {
        code: 'conflict',
        latest: { version: 2, timezone: winner?.ok ? winner.value.timezone : '' },
      },
    });
  });

  it('records actor, action, entity, before, after, request and time', async () => {
    const r = request({});
    await mutate(t.app, r, (c) =>
      changeTimezone({ timezone: 'America/New_York', expectedVersion: 2 }, c),
    );
    const { rows } = await t.owner.query('select * from audit_events where request_id = $1', [
      r.requestId,
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor: 'owner',
      action: 'timezone_changed',
      entity: 'planner',
      entity_id: '1',
      after: { timezone: 'America/New_York' },
      created_at: expect.any(Date),
    });
  });

  it('rejects an unknown timezone', async () => {
    expect(await save('Mars/Olympus', 3)).toMatchObject({ error: { code: 'invalid_timezone' } });
  });
});

describe('logs and errors', () => {
  it('never contain private text, even when the database rejects it', async () => {
    const secret = 'CANARY-private-goal';
    const result = await mutate(t.app, request({ secret }), async ({ tx }) => {
      await tx.insert(ideas).values({ body: secret, status: 'bogus' as 'parked' });
      return {};
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'limit_reached' } });
    expect(JSON.stringify(result)).not.toContain('CANARY');
    expect(output.join()).toContain('ideas_status');
    expect(output.join()).not.toContain('CANARY');
  });

  it('includes the request id and action', async () => {
    const r = request({ a: 'logged' });
    await mutate(t.app, r, (c) => parkIdea(c, 'logged'));
    expect(JSON.parse(output.at(-1)!)).toMatchObject({
      event: 'mutation',
      requestId: r.requestId,
      action: 'park_idea',
      outcome: 'saved',
    });
  });
});

describe('rate limit', () => {
  it('counts parallel requests exactly and resets after the window', async () => {
    const limit = { max: 5, seconds: 60 };
    const results = await Promise.all(
      Array.from({ length: 12 }, () => withinRateLimit(t.app, 'test', limit)),
    );
    expect(results.filter(Boolean)).toHaveLength(5);
    await t.owner.query(`update rate_limits set window_start = now() - interval '61 seconds'`);
    expect(await withinRateLimit(t.app, 'test', limit)).toBe(true);
  });
});
