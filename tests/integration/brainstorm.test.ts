import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { connect, type Database } from '@/db/client';
import { askInput, startTurn, type TurnResult } from '@/server/brainstorm';
import { priceOf, worstCase, type AskClaude, type ClaudeReply, type Price } from '@/server/claude';
import type { Turn } from '@/server/claude-prompt';
import { askDemo } from '@/demo/claude';
import { abandonPlan, openPlan } from '@/server/planning';
import { code, draftPlan, everything, reset, run, value } from './planner';
import { createTestDatabase, type TestDatabase } from './setup';

let t: TestDatabase;
const logs: string[] = [];
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.drop());
beforeEach(async () => {
  logs.length = 0;
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((line) => void logs.push(String(line)));
  }
  await reset(t);
});

const model = 'claude-sonnet-5-6';
const price = priceOf(model) as Price;
const USAGE = { inputTokens: 1000, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 800 };
const COST = 10_000;
const answer = (content: object): ClaudeReply => ({
  outcome: 'answered',
  text: JSON.stringify({ message: 'Hello.', questions: [], changes: [], ...content }),
  usage: USAGE,
});
/** Answers from a list and keeps what it was asked. */
function scripted(...replies: (ClaudeReply | (() => Promise<ClaudeReply>))[]) {
  const turns: Turn[] = [];
  const ask: AskClaude = async (turn) => {
    turns.push(turn);
    const reply = replies[Math.min(turns.length, replies.length) - 1];
    if (!reply) throw new Error('No reply is scripted.');
    return typeof reply === 'function' ? reply() : reply;
  };
  return { turns, ask };
}

async function start(
  ask: AskClaude,
  input: { sessionId: string; expectedVersion: number; text: string | null },
  key = randomUUID() as string,
  database: Database = t.app,
) {
  return startTurn(
    database,
    { key, actor: 'owner', requestId: randomUUID(), input: askInput.parse(input) },
    { model, price, ask },
  );
}
async function turn(...args: Parameters<typeof start>) {
  const started = await start(...args);
  if (!started.ok) return started.error.code;
  const { value: begun } = started;
  if (begun.state === 'replayed') return begun.value;
  const settled = await begun.finish(() => undefined);
  return settled.ok ? settled.value.outcome : settled.error.code;
}
const plan = async () => {
  const made = await draftPlan(t);
  return {
    ...made,
    at: (expectedVersion: number, text: string | null = 'Help me plan') => ({
      sessionId: made.sessionId,
      expectedVersion,
      text,
    }),
  };
};
const rows = async (table: string) => ((await everything(t))[table] ?? []).map(({ row }) => row);
const head = async () => {
  const { rows: found } = await t.owner.query<{
    number: number;
    cause: string;
    content: { items: Record<string, unknown>[]; suggestions: unknown[] };
  }>('select number, cause, content from draft_versions order by number desc limit 1');
  return found[0]!;
};
const suggestNote = (ref: string, parent: string, title = 'Stretch') =>
  answer({
    changes: [{ kind: 'note', ref, parent, title, estimateMinutes: 30, doneTest: 'Done' }],
  });

