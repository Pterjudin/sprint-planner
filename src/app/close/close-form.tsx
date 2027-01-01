'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { addDays } from '@/domain/dates';
import { formatDay, formatMinutes, formatSprint } from '@/domain/format';
import { somethingSlipped, type CloseDecision } from '@/domain/sprint';
import type { ClosePage } from '@/server/views';
import { closeSprint } from '../actions';
import { useChanges } from '../ui/changes';
import { Field, text } from '../ui/dialog';

type Decision = CloseDecision['decision'];

const DECISIONS: { value: Decision; name: string }[] = [
  { value: 'carry', name: 'Carry forward' },
  { value: 'backlog', name: 'Back to backlog' },
  { value: 'drop', name: 'Drop' },
];

export function CloseForm({ closing }: { closing: ClosePage }) {
  const { run, busy } = useChanges();
  const router = useRouter();
  const { sprint, goals, notes } = closing;
  const [met, setMet] = useState<Record<string, boolean>>({});
  const [decided, setDecided] = useState<Record<string, Decision>>({});
  const unfinished = notes.filter(({ done }) => !done);
  const finished = notes.filter(({ done }) => done);
  const minutes = (rows: typeof notes) => rows.reduce((sum, note) => sum + note.minutes, 0);
  const slipped = somethingSlipped({
    goals: goals.map(({ id }) => ({ met: met[id] ?? true })),
    notes,
  });
  const early = sprint.daysLeft > 0;

  return (
    <main className="w-full max-w-2xl self-center">
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void run(
            closeSprint,
            {
              sprintId: sprint.id,
              expectedVersion: sprint.version,
              goals: goals.flatMap(({ id, version }) => {
                const answer = met[id];
                return answer === undefined
                  ? []
                  : [{ goalId: id, expectedVersion: version, met: answer }];
              }),
              decisions: unfinished.flatMap(({ id, version }) => {
                const decision = decided[id];
                return decision
                  ? [
                      {
                        noteId: id,
                        expectedVersion: version,
                        decision,
                        reason: text(form, `reason-${id}`),
                      },
                    ]
                  : [];
              }),
              slipped: text(form, 'slipped'),
              why: text(form, 'why'),
              nextChange: text(form, 'nextChange'),
              closeEarly: form.get('closeEarly') === 'on',
            },
            {
              done: () => router.push('/sprints'),
              failed: () => {
                // Another tab may have added a note or a goal that this page does not show yet.
                router.refresh();
                return false;
              },
            },
          );
        }}
      >
        <div>
          <h1 className="text-3xl font-extrabold">Close sprint</h1>
          <p>
            {sprint.name ? `${sprint.name}, ` : ''}
            {formatSprint(sprint)}. {finished.length} of {notes.length} notes finished,{' '}
            {formatMinutes(minutes(finished))} of {formatMinutes(minutes(notes))}.
          </p>
        </div>

        {early && (
          <section aria-label="Closing early" className="paper flex flex-col gap-3">
            <p>
              This sprint runs until {formatDay(sprint.endsOn)}. Its dates stay as they are, so the
              next sprint can start on {formatDay(addDays(sprint.endsOn, 1))} at the earliest.
            </p>
            <label className="flex min-h-11 items-center gap-3 font-bold">
              <input type="checkbox" name="closeEarly" required />
              Close it before it ends
            </label>
          </section>
        )}

        <section aria-label="Sprint goals" className="paper flex flex-col gap-4">
          <h2 className="text-lg font-bold">Did you meet each goal?</h2>
          {goals.map((goal) => (
            <fieldset key={goal.id} className="flex flex-col gap-1">
              <legend className="font-bold break-words">
                <span
                  aria-hidden="true"
                  className="swatch mr-2 inline-block align-[-2px]"
                  data-slot={goal.slot}
                />
                {goal.title}
              </legend>
              <p className="text-ink-soft">
                {goal.doneStatement}
                {goal.met && '. You marked it as met on the board.'}
              </p>
              <div className="flex flex-wrap gap-x-6">
                {[true, false].map((answer) => (
                  <label key={String(answer)} className="flex min-h-11 items-center gap-2.5">
                    <input
                      type="radio"
                      name={`goal-${goal.id}`}
                      required
                      checked={met[goal.id] === answer}
                      onChange={() => setMet({ ...met, [goal.id]: answer })}
                    />
                    {answer ? 'Met' : 'Not met'}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </section>

        {unfinished.length > 0 && (
          <section aria-label="Unfinished notes" className="paper flex flex-col gap-4">
            <div>
              <h2 className="text-lg font-bold">What happens to each unfinished note?</h2>
              <p className="text-ink-soft">
                Carried notes wait in a list, and the next sprint starts once that list is empty.
                Dropped notes stay in this sprint’s record.
              </p>
            </div>
            {unfinished.map((note) => (
              <fieldset key={note.id} className="flex flex-col gap-1">
                <legend className="font-bold break-words">{note.title}</legend>
                <p className="text-ink-soft">
                  {formatMinutes(note.minutes)}
                  {note.blockedReason && `. Blocked: ${note.blockedReason}`}
                  {note.timesCarried > 0 &&
                    `. Already carried ${note.timesCarried === 1 ? 'once' : `${note.timesCarried} times`}.`}
                </p>
                <div className="flex flex-wrap gap-x-6">
                  {DECISIONS.map(({ value, name }) => (
                    <label key={value} className="flex min-h-11 items-center gap-2.5">
                      <input
                        type="radio"
                        name={`note-${note.id}`}
                        required
                        checked={decided[note.id] === value}
                        onChange={() => setDecided({ ...decided, [note.id]: value })}
                      />
                      {name}
                    </label>
                  ))}
                </div>
                {decided[note.id] === 'carry' && note.timesCarried > 0 && (
                  <Field label={`Why carry “${note.title}” again?`}>
                    {(field) => (
                      <input {...field} name={`reason-${note.id}`} required maxLength={1000} />
                    )}
                  </Field>
                )}
              </fieldset>
            ))}
          </section>
        )}

        <section aria-label="Review" className="paper flex flex-col gap-4">
          <h2 className="text-lg font-bold">Look back</h2>
          {slipped && (
            <>
              <Field label="What slipped?">
                {(field) => (
                  <textarea {...field} name="slipped" required maxLength={1000} rows={2} />
                )}
              </Field>
              <Field label="Why did it slip?">
                {(field) => <textarea {...field} name="why" required maxLength={1000} rows={2} />}
              </Field>
            </>
          )}
          <Field
            label="What one thing will you change next time?"
            hint="You will see this when you plan the next sprint."
          >
            {(field) => (
              <textarea {...field} name="nextChange" required maxLength={1000} rows={2} />
            )}
          </Field>
          <p>A closed sprint cannot be changed or reopened.</p>
          <button className="btn-main" disabled={busy}>
            Close sprint
          </button>
        </section>
      </form>
    </main>
  );
}
