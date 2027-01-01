'use client';

import { formatMinutes } from '@/domain/format';
import type { BoardData, LooseNote, PlacedNote } from '@/server/views';
import { addNote, archiveNote, blockNote, editNote, returnNote } from '../actions';
import { useChanges } from '../ui/changes';
import { Dialog, Field, text, whole } from '../ui/dialog';

/** The place in this list is what is saved. 0 follows the goal. */
const COLORS = ['Same as goal', 'Yellow', 'Coral', 'Blue', 'Green', 'Lilac', 'Pink'];

export type AnyNote = PlacedNote | LooseNote;
export const isPlaced = (note: AnyNote): note is PlacedNote => 'columnId' in note;

export function NoteDialog({
  board,
  note,
  placing = false,
  onClose,
}: {
  board: BoardData;
  note: AnyNote | null;
  placing?: boolean;
  onClose: () => void;
}) {
  const { run, busy } = useChanges();
  const placed = note && isPlaced(note) ? note : null;
  const finished =
    placed && board.columns.find(({ id }) => id === placed.columnId)?.kind === 'done';
  const target = note && { noteId: note.id, expectedVersion: note.version };
  const inSprint = placing || placed !== null;
  const title = placing ? 'Add to this sprint' : note ? 'Edit note' : 'New note';

  return (
    <Dialog title={title} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const estimate = text(form, 'estimate');
          const fields = {
            title: text(form, 'title'),
            estimateMinutes: estimate ? whole(form, 'estimate') : null,
            doneTest: text(form, 'doneTest') || null,
            goalId: text(form, 'goalId') || null,
            color: Number(text(form, 'color')) || null,
          };
          const handlers = { done: onClose };
          if (target) void run(editNote, { ...target, ...fields }, handlers);
          else void run(addNote, fields, handlers);
        }}
      >
        <Field label="Title">
          {(field) => (
            <input
              {...field}
              name="title"
              required
              maxLength={200}
              defaultValue={note?.title}
              autoFocus={!placing}
            />
          )}
        </Field>
        <Field
          label="Sprint goal"
          {...(!inSprint && { hint: 'Leave this empty to keep the note in the backlog.' })}
        >
          {(field) => (
            <select
              {...field}
              name="goalId"
              required={inSprint}
              defaultValue={
                placed?.goalId ?? (placing && board.goals.length === 1 ? board.goals[0]?.id : '')
              }
            >
              {!placed && <option value="">{placing ? 'Choose a goal' : 'None, backlog'}</option>}
              {board.goals.map((goal) => (
                <option key={goal.id} value={goal.id}>
                  {goal.title}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          label="Estimate in minutes"
          hint={
            finished
              ? 'A finished note keeps its estimate.'
              : '15 to 240. Needed before a note can join a sprint.'
          }
        >
          {(field) => (
            <input
              {...field}
              name="estimate"
              type="number"
              inputMode="numeric"
              min={15}
              max={240}
              readOnly={finished ?? false}
              required={inSprint}
              defaultValue={note?.estimateMinutes ?? ''}
            />
          )}
        </Field>
        <Field label="How will you know it is done?">
          {(field) => (
            <input
              {...field}
              name="doneTest"
              maxLength={1000}
              required={inSprint}
              defaultValue={note?.doneTest ?? ''}
            />
          )}
        </Field>
        <fieldset>
          <legend className="font-bold">Colour</legend>
          <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-3">
            {COLORS.map((name, index) => (
              <label key={name} className="flex min-h-11 items-center gap-2.5">
                <input
                  type="radio"
                  name="color"
                  value={index}
                  defaultChecked={index === (note?.color ?? 0)}
                />
                {index > 0 && <span aria-hidden="true" className="swatch" data-slot={index} />}
                {name}
              </label>
            ))}
          </div>
        </fieldset>
        <button className="btn-main" disabled={busy}>
          {placing ? 'Add to sprint' : 'Save note'}
        </button>
      </form>

      {placed && target && !finished && (
        <form
          key={placed.version}
          className="flex flex-col gap-3 border-t border-ink/20 pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            const reason = text(new FormData(event.currentTarget), 'reason');
            void run(
              blockNote,
              { ...target, reason: placed.blockedReason ? null : reason },
              { done: onClose },
            );
          }}
        >
          {placed.blockedReason ? (
            <p>
              <strong>Blocked:</strong> {placed.blockedReason}
            </p>
          ) : (
            <Field label="What is blocking it?">
              {(field) => <input {...field} name="reason" required maxLength={200} />}
            </Field>
          )}
          <button className="btn-line" disabled={busy}>
            {placed.blockedReason ? 'Unblock' : 'Mark as blocked'}
          </button>
        </form>
      )}
      {target && !placing && !finished && (placed || ('toCarry' in note && note.toCarry)) && (
        <button
          className="btn-line"
          disabled={busy}
          onClick={() => void run(returnNote, target, { done: onClose })}
        >
          Return to backlog
        </button>
      )}
      {target && !placing && !placed && (
        <button
          className="btn-line"
          disabled={busy}
          onClick={() => void run(archiveNote, target, { done: onClose })}
        >
          Archive
        </button>
      )}
    </Dialog>
  );
}

export function MoveDialog({
  board,
  note,
  onMove,
  onClose,
}: {
  board: BoardData;
  note: PlacedNote;
  onMove: (to: string) => void;
  onClose: () => void;
}) {
  const from = board.columns.find(({ id }) => id === note.columnId);
  const doing = board.columns.find(({ kind }) => kind === 'doing');
  const { doingLimit } = board.sprint;
  const doingFull =
    board.notes.filter(({ columnId }) => columnId === doing?.id).length >= doingLimit;
  const planned = board.sprint.status === 'planned';
  const choices = [
    ...board.columns
      .filter(({ id }) => id !== note.columnId)
      .map((column) => ({
        id: column.id,
        name: column.name,
        reason: planned
          ? 'start the sprint first'
          : column.kind === 'doing' && doingFull
            ? `full, ${doingLimit} of ${doingLimit}`
            : null,
      })),
    { id: 'backlog', name: 'Backlog', reason: from?.kind === 'done' ? 'reopen it first' : null },
  ];
  return (
    <Dialog title="Move to" onClose={onClose}>
      <p>
        {note.title}, {formatMinutes(note.estimateMinutes)}. Now in {from?.name}.
      </p>
      <ul className="flex flex-col gap-2">
        {choices.map(({ id, name, reason }) => (
          <li key={id}>
            <button
              className="btn-line w-full"
              disabled={reason !== null}
              onClick={() => onMove(id)}
            >
              {name}
              {reason && ` (${reason})`}
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
