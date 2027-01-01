import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { askAnthropic } from '@/server/claude';
import type { Turn } from '@/server/claude-prompt';

// The real SDK against a local server that speaks Anthropic's stream format.
const KEY = 'canary-key-0f9a';
const GOAL = 'canary goal text';
type Handler = (response: ServerResponse) => void;
let respond: Handler;
let requests: { headers: IncomingMessage['headers']; body: Record<string, unknown> }[] = [];
const server = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk: Buffer) => (body += chunk.toString()));
  request.on('end', () => {
    requests.push({
      headers: request.headers,
      body: JSON.parse(body) as Record<string, unknown>,
    });
    respond(response);
  });
});
let baseURL = '';
beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const logs: unknown[] = [];
beforeEach(() => {
  requests = [];
  logs.length = 0;
  for (const level of ['debug', 'info', 'log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(
      (...args) => void logs.push(...(args as unknown[])),
    );
  }
});

const event = (type: string, data: object) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const begin = (response: ServerResponse) => {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  response.write(
    event('message_start', {
      message: {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5-6',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 900, output_tokens: 1 },
      },
    }) +
      event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) +
      event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: '{"mess' } }) +
      event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'age"' } }),
  );
};
const stop =
  (reason: string): Handler =>
  (response) => {
    begin(response);
    response.end(
      event('content_block_stop', { index: 0 }) +
        event('message_delta', {
          delta: { stop_reason: reason, stop_sequence: null },
          usage: { output_tokens: 70 },
        }) +
        event('message_stop', {}),
    );
  };
const status =
  (code: number): Handler =>
  (response) => {
    response.writeHead(code, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({ type: 'error', error: { type: 'some_error', message: `${GOAL} ${KEY}` } }),
    );
  };

const turn: Turn = {
  state: {
    today: '2027-01-10',
    sprint: {
      startsOn: '2027-01-18',
      endsOn: '2027-01-31',
      availableMinutes: 0,
      lifeAdminMinutes: 0,
      limitMinutes: 0,
      goalLimit: 3,
      plannedMinutes: 0,
    },
    questionsLeft: 5,
    saved: { yearGoals: [], outcomes: [], sprintGoals: [] },
    draft: [],
    suggestions: [],
  },
  history: [],
  text: GOAL,
};
const ask = (handler: Handler, timeout?: number, onText = () => undefined as unknown) => {
  respond = handler;
  return askAnthropic({ apiKey: KEY, model: 'claude-sonnet-5-6', baseURL }, timeout)(turn, onText);
};
const USED = { inputTokens: 900, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 70 };
const FREE = { inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0 };

describe('the Anthropic client', () => {
  it('streams the answer and reports what it used', async () => {
    const seen: unknown[] = [];
    const reply = await ask(stop('end_turn'), undefined, ((text: string) =>
      seen.push(text)) as never);
    expect(reply).toEqual({ outcome: 'answered', text: '{"message"', usage: USED });
    expect(seen).toEqual(['{"mess', '{"message"']);
    expect(requests[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(requests[0]?.body).toMatchObject({
      model: 'claude-sonnet-5-6',
      max_tokens: 12000,
      stream: true,
      output_config: { effort: 'medium', format: { type: 'json_schema' } },
    });
    for (const unsupported of ['temperature', 'thinking', 'tools', 'tool_choice', 'metadata']) {
      expect(requests[0]?.body).not.toHaveProperty(unsupported);
    }
  });

  it.each([
    ['refusal', 'refused'],
    ['max_tokens', 'truncated'],
    ['schema_enforcement_failed', 'invalid'],
    ['something_new', 'invalid'],
  ])('reports the stop reason %s as %s, with its cost', async (reason, outcome) => {
    expect(await ask(stop(reason))).toMatchObject({ outcome, usage: USED });
  });

  it.each([
    [400, 'rejected', FREE],
    [401, 'no_access', FREE],
    [402, 'no_access', FREE],
    [403, 'no_access', FREE],
    [404, 'rejected', FREE],
    [429, 'rate_limited', FREE],
    [529, 'overloaded', FREE],
    [500, 'unreachable', null],
    [504, 'unreachable', null],
  ])(
    'reports status %i as %s, asks only once and logs no content',
    async (code, outcome, usage) => {
      vi.stubEnv('ANTHROPIC_LOG', 'debug');
      expect(await ask(status(code))).toEqual({ outcome, text: '', usage });
      vi.unstubAllEnvs();
      expect(requests).toHaveLength(1);
      expect(logs).toHaveLength(1);
      expect(JSON.stringify(logs)).not.toMatch(/canary/);
    },
  );

  it('reports an overload in the middle of an answer, with an unknown cost', async () => {
    const reply = await ask((response) => {
      begin(response);
      response.end(event('error', { error: { type: 'overloaded_error', message: 'Overloaded' } }));
    });
    expect(reply).toEqual({ outcome: 'overloaded', text: '', usage: null });
  });

  it('reports a dropped connection, with an unknown cost', async () => {
    const reply = await ask((response) => {
      begin(response);
      setTimeout(() => response.destroy(), 20);
    });
    expect(reply).toEqual({ outcome: 'unreachable', text: '', usage: null });
  });

  it.each([
    ['before the answer starts', () => undefined],
    ['in the middle of an answer', begin],
  ])('stops waiting %s, with an unknown cost', async (_, handler) => {
    expect(await ask(handler, 150)).toEqual({ outcome: 'timeout', text: '', usage: null });
  });
});