describe('a turn with Claude', () => {
  it('saves both messages, the cost, the proposal and a new draft version', async () => {
    const p = await plan();
    const claude = scripted(suggestNote('new', p.goal));
    expect(await turn(claude.ask, p.at(7))).toBe('answered');
    expect(claude.turns[0]).toMatchObject({ text: 'Help me plan', history: [] });
    expect(await rows('ai_calls')).toMatchObject([
      { status: 'settled', actual_micros: COST, input_tokens: 1000, output_tokens: 800 },
    ]);
    expect((await rows('chat_messages')).map(({ body }) => body).sort()).toEqual([
      'Hello.',
      'Help me plan',
    ]);
    expect(await rows('proposals')).toMatchObject([{ base_version: 7 }]);
    const latest = await head();
    expect(latest).toMatchObject({ number: 8, cause: 'claude' });
    expect(latest.content.items.at(-1)).toMatchObject({ title: 'Stretch', status: 'undecided' });
    expect(await code(p.commit(undefined, 8))).toBe('draft_undecided');
    for (const table of ['sprints', 'notes', 'sprint_goals']) expect(await rows(table)).toEqual([]);
  });

  it('asks once for a repeated key, and returns the first result', async () => {
    const p = await plan();
    let release: () => void = () => undefined;
    const claude = scripted(async () => {
      await new Promise<void>((done) => (release = done));
      return answer({});
    });
    const key = randomUUID();
    const first = await start(claude.ask, p.at(7), key);
    expect(await turn(claude.ask, p.at(7), key)).toBeNull();
    if (!first.ok || first.value.state !== 'started') throw new Error('The turn did not start.');
    const finished = first.value.finish(() => undefined);
    release();
    expect(await finished).toMatchObject({ ok: true, value: { outcome: 'answered' } });
    expect(await turn(claude.ask, p.at(7), key)).toEqual({ outcome: 'answered' } as TurnResult);
    expect(await turn(claude.ask, p.at(7, 'Something else'), key)).toBe('key_reused');
    expect(claude.turns).toHaveLength(1);
  });

  it('keeps the owner’s words when they edit the draft while Claude answers', async () => {
    const p = await plan();
    const claude = scripted(async () => {
      await p.edit({
        type: 'put',
        item: {
          id: p.first,
          kind: 'note',
          status: 'accepted',
          goalId: p.goal,
          title: 'My own words',
          estimateMinutes: 60,
          doneTest: 'Logged',
          noteId: null,
        },
      });
      return suggestNote(p.first, p.goal, 'Claude words');
    });
    expect(await turn(claude.ask, p.at(7))).toBe('answered');
    const { number, content } = await head();
    expect(number).toBe(9);
    expect(content.items.find(({ id }) => id === p.first)).toMatchObject({ title: 'My own words' });
    expect(content.suggestions).toMatchObject([{ clash: true, item: { title: 'Claude words' } }]);
  });

  it.each<[string, ClaudeReply, string]>([
    ['text that is not JSON', { outcome: 'answered', text: 'Sure!', usage: USAGE }, 'invalid'],
    ['a missing field', { outcome: 'answered', text: '{"message":"Hi"}', usage: USAGE }, 'invalid'],
    [
      'a change that claims to be accepted',
      answer({
        changes: [
          { kind: 'year_goal', ref: 'y', title: 'T', why: 'W', year: 2027, status: 'accepted' },
        ],
      }),
      'invalid',
    ],
    ['one bad change among good ones', suggestNote('a', randomUUID()), 'invalid'],
    ['a refusal', { outcome: 'refused', text: '', usage: USAGE }, 'refused'],
    ['a truncated answer that still parses', { ...answer({}), outcome: 'truncated' }, 'truncated'],
  ])('uses nothing from %s, but records its cost', async (_, reply, outcome) => {
    const p = await plan();
    expect(await turn(scripted(reply).ask, p.at(7))).toBe(outcome);
    expect(await rows('ai_calls')).toMatchObject([{ status: 'settled', actual_micros: COST }]);
    expect(await rows('proposals')).toEqual([]);
    expect(await rows('chat_messages')).toMatchObject([{ role: 'owner' }]);
    expect((await head()).number).toBe(7);
  });

  it('asks again about the last message after a failure, without repeating it', async () => {
    const p = await plan();
    const claude = scripted({ outcome: 'overloaded', text: '', usage: null }, answer({}));
    expect(await turn(claude.ask, p.at(7))).toBe('overloaded');
    expect(await turn(claude.ask, p.at(7, null))).toBe('answered');
    expect(claude.turns[1]).toMatchObject({ text: 'Help me plan', history: [] });
    expect(await rows('chat_messages')).toHaveLength(2);
    expect(await turn(claude.ask, p.at(7, null))).toBe('conflict');
  });

  it('asks nothing before there is a year goal, or from an old version', async () => {
    const { id: sessionId } = await value(run(t.app, openPlan, {}));
    const claude = scripted(answer({}));
    expect(await turn(claude.ask, { sessionId, expectedVersion: 1, text: 'Hi' })).toBe(
      'invalid_input',
    );
    expect(await turn(claude.ask, { sessionId, expectedVersion: 2, text: 'Hi' })).toBe('conflict');
    expect(claude.turns).toEqual([]);
    expect(await rows('ai_calls')).toEqual([]);
  });

  it('shows at most five questions in a plan', async () => {
    const p = await plan();
    const questions = ['One?', 'Two?', 'Three?', 'Four?'];
    const claude = scripted(answer({ questions }));
    await turn(claude.ask, p.at(7));
    await turn(claude.ask, p.at(7));
    await turn(claude.ask, p.at(7));
    expect(claude.turns.map(({ state }) => state.questionsLeft)).toEqual([5, 1, 0]);
    const bodies = (await rows('chat_messages')).filter(({ role }) => role === 'claude');
    expect(JSON.stringify(bodies).match(/\?/g)).toHaveLength(5);
  });

  it('records the cost but not the answer when the plan was closed meanwhile', async () => {
    const p = await plan();
    const claude = scripted(async () => {
      await value(run(t.app, abandonPlan, { sessionId: p.sessionId, expectedVersion: 7 }));
      return suggestNote('new', p.goal);
    });
    expect(await turn(claude.ask, p.at(7))).toBe('plan_closed');
    expect(await rows('ai_calls')).toMatchObject([{ status: 'settled' }]);
    expect((await head()).number).toBe(7);
  });
});

