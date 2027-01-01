'use client';

import { useState } from 'react';
import type { PlanPage } from '@/server/views';
import { editHierarchy } from '../actions';
import { useChanges } from '../ui/changes';
import { Dialog, Field, text } from '../ui/dialog';

type Editing =
  | { kind: 'year_goal'; row: PlanPage['yearGoals'][number] }
  | { kind: 'outcome'; row: PlanPage['outcomes'][number] };

export function GoalList({ plan }: { plan: PlanPage }) {
  const [editing, setEditing] = useState<Editing | null>(null);
  if (plan.yearGoals.length === 0) return null;
  const edit = (next: Editing) => (
    <button
      className="btn-quiet"
      aria-label={`Edit ${next.row.title}`}
      onClick={() => setEditing(next)}
    >
      Edit
    </button>
  );
  return (
    <section aria-label="Goals" className="paper flex max-w-3xl flex-col gap-4">
      <h2 className="text-lg font-bold">Your goals</h2>
      {plan.yearGoals.map((goal) => (
        <div key={goal.id}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-bold break-words">
                {goal.title} ({goal.year})
              </h3>
              <p className="text-ink-soft">{goal.why}</p>
            </div>
            {edit({ kind: 'year_goal', row: goal })}
          </div>
          <ul className="mt-1 border-l-2 border-ink/15 pl-4">
            {plan.outcomes
              .filter(({ yearGoalId }) => yearGoalId === goal.id)
              .map((outcome) => (
                <li key={outcome.id} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 break-words">
                    Q{outcome.quarter} {outcome.year}: {outcome.title}
                  </span>
                  {edit({ kind: 'outcome', row: outcome })}
                </li>
              ))}
          </ul>
        </div>
      ))}
      {editing && <HierarchyDialog editing={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function HierarchyDialog({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const { run, busy } = useChanges();
  const { kind, row } = editing;
  const save = (title: string, why: string, archived: boolean) => {
    const common = { id: row.id, expectedVersion: row.version, title, archived };
    void run(editHierarchy, kind === 'year_goal' ? { kind, ...common, why } : { kind, ...common }, {
      done: onClose,
    });
  };
  const why = kind === 'year_goal' ? row.why : '';
  return (
    <Dialog title={kind === 'year_goal' ? 'Year goal' : 'Quarterly outcome'} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          save(text(form, 'title'), text(form, 'why'), false);
        }}
      >
        <Field label="Title">
          {(field) => (
            <input {...field} name="title" required maxLength={200} defaultValue={row.title} />
          )}
        </Field>
        {kind === 'year_goal' && (
          <Field label="Why does it matter to you?">
            {(field) => (
              <textarea
                {...field}
                name="why"
                required
                maxLength={1000}
                rows={2}
                defaultValue={why}
              />
            )}
          </Field>
        )}
        <button className="btn-main" disabled={busy}>
          Save
        </button>
      </form>
      <button className="btn-line" disabled={busy} onClick={() => save(row.title, why, true)}>
        Archive
      </button>
    </Dialog>
  );
}
