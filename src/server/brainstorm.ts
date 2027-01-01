import 'server-only';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '@/db/client';
import {
  aiCalls,
  chatMessages,
  idempotencyKeys,
  planningSessions,
  proposals,
  quarterlyOutcomes,
  sprintGoals,
  sprints,
  yearGoals,
} from '@/db/schema';
import { MAX_QUESTIONS, type TurnOutcome } from '@/domain/brainstorm';
import { capacityLimit } from '@/domain/capacity';
import { sprintEnd } from '@/domain/dates';
import { draftMinutes, type Draft, type DraftContext } from '@/domain/draft';
import { applyProposal } from '@/domain/proposal';
import { costOf, worstCase, type AskClaude, type ClaudeReply, type Price } from './claude';
import { claudeAnswer, messageSoFar, withQuestions, type Turn } from './claude-prompt';
import { log } from './log';
import { mutate, present, reject, type MutationContext, type MutationResult } from './mutate';
import {
  draftContent,
  findOpen,
  loadDraft,
  loadDraftContext,
  saveDraft,
  sessionInput,
} from './planning';

/** Longer than the route may run, so an older reservation belongs to a call that died. */
export const TURN_SECONDS = 180;

export const askInput = sessionInput.extend({
  /** Null asks again about the last message, which Claude did not answer. */
  text: z.string().trim().min(1).max(4000).nullable(),
});
export type TurnResult = { outcome: TurnOutcome };
type Model = { model: string; price: Price };

/** An unsettled or unknown cost counts in full. */
const charged = sql<number>`coalesce(sum(coalesce(${aiCalls.actualMicros}, ${aiCalls.reservedMicros})), 0)`;

export async function loadSpending(tx: Transaction, sessionId: string, timezone: string) {
  const month = sql`date_trunc('month', now() at time zone ${timezone}) at time zone ${timezone}`;
  const [session] = await tx
    .select({ micros: charged.mapWith(Number) })
    .from(aiCalls)
    .where(eq(aiCalls.sessionId, sessionId));
  const [thisMonth] = await tx
    .select({ micros: charged.mapWith(Number) })
    .from(aiCalls)
    .where(sql`${aiCalls.createdAt} >= ${month}`);
  return { session: present(session).micros, month: present(thisMonth).micros };
}

export const isAnswering = async (tx: Transaction, sessionId: string) =>
  (await tx.$count(
    aiCalls,
    and(
      eq(aiCalls.sessionId, sessionId),
      eq(aiCalls.status, 'reserved'),
      gt(aiCalls.createdAt, sql`now() - make_interval(secs => ${TURN_SECONDS})`),
    ),
  )) > 0;

export const loadChat = (tx: Transaction, sessionId: string) =>
  tx
    .select({ id: chatMessages.id, role: chatMessages.role, body: chatMessages.body })
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, sessionId))
    .orderBy(asc(chatMessages.createdAt));

export const hasYearGoal = (draft: Draft, context: DraftContext) =>
  context.yearGoalIds.length > 0 ||
  draft.items.some((item) => item.kind === 'year_goal' && item.status === 'accepted');

async function questionsLeft(tx: Transaction, sessionId: string) {
  const [asked] = await tx
    .select({
      count: sql`coalesce(sum(jsonb_array_length(${proposals.content} -> 'questions')), 0)`.mapWith(
        Number,
      ),
    })
    .from(proposals)
    .where(eq(proposals.sessionId, sessionId));
  return Math.max(0, MAX_QUESTIONS - present(asked).count);
}

