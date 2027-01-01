import Link from 'next/link';
import { Suspense } from 'react';
import { sprintEnd } from '@/domain/dates';
import { formatMinutes, formatSprint } from '@/domain/format';
import { requireOwner } from '@/server/owner';
import { loadPast, type PastSprint } from '@/server/views';
import { Loading } from '../ui/loading';
import { Shell } from '../ui/shell';

export default async function PastSprintsPage() {
  await requireOwner();
  return (
    <Shell current="Past sprints">
      <Suspense fallback={<Loading />}>
        <PastSprints />
      </Suspense>
    </Shell>
  );
}

const OUTCOMES: Record<string, string> = {
  done: 'Finished',
  carried: 'Carried forward',
  returned: 'Back to backlog',
  removed: 'Taken out during the sprint',
  dropped: 'Dropped',
};

const amount = ({ notes, minutes }: PastSprint['finished']) =>
  notes === 0
    ? 'No notes'
    : `${notes} ${notes === 1 ? 'note' : 'notes'}, ${formatMinutes(minutes)}`;

async function PastSprints() {
  const past = await loadPast();
  return (
    <main className="flex w-full max-w-3xl flex-col gap-5 self-center">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-extrabold">Past sprints</h1>
        <Link className="btn flex items-center bg-note-yellow text-sticky" href="/plan">
          Plan a sprint
        </Link>
      </div>
      {past.length === 0 && <p>A sprint appears here once you close it.</p>}
      {past.map((sprint) => (
        <PastSprintCard key={sprint.id} sprint={sprint} />
      ))}
    </main>
  );
}

function PastSprintCard({ sprint }: { sprint: PastSprint }) {
  const { review, planned, finished } = sprint;
  const met = sprint.goals.filter((goal) => goal.met).length;
  const dates = `${formatSprint(sprint)} ${sprintEnd(sprint).slice(0, 4)}`;
  return (
    <article className="paper flex flex-col gap-4">
      <div>
        <h2 className="text-xl font-bold break-words">{sprint.name ?? dates}</h2>
        {sprint.name && <p className="text-ink-soft">{dates}</p>}
      </div>
      <dl className="flex flex-wrap gap-x-10 gap-y-2">
        <div>
          <dt className="text-ink-soft">Goals met</dt>
          <dd className="font-bold">
            {met} of {sprint.goals.length}
          </dd>
        </div>
        <div>
          <dt className="text-ink-soft">Committed plan</dt>
          <dd className="font-bold">{planned ? amount(planned) : 'Not recorded'}</dd>
        </div>
        <div>
          <dt className="text-ink-soft">Finished</dt>
          <dd className="font-bold">{amount(finished)}</dd>
        </div>
      </dl>
      <ul aria-label="Goals" className="flex flex-col gap-1">
        {sprint.goals.map((goal) => (
          <li key={goal.id} className="flex items-baseline gap-2.5">
            <span aria-hidden="true" className="swatch self-center" data-slot={goal.slot} />
            <span className="min-w-0 break-words">
              {goal.title}: <strong>{goal.met ? 'met' : 'not met'}</strong>
            </span>
          </li>
        ))}
      </ul>
      <dl className="flex flex-col gap-3">
        {[
          ['What slipped', review.slipped],
          ['Why', review.why],
          ['One change for next time', review.nextChange],
        ].map(
          ([name, answer]) =>
            answer && (
              <div key={name}>
                <dt className="font-bold">{name}</dt>
                <dd className="break-words whitespace-pre-wrap">{answer}</dd>
              </div>
            ),
        )}
      </dl>
      {sprint.notes.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer content-center font-bold">
            Plan against result, note by note
          </summary>
          <ul className="flex flex-col divide-y divide-ink/15">
            {sprint.notes.map((note) => (
              <li key={note.noteId} className="py-2.5">
                <p className="break-words">
                  {note.title}: <strong>{OUTCOMES[note.outcome ?? '']}</strong>
                </p>
                <p className="text-sm text-ink-soft">
                  {formatMinutes(note.minutes)}
                  {planned &&
                    (note.plannedMinutes === null
                      ? ', added after the plan'
                      : note.plannedMinutes !== note.minutes &&
                        `, planned as ${formatMinutes(note.plannedMinutes)}`)}
                  {note.carryReason && `. Carried again because: ${note.carryReason}`}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}
