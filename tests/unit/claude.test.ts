import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { maxDuration } from '@/app/api/brainstorm/route';
import { TURN_SECONDS } from '@/server/brainstorm';
import { CALL_TIMEOUT_MS, costOf, priceOf, worstCase, type Price } from '@/server/claude';
import { buildRequest, messageSoFar, withQuestions, type Turn } from '@/server/claude-prompt';

const turn = (text: string): Turn => ({
  state: {
    today: '2027-01-10',
    sprint: {
      startsOn: '2027-01-18',
      endsOn: '2027-01-31',
      availableMinutes: 600,
      lifeAdminMinutes: 0,
      limitMinutes: 480,
      goalLimit: 3,
      plannedMinutes: 0,
    },
    questionsLeft: 5,
    saved: { yearGoals: [], outcomes: [], sprintGoals: [] },
    draft: [],
    suggestions: [],
  },
  history: [
    { role: 'owner', body: 'Hello' },
    { role: 'claude', body: 'Hi' },
  ],
  text,
});
const model = 'claude-sonnet-5-6';
const price = priceOf(model) as Price;

describe('the cost of a turn', () => {
  it('has no price for a model it does not know', () => {
    expect(priceOf('claude-unknown-9')).toBeNull();
  });

  it('charges each kind of token at its own price and rounds up', () => {
    const usage = {
      inputTokens: 1000,
      cacheWriteTokens: 100,
      cacheReadTokens: 11,
      outputTokens: 500,
    };
    expect(costOf(usage, price)).toBe(2000 + 250 + 2 + 5000);
  });

  it('reserves at least one token for every byte sent, plus the whole output limit', async () => {
    await fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 200 }), (text) => {
        const request = buildRequest(turn(text), model);
        const actual = costOf(
          {
            inputTokens: Buffer.byteLength(request.system + JSON.stringify(request.messages)),
            cacheWriteTokens: 0,
            cacheReadTokens: 0,
            outputTokens: request.max_tokens,
          },
          price,
        );
        expect(worstCase(turn(text), model, price)).toBeGreaterThanOrEqual(actual);
      }),
    );
  });

  it('gives the route time to save after the call has timed out', () => {
    expect(maxDuration).toBe(TURN_SECONDS);
    expect(CALL_TIMEOUT_MS / 1000).toBeLessThanOrEqual(maxDuration - 30);
  });
});

describe('the request', () => {
  it('sends history as text and the planner state once', () => {
    const { messages } = buildRequest(turn('Next'), model);
    expect(messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'user']);
    expect(JSON.stringify(messages).match(/<planner_state>/g)).toHaveLength(1);
  });

  it('allows no status field, so an answer cannot claim to be accepted', () => {
    expect(JSON.stringify(buildRequest(turn('x'), model).output_config)).not.toContain('accepted');
  });
});

describe('showing an answer as it arrives', () => {
  it('is always the start of the message, wherever the text is cut', async () => {
    await fc.assert(
      fc.property(fc.string({ unit: 'binary' }), fc.nat(), (message, cut) => {
        const json = JSON.stringify({ message, questions: [], changes: [] });
        expect(message.startsWith(messageSoFar(json.slice(0, cut % json.length)))).toBe(true);
        expect(messageSoFar(json)).toBe(message);
      }),
    );
  });

  it('numbers only the questions that are left', () => {
    expect(withQuestions('Hi.', ['A?', 'B?', 'C?'], 2)).toBe('Hi.\n\n1. A?\n\n2. B?');
  });
});
