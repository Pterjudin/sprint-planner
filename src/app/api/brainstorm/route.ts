import { randomUUID } from 'node:crypto';
import { after } from 'next/server';
import { db } from '@/db/client';
import { askInput, startTurn, type TurnResult } from '@/server/brainstorm';
import { claudeSetup } from '@/server/claude';
import { describeError, log } from '@/server/log';
import type { MutationResult } from '@/server/mutate';
import { getOwner } from '@/server/owner';
import { authorize, refuse } from '@/server/owner-action';

/** Keep this equal to TURN_SECONDS. Next.js needs a plain number here. */
export const maxDuration = 180;

export type BrainstormEvent =
  | { started: true }
  | { text: string }
  /** A null result means an earlier request with this key is still running. */
  | { result: MutationResult<TurnResult> | null };

const only = (result: MutationResult<TurnResult> | null, status = 200) =>
  new Response(`${JSON.stringify({ result } satisfies BrainstormEvent)}\n`, { status });

/** A route, not a Server Action, so the draft stays editable while Claude answers. */
export async function POST(request: Request): Promise<Response> {
  const requestId = randomUUID();
  const action = 'ask_claude';
  try {
    // `authorize` needs the body. A stranger must not get to send one.
    if (!(await getOwner())) {
      return only(refuse('forbidden', 'Sign in again to continue.'), 403);
    }
    const body: unknown = await request.json().catch(() => null);
    const { key, ...input } = Object(body) as Record<string, unknown>;
    const allowed = await authorize({ action, requestId, key, input }, askInput);
    if (!allowed.ok) return only(allowed, allowed.error.code === 'forbidden' ? 403 : 400);
    const claude = await claudeSetup();
    if (claude.state !== 'ready') {
      return only(refuse('unavailable', 'Claude is not set up, so nothing was sent.'));
    }
    const started = await startTurn(
      db(),
      { key: key as string, actor: allowed.owner.userId, requestId, input: allowed.input },
      claude,
    );
    if (!started.ok) return only(started);
    const turn = started.value;
    if (turn.state === 'replayed') {
      return only(turn.value && { ok: true, value: turn.value, replayed: true });
    }

    let send: (event: BrainstormEvent) => void = () => undefined;
    let close: () => void = () => undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        send = (event) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        close = () => controller.close();
      },
      cancel() {
        // The owner has left. The turn still finishes and is saved for their next visit.
        send = () => undefined;
        close = () => undefined;
      },
    });
    send({ started: true });
    let shown = '';
    const work = turn
      .finish((text) => {
        if (text !== shown) send({ text: (shown = text) });
      })
      .catch((error: unknown) => {
        log('error', 'action_failed', { requestId, action, ...describeError(error) });
        return refuse('unavailable', 'The answer could not be saved. Try again in a moment.');
      })
      .then((result) => {
        send({ result });
        close();
      });
    after(() => work);
    return new Response(stream, {
      headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    log('error', 'action_failed', { requestId, action, ...describeError(error) });
    return only(refuse('unavailable', 'Nothing was sent. Try again in a moment.'), 500);
  }
}