describe('the cost cap', () => {
  const cap = (session: number, month = 5_000_000) =>
    t.owner.query(
      `update planner set session_cap_micros = ${session}, month_cap_micros = ${month}`,
    );
  const oneTurn = async (p: Awaited<ReturnType<typeof plan>>) => {
    const claude = scripted({ outcome: 'timeout', text: '', usage: null });
    await turn(claude.ask, p.at(7));
    return worstCase(claude.turns[0]!, model, price);
  };

  it('reserves the worst case and keeps it when the cost is unknown', async () => {
    const p = await plan();
    const worst = await oneTurn(p);
    expect(await rows('ai_calls')).toMatchObject([
      { status: 'unknown', reserved_micros: worst, actual_micros: null },
    ]);
    await cap(worst * 2 - 1);
    const claude = scripted(answer({}));
    expect(await turn(claude.ask, p.at(7))).toBe('limit_reached');
    expect(claude.turns).toEqual([]);
    expect(await rows('chat_messages')).toHaveLength(1);
  });

  it('holds for the month across plans, and last month does not count', async () => {
    const p = await plan();
    const worst = await oneTurn(p);
    await value(run(t.app, abandonPlan, { sessionId: p.sessionId, expectedVersion: 7 }));
    await cap(5_000_000, worst * 2 - 1);
    const next = await plan();
    const claude = scripted(answer({}));
    expect(await turn(claude.ask, next.at(7))).toBe('limit_reached');
    await t.owner.query(`update ai_calls set created_at = now() - interval '32 days'`);
    expect(await turn(claude.ask, next.at(7))).toBe('answered');
  });

  it('is never passed by parallel requests', async () => {
    const p = await plan();
    const worst = await oneTurn(p);
    await t.owner.query('update ai_calls set status = $1', ['unknown']);
    await cap(Math.floor(worst * 2.5));
    const claude = scripted({ outcome: 'unreachable', text: '', usage: null });
    for (let round = 0; round < 3; round++) {
      await Promise.all(Array.from({ length: 8 }, () => turn(claude.ask, p.at(7))));
    }
    const calls = await rows('ai_calls');
    expect(calls).toHaveLength(2);
    const reserved = calls.reduce((sum, row) => sum + Number(row.reserved_micros), 0);
    expect(reserved).toBeLessThanOrEqual(Math.floor(worst * 2.5));
  });

  it('allows one call at a time, until an unfinished one is too old to be running', async () => {
    const p = await plan();
    const claude = scripted(answer({}));
    await start(claude.ask, p.at(7));
    expect(await turn(claude.ask, p.at(7, 'Again'))).toBe('limit_reached');
    await t.owner.query(`update ai_calls set created_at = now() - interval '181 seconds'`);
    expect(await turn(claude.ask, p.at(7, null))).toBe('answered');
    const statuses = (await rows('ai_calls')).map(({ status }) => status);
    expect(statuses.sort()).toEqual(['reserved', 'settled']);
  });
});

