'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import type { BrainstormEvent } from '@/app/api/brainstorm/route';
import { OUTCOME_MESSAGES } from '@/domain/brainstorm';
import type { PlanPage } from '@/server/views';
import { useChanges } from '../ui/changes';

type Brainstorm = NonNullable<PlanPage['brainstorm']>;
type Session = NonNullable<PlanPage['session']>;
type Result = Extract<BrainstormEvent, { result: unknown }>['result'];

const LOST =
  'The connection dropped. If Claude got your message, the answer will appear here when it is ready.';

async function ask(body: object, on: { started: () => void; text: (soFar: string) => void }) {
  const response = await fetch('/api/brainstorm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const part = await reader?.read();
    if (!part || part.done) throw new Error('The stream ended without a result.');
    const lines = (buffer + part.value).split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const event = JSON.parse(line) as BrainstormEvent;
      if ('started' in event) on.started();
      else if ('text' in event) on.text(event.text);
      else return event.result;
    }
  }
}

const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;

export function Chat({
  brainstorm,
  session,
  onWriteGoal,
}: {
  brainstorm: Brainstorm;
  session: Session;
  onWriteGoal: () => void;
}) {
  const router = useRouter();
  const { online } = useChanges();
  const { messages, setup, spent, caps, answering } = brainstorm;
  const [text, setText] = useState('');
  const [live, setLive] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  // A second try with the same words reuses the key, so a lost reply is never paid for twice.
  const attempt = useRef<{ key: string; text: string | null } | null>(null);
  const end = useRef<HTMLLIElement>(null);

  const waiting = live !== null || answering;
  const unanswered = !waiting && messages.at(-1)?.role === 'owner';
  const length = messages.length;
  useEffect(() => {
    if (length > 0) end.current?.scrollIntoView({ block: 'nearest' });
  }, [length]);
  useEffect(() => {
    if (!answering || live !== null) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [answering, live, router]);

  const finish = (message: string | null) =>
    startTransition(() => {
      router.refresh();
      setLive(null);
      setProblem(message);
    });

  async function send(words: string | null) {
    if (attempt.current?.text !== words) attempt.current = null;
    attempt.current ??= { key: crypto.randomUUID(), text: words };
    setProblem(null);
    setLive('');
    let result: Result;
    try {
      result = await ask(
        {
          key: attempt.current.key,
          sessionId: session.id,
          expectedVersion: session.version,
          text: words,
        },
        {
          started: () => {
            setText('');
            router.refresh();
          },
          text: setLive,
        },
      );
    } catch {
      finish(LOST);
      return;
    }
    attempt.current = null;
    if (!result) finish(null);
    else if (!result.ok) finish(result.error.message);
    else {
      const { outcome } = result.value;
      finish(outcome === 'answered' ? null : OUTCOME_MESSAGES[outcome]);
    }
  }

  return (
    <section aria-label="Brainstorm" className="paper flex flex-col gap-4">
      <h2 className="text-lg font-bold">Brainstorm with Claude</h2>
      {setup.demo && (
        <p className="text-sm">
          This demo gives scripted answers. Nothing you type is sent to Anthropic.
        </p>
      )}
      {messages.length === 0 && setup.state === 'ready' && (
        <p>
          Claude asks a few questions, then suggests outcomes, goals and notes. You accept or reject
          each one in the draft.
        </p>
      )}
      <ol
        className="flex max-h-[60dvh] lg:max-h-[40dvh] flex-col gap-4 overflow-y-auto"
        tabIndex={0}
        aria-label="Messages"
      >
        {messages.map(({ id, role, body }) => (
          <Message key={id} role={role} body={body} />
        ))}
        {live && <Message role="claude" body={live} />}
        <li ref={end} aria-hidden />
      </ol>
      <p role="status">
        {waiting
          ? 'Claude is answering. This can take a minute. You can keep editing the draft.'
          : unanswered
            ? 'Claude has not answered your last message.'
            : ''}
      </p>
      <p role="alert" className="text-alarm">
        {problem}
      </p>
      {setup.state === 'ready' && unanswered && (
        <button className="btn-line" disabled={!online} onClick={() => void send(null)}>
          Ask again
        </button>
      )}

      {setup.state === 'no_key' && (
        <p>
          Claude is off because the server has no Anthropic API key. Everything else on this page
          works without it. The README explains how to add one.
        </p>
      )}
      {setup.state === 'no_price' && (
        <p>
          Claude is off because this planner does not know the price of {setup.model}, so it cannot
          keep to your cost limit. Set ANTHROPIC_MODEL to a model it knows, such as
          claude-sonnet-5-6.
        </p>
      )}
      {setup.state === 'ready' && !brainstorm.hasYearGoal && (
        <>
          <p>Start with your own words: write a goal for the year and why it matters.</p>
          <button className="btn-main" onClick={onWriteGoal}>
            Write your goal
          </button>
        </>
      )}
      {setup.state === 'ready' && brainstorm.hasYearGoal && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void send(text.trim());
          }}
        >
          <label htmlFor="message" className="font-bold">
            Your message
          </label>
          <textarea
            id="message"
            rows={4}
            maxLength={4000}
            required
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <button className="btn-main" disabled={waiting || !online || text.trim() === ''}>
            Send to Claude
          </button>
        </form>
      )}
      {setup.state === 'ready' && (
        <>
          <p className="text-sm text-ink-soft">
            {setup.demo ? 'Pretend cost: ' : 'Cost: '}
            {dollars(spent.session)} of {dollars(caps.session)} for this plan,{' '}
            {dollars(spent.month)} of {dollars(caps.month)} this month.
          </p>
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold underline underline-offset-3">
              What is sent to Anthropic
            </summary>
            <p>
              When you press Send: your messages in this chat, this draft with its dates, hours and
              goal limit, today&rsquo;s date, and your saved year goals, quarterly outcomes and
              planned sprint goals.
            </p>
            <p className="mt-2">
              Never sent: notes on your board or in your backlog, to-dos, parked ideas, history, or
              your GitHub account.
            </p>
          </details>
        </>
      )}
    </section>
  );
}

const Message = ({ role, body }: { role: 'owner' | 'claude'; body: string }) => (
  <li className={role === 'owner' ? 'ml-6 rounded-md bg-tint p-3' : ''}>
    <p className="text-sm font-bold">{role === 'owner' ? 'You' : 'Claude'}</p>
    <p className="break-words whitespace-pre-line">{body}</p>
  </li>
);
