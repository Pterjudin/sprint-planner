import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import type { TurnOutcome } from '@/domain/brainstorm';
import { buildRequest, type Turn } from './claude-prompt';
import { env } from './env';
import { describeError, log } from './log';

export type Usage = {
  inputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
};
/** `usage` is null when the cost cannot be known, for example after a lost connection. */
export type ClaudeReply = {
  outcome: Exclude<TurnOutcome, 'invalid' | 'plan_closed'> | 'invalid';
  text: string;
  usage: Usage | null;
};
/** The only way the app talks to Claude. It never throws. `onText` gets the reply so far. */
export type AskClaude = (turn: Turn, onText: (soFar: string) => void) => Promise<ClaudeReply>;

export const CALL_TIMEOUT_MS = 120_000;
const NOT_BILLED: Usage = {
  inputTokens: 0,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
  outputTokens: 0,
};

/** Millionths of a dollar per token, from Anthropic's price list on 1 January 2027. */
export type Price = { input: number; output: number; cacheWrite: number; cacheRead: number };
const PRICES = new Map<string, Price>([
  ['claude-sonnet-5-6', { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 }],
  ['claude-opus-5-6', { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 }],
]);
export const priceOf = (model: string) => PRICES.get(model) ?? null;

export const costOf = (usage: Usage, price: Price) =>
  Math.ceil(
    usage.inputTokens * price.input +
      usage.cacheWriteTokens * price.cacheWrite +
      usage.cacheReadTokens * price.cacheRead +
      usage.outputTokens * price.output,
  );

/** What Anthropic adds around a request, such as its structured output instructions. */
const HIDDEN_INPUT_TOKENS = 2_000;
/** A token is at least one byte, so the size in bytes can never be too low. */
export function worstCase(turn: Turn, model: string, price: Price) {
  const request = buildRequest(turn, model);
  const inputTokens = Buffer.byteLength(JSON.stringify(request)) + HIDDEN_INPUT_TOKENS;
  return Math.ceil(
    inputTokens * Math.max(price.input, price.cacheWrite) + request.max_tokens * price.output,
  );
}

const STOPS: Partial<Record<string, ClaudeReply['outcome']>> = {
  end_turn: 'answered',
  refusal: 'refused',
  max_tokens: 'truncated',
  model_context_window_exceeded: 'truncated',
};

/** A status means Anthropic refused the request before running it, except for server errors. */
function failure(error: unknown, timedOut: boolean): ClaudeReply {
  const ended = (outcome: ClaudeReply['outcome'], usage: Usage | null) => ({
    outcome,
    text: '',
    usage,
  });
  if (timedOut) return ended('timeout', null);
  if (!(error instanceof Anthropic.APIError)) return ended('unreachable', null);
  const status: unknown = error.status;
  if (status === 429) return ended('rate_limited', NOT_BILLED);
  if (status === 529) return ended('overloaded', NOT_BILLED);
  if (status === 401 || status === 402 || status === 403) return ended('no_access', NOT_BILLED);
  if (typeof status === 'number' && status < 500) return ended('rejected', NOT_BILLED);
  return ended(error.type === 'overloaded_error' ? 'overloaded' : 'unreachable', null);
}

export function askAnthropic(
  options: { apiKey: string; model: string; baseURL?: string },
  timeoutMs = CALL_TIMEOUT_MS,
): AskClaude {
  const client = new Anthropic({
    apiKey: options.apiKey,
    authToken: null,
    ...(options.baseURL && { baseURL: options.baseURL }),
    // The owner decides whether to pay for another try.
    maxRetries: 0,
    // The library can log whole requests when ANTHROPIC_LOG is set.
    logLevel: 'off',
  });
  return async (turn, onText) => {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const stream = client.messages.stream(buildRequest(turn, options.model), { signal });
      stream.on('text', (_, soFar) => onText(soFar));
      const message = await stream.finalMessage();
      const { usage } = message;
      return {
        outcome: STOPS[message.stop_reason ?? ''] ?? 'invalid',
        text: message.content.findLast((block) => block.type === 'text')?.text ?? '',
        usage: {
          inputTokens: usage.input_tokens,
          cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
          cacheReadTokens: usage.cache_read_input_tokens ?? 0,
          outputTokens: usage.output_tokens,
        },
      };
    } catch (error) {
      const reply = failure(error, signal.aborted);
      log('warn', 'claude_call_failed', { outcome: reply.outcome, ...describeError(error) });
      return reply;
    }
  };
}

export type ClaudeSetup =
  | { state: 'ready'; demo: boolean; model: string; price: Price; ask: AskClaude }
  | { state: 'no_key' | 'no_price'; model: string };

export async function claudeSetup(): Promise<ClaudeSetup> {
  const { ANTHROPIC_API_KEY: apiKey, ANTHROPIC_MODEL: model } = env();
  const price = priceOf(model);
  if (process.env.APP_BUILD === 'demo') {
    const { askDemo } = await import('@/demo/claude');
    return price
      ? { state: 'ready', demo: true, model, price, ask: askDemo }
      : { state: 'no_price', model };
  }
  if (!apiKey) return { state: 'no_key', model };
  if (!price) return { state: 'no_price', model };
  return { state: 'ready', demo: false, model, price, ask: askAnthropic({ apiKey, model }) };
}
