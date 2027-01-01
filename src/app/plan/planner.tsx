'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { NUDGE_AFTER_MS } from '@/domain/brainstorm';
import { capacityLimit } from '@/domain/capacity';
import {
  describeDifference,
  draftMinutes,
  draftProblems,
  KIND_NAMES,
  parentOf,
  type Draft,
  type DraftChange,
  type DraftItem,
  type Suggestion,
} from '@/domain/draft';
import { formatMinutes, formatSprint, formatWeeks } from '@/domain/format';
import type { SprintSettings } from '@/domain/sprint';
import type { PlanPage } from '@/server/views';
import {
  abandonPlan,
  archiveNote,
  commitPlan,
  editPlan,
  openPlan,
  returnNote,
  settleIdea,
} from '../actions';
import { useChanges } from '../ui/changes';
import { Dialog } from '../ui/dialog';
import { fromTyped, SprintFields, toTyped } from '../ui/sprint-fields';
import { Chat } from './chat';
import { FirstSprint } from './first-sprint';
import { GoalList } from './goal-list';
import { ItemDialog, type Choice, type Seed } from './item-dialog';

type Session = NonNullable<PlanPage['session']>;

export function Planner({ plan }: { plan: PlanPage }) {
  const { run, busy } = useChanges();
  if (plan.session) return <OpenPlan plan={plan} session={plan.session} />;
  if (plan.first) {
    return (
      <main className="flex flex-col gap-6">
        <FirstSprint today={plan.today} />
        <GoalList plan={plan} />
      </main>
    );
  }
  return (
    <main className="flex flex-col gap-6">
      <div className="flex max-w-2xl flex-col items-start gap-4">
        <h1 className="text-3xl font-extrabold">
          {plan.planned ? 'Your next sprint is planned' : 'Plan a sprint'}
        </h1>
        <p>
          {plan.planned
            ? `It runs ${formatSprint(plan.planned)}. You can still add goals and notes to it.`
            : 'Work in a draft first. Nothing reaches the board until you commit it.'}
        </p>
        <button
          className="btn bg-note-yellow text-sticky"
          disabled={busy}
          onClick={() => void run(openPlan, {})}
        >
          {plan.planned ? 'Add to this sprint' : 'Start planning'}
        </button>
      </div>
      <LastChange text={plan.lastChange} />
      <CarryList notes={plan.backlog.filter(({ toCarry }) => toCarry)} />
      <GoalList plan={plan} />
      {plan.ideas.length > 0 && (
        <p>
          {plan.ideas.length} parked {plan.ideas.length === 1 ? 'idea' : 'ideas'} to decide on when
          you start planning.
        </p>
      )}
      {plan.lastChange && (
        <Link className="self-start underline underline-offset-4" href="/sprints">
          See past sprints
        </Link>
      )}
    </main>
  );
}