describe('failures while saving', () => {
  /** Refuses one write, counted across the whole turn. */
  function failing(at: () => number) {
    let writes = 0;
    class FailingClient extends pg.Client {
      override query(...args: unknown[]) {
        const [first] = args;
        const text = typeof first === 'string' ? first : (first as { text: string }).text;
        if (/^(insert|update|delete)/i.test(text) && ++writes === at()) {
          return Promise.reject(new Error('injected')) as never;
        }
        return (super.query as (...all: unknown[]) => never)(...args);
      }
    }
    return new pg.Pool({ connectionString: t.appUrl, max: 1, Client: FailingClient });
  }

  it('sends nothing when the reservation cannot be saved', async () => {
    const p = await plan();
    const before = await everything(t);
    for (let at = 1; at <= 4; at++) {
      const pool = failing(() => at);
      const claude = scripted(answer({}));
      expect(await turn(claude.ask, p.at(7), randomUUID(), connect(pool))).toBe('unavailable');
      expect(claude.turns).toEqual([]);
      expect(await everything(t)).toEqual(before);
      await pool.end();
    }
  });

  it('saves a paid answer once, whichever write fails first', async () => {
    const p = await plan();
    let version = 7;
    // Four writes reserve the turn, then eight settle it.
    for (const at of [5, 8, 12]) {
      const pool = failing(() => at);
      const claude = scripted(suggestNote(`new-${at}`, p.goal, `Note ${at}`));
      const outcome = await turn(claude.ask, p.at(version), randomUUID(), connect(pool));
      expect(outcome).toBe('answered');
      expect(claude.turns).toHaveLength(1);
      version++;
      await pool.end();
    }
    expect(logs.filter((line) => line.includes('"failed"'))).toHaveLength(3);
    expect(await rows('proposals')).toHaveLength(3);
    expect((await head()).content.items).toHaveLength(8);
    expect((await rows('ai_calls')).map(({ status }) => status)).toEqual(
      Array(3).fill('settled') as string[],
    );
  });
});

describe('privacy', () => {
  it('writes no chat or goal text to the log or the history', async () => {
    const p = await plan();
    const claude = scripted(answer({ message: 'canary answer', questions: ['canary question?'] }));
    await turn(claude.ask, p.at(7, 'canary message'));
    await turn(scripted({ outcome: 'answered', text: 'canary broken', usage: USAGE }).ask, p.at(7));
    expect(logs.length).toBeGreaterThan(3);
    expect(logs.join()).not.toContain('canary');
    const all = await everything(t);
    expect(JSON.stringify(all.chat_messages)).toContain('canary message');
    expect(JSON.stringify([all.audit_events, all.idempotency_keys])).not.toContain('canary');
  });

  it('sends nothing about the board, the backlog, to-dos or parked ideas', async () => {
    await t.owner.query(`
      insert into notes (title) values ('canary backlog');
      insert into todos (title) values ('canary to-do');
      insert into ideas (body) values ('canary idea');
    `);
    const p = await plan();
    const claude = scripted(answer({}));
    await turn(claude.ask, p.at(7));
    expect(JSON.stringify(claude.turns)).not.toContain('canary');
    expect(JSON.stringify(claude.turns)).toContain('Run 10 km');
  });
});

describe('the scripted demo', () => {
  it('asks first, then proposes, then suggests a change', async () => {
    const { id: sessionId } = await value(run(t.app, openPlan, {}));
    await t.owner.query(
      `insert into year_goals (year, title, why) values (2027, 'Swim 1 km', 'My back')`,
    );
    const say = (expectedVersion: number) =>
      turn(askDemo, { sessionId, expectedVersion, text: 'Go on' });
    expect(await say(1)).toBe('answered');
    expect((await head()).number).toBe(1);
    expect(await say(1)).toBe('answered');
    expect((await head()).content.items).toHaveLength(5);
    expect(await say(2)).toBe('answered');
    expect((await head()).number).toBe(3);
  });
});
