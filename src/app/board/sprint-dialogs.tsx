'use client';

import { useState } from 'react';
import { capacityLimit } from '@/domain/capacity';
import { formatMinutes } from '@/domain/format';
import type { BoardData, BoardGoal } from '@/server/views';
import {
  addColumn,
  editGoal,
  editSprint,
  removeColumn,
  renameColumn,
  shiftColumn,
} from '../actions';
import { useChanges } from '../ui/changes';
import { Dialog, Field, text } from '../ui/dialog';
import { fromTyped, SprintFields, toTyped } from '../ui/sprint-fields';

export function GoalDialog({
  goal,
  active,
  onMet,
  onClose,
}: {
  goal: BoardGoal;
  active: boolean;
  onMet: () => void;
  onClose: () => void;
}) {
  const { run, busy } = useChanges();
  const save = (fields: { title: string; doneStatement: string; met: boolean }) =>
    void run(
      editGoal,
      { goalId: goal.id, expectedVersion: goal.version, ...fields },
      {
        done: () => {
          onClose();
          if (fields.met && !goal.met) onMet();
        },
      },
    );
  return (
    <Dialog title="Sprint goal" onClose={onClose}>
      <p>For: {goal.outcome}</p>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          save({
            title: text(form, 'title'),
            doneStatement: text(form, 'doneStatement'),
            met: goal.met === true,
          });
        }}
      >
        <Field label="Goal">
          {(field) => (
            <input {...field} name="title" required maxLength={200} defaultValue={goal.title} />
          )}
        </Field>
        <Field label="Done means">
          {(field) => (
            <textarea
              {...field}
              name="doneStatement"
              required
              maxLength={1000}
              rows={2}
              defaultValue={goal.doneStatement}
            />
          )}
        </Field>
        <button className="btn-line" disabled={busy}>
          Save wording
        </button>
      </form>
      {active && (
        <button
          className="btn-main"
          disabled={busy}
          onClick={() =>
            save({ title: goal.title, doneStatement: goal.doneStatement, met: !goal.met })
          }
        >
          {goal.met ? 'Reopen this goal' : 'I met this goal'}
        </button>
      )}
    </Dialog>
  );
}

export function SprintDialog({ board, onClose }: { board: BoardData; onClose: () => void }) {
  const { run, busy } = useChanges();
  const { sprint } = board;
  const [typed, setTyped] = useState(() => toTyped(sprint));
  const [leaving, setLeaving] = useState<string[]>([]);
  const settings = fromTyped(typed);
  const done = board.columns.find(({ kind }) => kind === 'done');
  const unfinished = board.notes.filter(({ columnId }) => columnId !== done?.id);
  const limit = capacityLimit(settings);
  const planned = board.notes
    .filter(({ id }) => !leaving.includes(id))
    .reduce((sum, note) => sum + note.estimateMinutes, 0);
  const over = planned - limit;

  return (
    <Dialog title="Edit sprint" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(
            editSprint,
            {
              ...settings,
              sprintId: sprint.id,
              expectedVersion: sprint.version,
              returnNoteIds: leaving,
            },
            { done: onClose },
          );
        }}
      >
        <SprintFields typed={typed} onChange={setTyped} started={sprint.status === 'active'} />
        <p role="status" className={over > 0 ? 'font-bold text-alarm' : ''}>
          {over > 0
            ? `${formatMinutes(over)} over your limit of ${formatMinutes(limit)}.`
            : `${formatMinutes(-over)} free of ${formatMinutes(limit)}.`}
        </p>
        {(over > 0 || leaving.length > 0) && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 font-bold">Return notes to the backlog</legend>
            {unfinished.map((note) => (
              <label key={note.id} className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  checked={leaving.includes(note.id)}
                  onChange={(event) =>
                    setLeaving(
                      event.target.checked
                        ? [...leaving, note.id]
                        : leaving.filter((id) => id !== note.id),
                    )
                  }
                />
                {note.title}, {formatMinutes(note.estimateMinutes)}
              </label>
            ))}
          </fieldset>
        )}
        <button className="btn-main" disabled={busy || over > 0}>
          Save sprint
        </button>
      </form>
    </Dialog>
  );
}

export function ColumnsDialog({ board, onClose }: { board: BoardData; onClose: () => void }) {
  const { run, busy } = useChanges();
  const middle = board.columns.filter(({ kind }) => kind === 'custom' || kind === 'doing');
  return (
    <Dialog title="Board columns" onClose={onClose}>
      <p>Backlog and This Sprint stay first, and Done stays last.</p>
      <ul className="flex flex-col gap-3">
        {middle.map((column, index) => {
          const target = { columnId: column.id, expectedVersion: column.version };
          const shift = (direction: 'left' | 'right') => (
            <button
              type="button"
              className="btn-quiet"
              disabled={busy || index === (direction === 'left' ? 0 : middle.length - 1)}
              aria-label={`Move ${column.name} ${direction}`}
              onClick={() => void run(shiftColumn, { ...target, direction })}
            >
              {direction === 'left' ? 'Left' : 'Right'}
            </button>
          );
          return (
            <li key={column.id} className="border-t border-ink/20 pt-3">
              {column.kind === 'doing' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="grow font-bold">{column.name}</span>
                  {shift('left')}
                  {shift('right')}
                </div>
              ) : (
                <form
                  key={column.version}
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const name = text(new FormData(event.currentTarget), 'name');
                    void run(renameColumn, { ...target, name });
                  }}
                >
                  <input
                    className="min-w-0 flex-[1_1_160px]"
                    name="name"
                    aria-label={`Name of ${column.name}`}
                    required
                    maxLength={40}
                    defaultValue={column.name}
                  />
                  <button className="btn-quiet" disabled={busy}>
                    Rename
                  </button>
                  {shift('left')}
                  {shift('right')}
                  <button
                    type="button"
                    className="btn-quiet"
                    disabled={busy}
                    aria-label={`Remove ${column.name}`}
                    onClick={() => void run(removeColumn, target)}
                  >
                    Remove
                  </button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
      <form
        className="flex flex-col gap-3 border-t border-ink/20 pt-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          void run(
            addColumn,
            { name: text(new FormData(form), 'name') },
            { done: () => form.reset() },
          );
        }}
      >
        <Field label="New column" hint="Its notes still count as unfinished.">
          {(field) => <input {...field} name="name" required maxLength={40} />}
        </Field>
        <button className="btn-main" disabled={busy}>
          Add column
        </button>
      </form>
    </Dialog>
  );
}
