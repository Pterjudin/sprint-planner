'use client';

import { useState } from 'react';
import { capacityLimit } from '@/domain/capacity';
import { formatMinutes } from '@/domain/format';
import type { BoardData, BoardGoal } from '@/server/views';
import {
  addColumn,
  changeHours,
  editGoal,
  removeColumn,
  renameColumn,
  reschedule,
  shiftColumn,
} from '../actions';
import { useChanges } from '../ui/changes';
import { Dialog, Field, hoursToMinutes, text } from '../ui/dialog';
import type { IsoDate } from '@/domain/dates';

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
  const [available, setAvailable] = useState(String(sprint.availableMinutes / 60));
  const [admin, setAdmin] = useState(String(sprint.lifeAdminMinutes / 60));
  const [leaving, setLeaving] = useState<string[]>([]);
  const done = board.columns.find(({ kind }) => kind === 'done');
  const unfinished = board.notes.filter(({ columnId }) => columnId !== done?.id);
  const limit = capacityLimit({
    availableMinutes: Math.round(Number(available) * 60),
    lifeAdminMinutes: Math.round(Number(admin) * 60),
  });
  const planned = board.notes
    .filter(({ id }) => !leaving.includes(id))
    .reduce((sum, note) => sum + note.estimateMinutes, 0);
  const over = planned - limit;
  const target = { sprintId: sprint.id, expectedVersion: sprint.version };

  return (
    <Dialog title="Your time this sprint" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void run(
            changeHours,
            {
              ...target,
              availableMinutes: hoursToMinutes(form, 'available'),
              lifeAdminMinutes: hoursToMinutes(form, 'admin'),
              returnNoteIds: leaving,
            },
            { done: onClose },
          );
        }}
      >
        <HoursFields
          available={available}
          admin={admin}
          onAvailable={setAvailable}
          onAdmin={setAdmin}
        />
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
          Save time
        </button>
      </form>
      {sprint.status === 'planned' && (
        <form
          className="flex flex-col gap-3 border-t border-ink/20 pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            const startsOn = text(new FormData(event.currentTarget), 'startsOn') as IsoDate;
            void run(reschedule, { ...target, startsOn }, { done: onClose });
          }}
        >
          <Field label="Start on" hint="A Monday. The sprint lasts 14 days.">
            {(field) => (
              <input
                {...field}
                name="startsOn"
                type="date"
                required
                defaultValue={sprint.startsOn}
              />
            )}
          </Field>
          <button className="btn-line" disabled={busy}>
            Move dates
          </button>
        </form>
      )}
    </Dialog>
  );
}

export function HoursFields({
  available,
  admin,
  onAvailable,
  onAdmin,
}: {
  available: string;
  admin: string;
  onAvailable: (value: string) => void;
  onAdmin: (value: string) => void;
}) {
  const common = { type: 'number', inputMode: 'decimal', min: 0, step: 'any' } as const;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Hours available" hint="Over the whole 14 days.">
        {(field) => (
          <input
            {...field}
            {...common}
            name="available"
            max={336}
            required
            value={available}
            onChange={(event) => onAvailable(event.target.value)}
          />
        )}
      </Field>
      <Field label="Hours for life admin" hint="Set aside before the 80% limit.">
        {(field) => (
          <input
            {...field}
            {...common}
            name="admin"
            max={336}
            required
            value={admin}
            onChange={(event) => onAdmin(event.target.value)}
          />
        )}
      </Field>
    </div>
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