async function plannerState(
  tx: Transaction,
  sessionId: string,
  draft: Draft,
  context: DraftContext,
): Promise<Turn['state']> {
  return {
    today: context.today,
    sprint: {
      startsOn: draft.startsOn,
      endsOn: sprintEnd(draft),
      availableMinutes: draft.availableMinutes,
      lifeAdminMinutes: draft.lifeAdminMinutes,
      limitMinutes: capacityLimit(draft),
      goalLimit: draft.goalLimit,
      plannedMinutes: draftMinutes(draft) + (context.planned?.plannedMinutes ?? 0),
    },
    questionsLeft: await questionsLeft(tx, sessionId),
    saved: {
      yearGoals: await tx
        .select({
          id: yearGoals.id,
          title: yearGoals.title,
          why: yearGoals.why,
          year: yearGoals.year,
        })
        .from(yearGoals)
        .where(isNull(yearGoals.archivedAt)),
      outcomes: await tx
        .select({
          id: quarterlyOutcomes.id,
          yearGoalId: quarterlyOutcomes.yearGoalId,
          title: quarterlyOutcomes.title,
          year: quarterlyOutcomes.year,
          quarter: quarterlyOutcomes.quarter,
        })
        .from(quarterlyOutcomes)
        .where(isNull(quarterlyOutcomes.archivedAt)),
      sprintGoals: await tx
        .select({
          id: sprintGoals.id,
          title: sprintGoals.title,
          doneStatement: sprintGoals.doneStatement,
        })
        .from(sprintGoals)
        .innerJoin(sprints, eq(sprints.id, sprintGoals.sprintId))
        .where(eq(sprints.status, 'planned')),
    },
    draft: draft.items,
    suggestions: draft.suggestions.map(({ item }) => item),
  };
}

/** Saves the message and reserves the most this turn could cost, before anything is sent. */
async function reserveTurn(
  input: z.output<typeof askInput>,
  { model, price }: Model,
  { tx, planner, audit }: MutationContext,
) {
  const { session, head } = await findOpen(tx, input);
  const context = await loadDraftContext(tx, planner.timezone, new Date());
  if (!hasYearGoal(head.draft, context)) {
    reject({ code: 'invalid_input', message: 'Write a year goal and why it matters first.' });
  }
  if (await isAnswering(tx, session.id)) {
    reject({ code: 'limit_reached', message: 'Claude is still answering your last message.' });
  }
  const history = (await loadChat(tx, session.id)).map(({ role, body }) => ({ role, body }));
  const unanswered = input.text === null ? history.pop() : undefined;
  const text = input.text ?? (unanswered?.role === 'owner' ? unanswered.body : null);
  if (text === null) {
    return reject({ code: 'conflict', message: 'Claude has already answered.', latest: null });
  }
  const turn: Turn = {
    state: await plannerState(tx, session.id, head.draft, context),
    history,
    text,
  };

  const reservedMicros = worstCase(turn, model, price);
  const spent = await loadSpending(tx, session.id, planner.timezone);
  const next = 'Nothing was sent. Carry on by hand';
  if (spent.session + reservedMicros > planner.sessionCapMicros) {
    reject({
      code: 'limit_reached',
      message: `One more answer could pass the cost limit for this plan. ${next}.`,
    });
  }
  if (spent.month + reservedMicros > planner.monthCapMicros) {
    reject({
      code: 'limit_reached',
      message: `One more answer could pass the cost limit for this month. ${next}, or wait until next month.`,
    });
  }

  if (input.text !== null) {
    await tx.insert(chatMessages).values({ sessionId: session.id, role: 'owner', body: text });
  }
  const [call] = await tx
    .insert(aiCalls)
    .values({ sessionId: session.id, model, reservedMicros, price })
    .returning();
  const callId = present(call).id;
  await audit({
    action: 'claude_asked',
    entity: 'plan',
    entityId: session.id,
    before: null,
    after: { callId, model, reservedMicros, version: session.headVersion },
  });
  return { callId, baseVersion: session.headVersion, turn };
}
type Reserved = Awaited<ReturnType<typeof reserveTurn>>;