function OpenPlan({ plan, session }: { plan: PlanPage; session: Session }) {
  const { run, busy } = useChanges();
  const { draft, version } = session;
  const target = { sessionId: session.id, expectedVersion: version };
  const [seed, setSeed] = useState<Seed | null>(null);
  const [committing, setCommitting] = useState<Session | null>(null);
  const [abandoning, setAbandoning] = useState(false);
  const [tab, setTab] = useState<'chat' | 'draft'>('draft');
  const change = (next: DraftChange, done?: () => void) =>
    void run(editPlan, { ...target, change: next }, done ? { done } : undefined);

  const problems = draftProblems(draft, plan.context);
  const planned = draftMinutes(draft) + (plan.context.planned?.plannedMinutes ?? 0);
  const free = capacityLimit(draft) - planned;
  const waitingMinutes = draft.items.reduce(
    (sum, item) =>
      item.kind === 'note' && item.status === 'undecided' ? sum + item.estimateMinutes : sum,
    0,
  );
  const undecided =
    draft.items.filter(({ status }) => status === 'undecided').length + draft.suggestions.length;
  const quarter = Math.ceil(Number(draft.startsOn.slice(5, 7)) / 3);
  const year = Number(draft.startsOn.slice(0, 4));
  const inDraft = (kind: DraftItem['kind']): Choice[] =>
    draft.items
      .filter((item) => item.kind === kind && item.status !== 'rejected')
      .map(({ id, title }) => ({ id, name: title }));
  const saved = (rows: { id: string; title: string }[]): Choice[] =>
    rows.map(({ id, title }) => ({ id, name: title }));
  const choices = {
    year_goal: [],
    outcome: [...saved(plan.yearGoals), ...inDraft('year_goal')],
    goal: [...saved(plan.outcomes), ...inDraft('outcome')],
    note: [...saved(plan.planned?.goals ?? []), ...inDraft('goal')],
  };
  const placedNotes = draft.items.map((item) => (item.kind === 'note' ? item.noteId : null));
  const unplaced = plan.backlog.filter(({ id }) => !placedNotes.includes(id));
  const backlog = unplaced.filter(({ toCarry }) => !toCarry);

  const start = (kind: DraftItem['kind'], from?: PlanPage['backlog'][number]) => {
    const id = crypto.randomUUID();
    const only = choices[kind].length === 1 ? (choices[kind][0]?.id ?? '') : '';
    if (kind === 'year_goal') setSeed({ kind, id, title: '', why: '', year });
    else if (kind === 'outcome') {
      setSeed({ kind, id, title: '', yearGoalId: only, year, quarter });
    } else if (kind === 'goal') {
      setSeed({ kind, id, title: '', outcomeId: only, doneStatement: '' });
    } else {
      setSeed({
        kind,
        id,
        title: from?.title ?? '',
        goalId: only,
        estimateMinutes: from?.estimateMinutes ?? 0,
        doneTest: from?.doneTest ?? '',
        noteId: from?.id ?? null,
      });
    }
  };

  const section = (kind: DraftItem['kind'], name: string, existing: Choice[], hint: string) => {
    const items = draft.items.filter((item) => item.kind === kind);
    const ready = kind === 'year_goal' || choices[kind].length > 0;
    return (
      <section aria-label={name} className="paper flex flex-col gap-3">
        <h2 className="text-lg font-bold">{name}</h2>
        {existing.length + items.length === 0 && <p>{hint}</p>}
        <ul className="flex flex-col divide-y divide-ink/15">
          {existing.map(({ id, name: title }) => (
            <li key={id} className="py-2.5">
              {title} <span className="text-sm text-ink-soft">already saved</span>
            </li>
          ))}
          {items.map((item) => (
            <DraftRow
              key={item.id}
              item={item}
              suggestion={draft.suggestions.find((other) => other.item.id === item.id)}
              parent={choices[kind].find(({ id }) => id === parentOf(item))?.name}
              problem={problems.find(({ itemId }) => itemId === item.id)?.message}
              busy={busy}
              onEdit={() => setSeed(item)}
              onDecide={(status) => change({ type: 'decide', itemId: item.id, status })}
              onRevise={(accept) => change({ type: 'revise', itemId: item.id, accept })}
              onRemove={() => change({ type: 'remove', itemId: item.id })}
            />
          ))}
        </ul>
        <button className="btn-line" disabled={!ready} onClick={() => start(kind)}>
          Add a {KIND_NAMES[kind].toLowerCase()}
        </button>
      </section>
    );
  };

  return (
    <main className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold">Draft plan</h1>
          <p>Nothing here reaches the board until you commit it.</p>
        </div>
        <button className="btn-quiet" onClick={() => setAbandoning(true)}>
          Abandon this draft
        </button>
      </div>
      <Nudge />
      <LastChange text={plan.lastChange} />
      <div
        role="tablist"
        aria-label="Plan"
        className="flex gap-1 rounded-lg bg-mat-deep p-1 lg:hidden"
      >
        {(['draft', 'chat'] as const).map((name) => (
          <button
            key={name}
            role="tab"
            id={`tab-${name}`}
            aria-selected={tab === name}
            aria-controls={`panel-${name}`}
            onClick={() => setTab(name)}
            className={`min-h-11 grow rounded-md px-3 font-bold ${tab === name ? 'bg-paper text-ink' : ''}`}
          >
            {name === 'chat' ? 'Chat' : `Draft${undecided > 0 ? `, ${undecided} to decide` : ''}`}
          </button>
        ))}
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(320px,2fr)_minmax(0,3fr)]">
        <div
          id="panel-chat"
          className={`min-w-0 lg:sticky lg:top-4 lg:block ${tab === 'chat' ? '' : 'hidden'}`}
        >
          {plan.brainstorm && (
            <Chat
              brainstorm={plan.brainstorm}
              session={session}
              onWriteGoal={() => start('year_goal')}
            />
          )}
        </div>
        <div
          id="panel-draft"
          className={`min-w-0 flex-col gap-5 lg:flex ${tab === 'draft' ? 'flex' : 'hidden'}`}
        >
          <CarryList
            notes={unplaced.filter(({ toCarry }) => toCarry)}
            add={{ ready: choices.note.length > 0, start: (note) => start('note', note) }}
          />
          {section(
            'year_goal',
            'Year goals',
            saved(plan.yearGoals),
            'What do you want from this year, and why?',
          )}
          {section(
            'outcome',
            'Quarterly outcomes',
            saved(plan.outcomes),
            'What would prove progress by the end of the quarter?',
          )}
          {section(
            'goal',
            `Sprint goals, ${draft.goalLimit} at most`,
            saved(plan.planned?.goals ?? []),
            `What can you finish in ${formatWeeks(draft.weeks)}?`,
          )}
          {section('note', 'Notes', [], 'What are the steps, each 15 minutes to 4 hours?')}
          <SprintForm
            key={Object.values(toTyped(draft)).join()}
            draft={draft}
            onSave={(settings) => change({ type: 'sprint', settings })}
          />
          <section aria-label="Before you commit" className="paper flex flex-col gap-3">
            <h2 className="text-lg font-bold">Before you commit</h2>
            <p>
              {formatMinutes(planned)} planned,{' '}
              {free < 0 ? `${formatMinutes(-free)} over` : `${formatMinutes(free)} free`}
              {waitingMinutes > 0 && `, ${formatMinutes(waitingMinutes)} waiting for you`}
            </p>
            <div role="status">
              {problems.length > 0 && (
                <ul className="flex list-disc flex-col gap-1 pl-5 text-alarm">
                  {problems.map(({ message }) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              )}
            </div>
            <button
              className="btn-main"
              disabled={busy || problems.length > 0}
              onClick={() => setCommitting(session)}
            >
              Review and commit
            </button>
          </section>
          {backlog.length > 0 && (
            <section aria-label="Backlog" className="paper flex flex-col gap-2">
              <h2 className="text-lg font-bold">Backlog</h2>
              <ul className="flex flex-col divide-y divide-ink/15">
                {backlog.map((note) => (
                  <li key={note.id} className="flex items-center justify-between gap-3">
                    <span className="min-w-0 break-words">{note.title}</span>
                    <button
                      className="btn-quiet"
                      disabled={choices.note.length === 0}
                      aria-label={`Add ${note.title} to the draft`}
                      onClick={() => start('note', note)}
                    >
                      Add
                    </button>
                  </li>
                ))}
              </ul>
              {choices.note.length === 0 && <p className="text-sm">Add a sprint goal first.</p>}
            </section>
          )}
          {plan.ideas.length > 0 && (
            <section aria-label="Parking lot" className="paper flex flex-col gap-2">
              <h2 className="text-lg font-bold">Parking lot</h2>
              <ul className="flex flex-col divide-y divide-ink/15">
                {plan.ideas.map((idea) => (
                  <li key={idea.id} className="flex flex-wrap items-center gap-x-3">
                    <span className="min-w-0 flex-[1_1_160px] py-2 break-words">{idea.body}</span>
                    {(['promoted', 'discarded'] as const).map((decision) => (
                      <button
                        key={decision}
                        className="btn-quiet"
                        disabled={busy}
                        aria-label={`${decision === 'promoted' ? 'To backlog' : 'Discard'}: ${idea.body}`}
                        onClick={() =>
                          void run(settleIdea, {
                            id: idea.id,
                            expectedVersion: idea.version,
                            decision,
                          })
                        }
                      >
                        {decision === 'promoted' ? 'To backlog' : 'Discard'}
                      </button>
                    ))}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>

      {seed && (
        <ItemDialog
          seed={seed}
          parents={choices[seed.kind]}
          onClose={() => setSeed(null)}
          onSave={(item) => change({ type: 'put', item }, () => setSeed(null))}
        />
      )}
      {committing && (
        <CommitDialog
          session={committing}
          adding={plan.planned !== null}
          onReview={setCommitting}
          onClose={() => setCommitting(null)}
        />
      )}
      {abandoning && (
        <Dialog title="Abandon this draft?" onClose={() => setAbandoning(false)}>
          <p>Your board, backlog and saved goals stay as they are.</p>
          <button
            className="btn-main"
            disabled={busy}
            onClick={() => void run(abandonPlan, target, { done: () => setAbandoning(false) })}
          >
            Abandon draft
          </button>
        </Dialog>
      )}
    </main>
  );
}

function LastChange({ text }: { text: string | undefined }) {
  if (!text) return null;
  return (
    <section aria-label="From your last sprint" className="paper max-w-3xl">
      <h2 className="font-bold">You wanted to change one thing</h2>
      <p className="break-words whitespace-pre-wrap">{text}</p>
    </section>
  );
}

function CarryList({
  notes,
  add,
}: {
  notes: PlanPage['backlog'];
  add?: { ready: boolean; start: (note: PlanPage['backlog'][number]) => void };
}) {
  const { run, busy } = useChanges();
  if (notes.length === 0) return null;
  const action = (name: string, title: string, onClick: () => void, disabled = busy) => (
    <button
      className="btn-quiet"
      disabled={disabled}
      aria-label={`${name}: ${title}`}
      onClick={onClick}
    >
      {name}
    </button>
  );
  return (
    <section aria-label="To carry" className="paper flex max-w-3xl flex-col gap-2">
      <h2 className="text-lg font-bold">To carry</h2>
      <p>
        {add
          ? 'Add each note to this draft, or let it go. The next sprint starts once this list is empty.'
          : 'These notes wait for the next sprint. It starts once this list is empty.'}
      </p>
      <ul className="flex flex-col divide-y divide-ink/15">
        {notes.map((note) => {
          const target = { noteId: note.id, expectedVersion: note.version };
          return (
            <li key={note.id} className="flex flex-wrap items-center gap-x-4">
              <span className="min-w-0 flex-[1_1_160px] py-2 break-words">{note.title}</span>
              {add && action('Add', note.title, () => add.start(note), !add.ready)}
              {action('To backlog', note.title, () => void run(returnNote, target))}
              {action('Archive', note.title, () => void run(archiveNote, target))}
            </li>
          );
        })}
      </ul>
      {add && !add.ready && <p className="text-sm">Add a sprint goal first.</p>}
    </section>
  );
}

function Nudge() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), NUDGE_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status">
      {shown && (
        <div className="paper flex flex-wrap items-center gap-x-4">
          <p className="flex-[1_1_240px]">
            You have been planning for 15 minutes. A plan that is good enough to start is enough.
            Could you commit what you have?
          </p>
          <button className="btn-quiet" onClick={() => setShown(false)}>
            Keep planning
          </button>
        </div>
      )}
    </div>
  );
}

function detailOf(item: DraftItem) {
  if (item.kind === 'year_goal') return item.why;
  if (item.kind === 'outcome') return `Q${item.quarter} ${item.year}`;
  if (item.kind === 'goal') return item.doneStatement;
  return `${formatMinutes(item.estimateMinutes)}. ${item.doneTest}`;
}

function DraftRow({
  item,
  suggestion,
  parent,
  problem,
  busy,
  onEdit,
  onDecide,
  onRevise,
  onRemove,
}: {
  item: DraftItem;
  suggestion: Suggestion | undefined;
  parent: string | undefined;
  problem: string | undefined;
  busy: boolean;
  onEdit: () => void;
  onDecide: (status: 'accepted' | 'rejected') => void;
  onRevise: (accept: boolean) => void;
  onRemove: () => void;
}) {
  const action = (name: string, onClick: () => void, label = name) => (
    <button
      className="btn-quiet"
      disabled={busy}
      aria-label={`${label} ${item.title}`}
      onClick={onClick}
    >
      {name}
    </button>
  );
  return (
    <li className="flex flex-wrap items-center gap-x-3 py-1.5">
      <div className="min-w-0 flex-[1_1_220px] break-words">
        <p className={item.status === 'rejected' ? 'line-through' : 'font-semibold'}>
          {item.title}
        </p>
        <p className="text-sm text-ink-soft">
          {parent && `${parent} · `}
          {detailOf(item)}
        </p>
        {item.status === 'undecided' && <p className="text-sm font-bold">Waiting for you</p>}
        {problem && <p className="text-sm text-alarm">{problem}</p>}
      </div>
      <div className="flex flex-wrap gap-x-3">
        {item.status !== 'accepted' && action('Accept', () => onDecide('accepted'))}
        {item.status === 'undecided' && action('Reject', () => onDecide('rejected'))}
        {action('Edit', onEdit)}
        {action('Remove', onRemove)}
      </div>
      {suggestion && (
        <div className="mb-2 flex basis-full flex-wrap items-center gap-x-3 rounded-md bg-tint px-3 py-2">
          <div className="min-w-0 flex-[1_1_220px] break-words">
            <p className="text-sm font-bold">Claude suggests a change</p>
            <p className="font-semibold">{suggestion.item.title}</p>
            <p className="text-sm text-ink-soft">{detailOf(suggestion.item)}</p>
            {suggestion.clash && (
              <p className="text-sm text-alarm">
                You changed this item after Claude read it. Your version stays unless you replace
                it.
              </p>
            )}
          </div>
          {action('Use this', () => onRevise(true), 'Use this suggestion for')}
          {action('Keep mine', () => onRevise(false), 'Keep mine for')}
        </div>
      )}
    </li>
  );
}

function SprintForm({
  draft,
  onSave,
}: {
  draft: Draft;
  onSave: (settings: SprintSettings) => void;
}) {
  const { busy } = useChanges();
  const [typed, setTyped] = useState(() => toTyped(draft));
  return (
    <section aria-label="Your sprint" className="paper">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(fromTyped(typed));
        }}
      >
        <h2 className="text-lg font-bold">Your sprint, {formatSprint(draft)}</h2>
        <SprintFields typed={typed} onChange={setTyped} />
        <button className="btn-line" disabled={busy}>
          Save sprint
        </button>
      </form>
    </section>
  );
}

/** Commits the version that was on screen when it opened, never a later one. */
function CommitDialog({
  session,
  adding,
  onReview,
  onClose,
}: {
  session: Session;
  adding: boolean;
  onReview: (latest: Session) => void;
  onClose: () => void;
}) {
  const { run, busy } = useChanges();
  const router = useRouter();
  const [latest, setLatest] = useState<Session | null>(null);
  const { draft } = session;
  const accepted = draft.items.filter(({ status }) => status === 'accepted');
  if (latest) {
    return (
      <Dialog title="The draft changed" onClose={onClose}>
        <p>Nothing was committed. Since you opened this summary:</p>
        <ul className="list-disc pl-5">
          {describeDifference(draft, latest.draft).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <button
          className="btn-main"
          onClick={() => {
            setLatest(null);
            onReview(latest);
          }}
        >
          Review the latest draft
        </button>
      </Dialog>
    );
  }
  return (
    <Dialog title={adding ? 'Add to the planned sprint?' : 'Commit this sprint?'} onClose={onClose}>
      <p>
        {draft.name && `${draft.name}, `}
        {formatSprint(draft)}, {formatMinutes(draftMinutes(draft))} of new work.
      </p>
      {(['year_goal', 'outcome', 'goal', 'note'] as const).map((kind) => {
        const items = accepted.filter((item) => item.kind === kind);
        return (
          items.length > 0 && (
            <div key={kind}>
              <h3 className="font-bold">
                {KIND_NAMES[kind]}
                {items.length > 1 && 's'}
              </h3>
              <ul className="list-disc pl-5">
                {items.map(({ id, title }) => (
                  <li key={id}>{title}</li>
                ))}
              </ul>
            </div>
          )
        );
      })}
      <button
        className="btn-main"
        disabled={busy}
        onClick={() =>
          void run(
            commitPlan,
            { sessionId: session.id, expectedVersion: session.version },
            {
              done: () => router.push('/?sprint=next&landed'),
              failed: (error) => {
                if (error.code !== 'conflict' || !('latest' in error) || !error.latest)
                  return false;
                setLatest({ id: session.id, ...(error.latest as Omit<Session, 'id'>) });
                return true;
              },
            },
          )
        }
      >
        Commit
      </button>
    </Dialog>
  );
}