function readAnswer(reply: ClaudeReply) {
  if (reply.outcome !== 'answered') return null;
  try {
    return claudeAnswer.safeParse(JSON.parse(reply.text)).data ?? null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/** Records the cost and the whole answer, or the cost alone when the answer cannot be used. */
async function settleTurn(
  { key, callId, baseVersion, reply }: Reserved & { key: string; reply: ClaudeReply },
  { tx, planner, audit }: MutationContext,
): Promise<TurnResult> {
  const [call] = await tx.select().from(aiCalls).where(eq(aiCalls.id, callId));
  const { sessionId, price, status } = present(call);
  if (status !== 'reserved') throw new Error('This call is already settled.');
  const { usage } = reply;
  await tx
    .update(aiCalls)
    .set(
      usage
        ? {
            status: 'settled',
            actualMicros: costOf(usage, price as Price),
            inputTokens: usage.inputTokens + usage.cacheWriteTokens + usage.cacheReadTokens,
            outputTokens: usage.outputTokens,
          }
        : { status: 'unknown' },
    )
    .where(eq(aiCalls.id, callId));

  const [session] = await tx
    .select()
    .from(planningSessions)
    .where(eq(planningSessions.id, sessionId));
  const { headVersion } = present(session);
  const answer = readAnswer(reply);
  let version = headVersion;

  const applyAnswer = async (): Promise<TurnOutcome> => {
    if (reply.outcome !== 'answered') return reply.outcome;
    if (!answer) return 'invalid';
    if (present(session).status !== 'open') return 'plan_closed';
    const base = await loadDraft(tx, sessionId, baseVersion);
    const head = await loadDraft(tx, sessionId, headVersion);
    const applied = applyProposal(
      answer.changes,
      base.draft,
      head.draft,
      await loadDraftContext(tx, planner.timezone, new Date()),
      randomUUID,
    );
    if (!applied.ok || !draftContent.safeParse(applied.value).success) return 'invalid';
    const body = withQuestions(
      answer.message,
      answer.questions,
      await questionsLeft(tx, sessionId),
    );
    await tx.insert(chatMessages).values({ sessionId, role: 'claude', body });
    await tx
      .insert(proposals)
      .values({ sessionId, aiCallId: callId, baseVersion, content: answer });
    if (JSON.stringify(applied.value) !== JSON.stringify(head.draft)) {
      version = await saveDraft(tx, present(session), 'claude', applied.value);
    }
    return 'answered';
  };
  const result = { outcome: await applyAnswer() };

  await tx
    .update(idempotencyKeys)
    .set({ status: 'complete', result })
    .where(eq(idempotencyKeys.key, key));
  await audit({
    action: 'claude_answered',
    entity: 'plan',
    entityId: sessionId,
    before: { callId, version: headVersion },
    after: { callId, ...result, version, costKnown: usage !== null },
  });
  return result;
}

export type StartedTurn =
  /** The key was used before. The value is null while the first call is still running. */
  | { state: 'replayed'; value: TurnResult | null }
  | {
      state: 'started';
      finish: (onText: (message: string) => void) => Promise<MutationResult<TurnResult>>;
    };

/**
 * One turn is two transactions with the call to Claude between them, so the lock is never held
 * while waiting. If the process dies in between, the reservation stays and nothing is applied.
 */
export async function startTurn(
  database: Database,
  request: { key: string; actor: string; requestId: string; input: z.output<typeof askInput> },
  claude: Model & { ask: AskClaude },
): Promise<{ ok: true; value: StartedTurn } | Extract<MutationResult<never>, { ok: false }>> {
  const reserved = await mutate(
    database,
    { ...request, action: 'ask_claude', pending: true },
    (context) => reserveTurn(request.input, claude, context),
  );
  if (!reserved.ok) return reserved;
  if (reserved.replayed) {
    const value = reserved.value as unknown as TurnResult | null;
    return { ok: true, value: { state: 'replayed', value } };
  }
  const turn = reserved.value;

  const finish = async (onText: (message: string) => void) => {
    const startedAt = performance.now();
    const reply = await claude.ask(turn.turn, (json) => onText(messageSoFar(json)));
    log('info', 'claude_call', {
      requestId: request.requestId,
      outcome: reply.outcome,
      durationMs: Math.round(performance.now() - startedAt),
    });
    const settle = () =>
      mutate(
        database,
        {
          action: 'settle_claude',
          key: turn.callId,
          actor: 'claude',
          requestId: request.requestId,
          input: { key: request.key, reply },
        },
        (context) => settleTurn({ ...turn, key: request.key, reply }, context),
      );
    // The answer is already paid for, so a short database failure should not lose it.
    let settled = await settle();
    for (let wait = 1000; !settled.ok && wait <= 4000; wait *= 2) {
      await sleep(wait);
      settled = await settle();
    }
    return settled;
  };
  return { ok: true, value: { state: 'started', finish } };
}
