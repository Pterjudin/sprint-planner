'use client';

import type { DraftItem, DraftNote } from '@/domain/draft';
import { KIND_NAMES } from '@/domain/draft';
import type { DistributiveOmit } from './types';
import { useChanges } from '../ui/changes';
import { Dialog, Field, text, whole } from '../ui/dialog';

export type Seed = DistributiveOmit<DraftItem, 'status'>;
export type Choice = { id: string; name: string };

const PARENT_LABEL = { outcome: 'Year goal', goal: 'Quarterly outcome', note: 'Sprint goal' };

export function ItemDialog({
  seed,
  parents,
  onSave,
  onClose,
}: {
  seed: Seed;
  parents: Choice[];
  onSave: (item: DraftItem) => void;
  onClose: () => void;
}) {
  const { busy } = useChanges();
  const { kind } = seed;
  const parentId =
    seed.kind === 'outcome'
      ? seed.yearGoalId
      : seed.kind === 'goal'
        ? seed.outcomeId
        : seed.kind === 'note'
          ? seed.goalId
          : '';
  return (
    <Dialog title={KIND_NAMES[kind]} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const base = { id: seed.id, status: 'accepted' as const, title: text(form, 'title') };
          const parent = text(form, 'parent');
          if (seed.kind === 'year_goal') {
            onSave({
              ...base,
              kind: 'year_goal',
              why: text(form, 'why'),
              year: whole(form, 'year'),
            });
          } else if (seed.kind === 'outcome') {
            onSave({
              ...base,
              kind: 'outcome',
              yearGoalId: parent,
              year: whole(form, 'year'),
              quarter: whole(form, 'quarter'),
            });
          } else if (seed.kind === 'goal') {
            onSave({
              ...base,
              kind: 'goal',
              outcomeId: parent,
              doneStatement: text(form, 'doneStatement'),
            });
          } else {
            onSave({
              ...base,
              kind: 'note',
              goalId: parent,
              estimateMinutes: whole(form, 'estimate'),
              doneTest: text(form, 'doneTest'),
              noteId: seed.noteId,
            } satisfies DraftNote);
          }
        }}
      >
        <Field label="Title">
          {(field) => (
            <input
              {...field}
              name="title"
              required
              maxLength={200}
              defaultValue={seed.title}
              autoFocus
            />
          )}
        </Field>
        {kind !== 'year_goal' && (
          <Field label={PARENT_LABEL[kind]}>
            {(field) => (
              <select {...field} name="parent" required defaultValue={parentId}>
                <option value="">Choose one</option>
                {parents.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {seed.kind === 'year_goal' && (
          <Field label="Why does it matter to you?">
            {(field) => (
              <textarea
                {...field}
                name="why"
                required
                maxLength={1000}
                rows={2}
                defaultValue={seed.why}
              />
            )}
          </Field>
        )}
        {(seed.kind === 'year_goal' || seed.kind === 'outcome') && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="Year">
              {(field) => (
                <input
                  {...field}
                  name="year"
                  type="number"
                  min={2000}
                  max={2100}
                  required
                  defaultValue={seed.year}
                />
              )}
            </Field>
            {seed.kind === 'outcome' && (
              <Field label="Quarter">
                {(field) => (
                  <select {...field} name="quarter" defaultValue={seed.quarter}>
                    <option value="1">January to March</option>
                    <option value="2">April to June</option>
                    <option value="3">July to September</option>
                    <option value="4">October to December</option>
                  </select>
                )}
              </Field>
            )}
          </div>
        )}
        {seed.kind === 'goal' && (
          <Field label="Done means" hint="Something you could show a friend.">
            {(field) => (
              <textarea
                {...field}
                name="doneStatement"
                required
                maxLength={1000}
                rows={2}
                defaultValue={seed.doneStatement}
              />
            )}
          </Field>
        )}
        {seed.kind === 'note' && (
          <>
            <Field label="Estimate in minutes" hint="15 to 240. Split anything bigger.">
              {(field) => (
                <input
                  {...field}
                  name="estimate"
                  type="number"
                  inputMode="numeric"
                  min={15}
                  max={240}
                  required
                  defaultValue={seed.estimateMinutes || ''}
                />
              )}
            </Field>
            <Field label="How will you know it is done?">
              {(field) => (
                <input
                  {...field}
                  name="doneTest"
                  required
                  maxLength={1000}
                  defaultValue={seed.doneTest}
                />
              )}
            </Field>
          </>
        )}
        <button className="btn-main" disabled={busy}>
          Save to draft
        </button>
      </form>
    </Dialog>
  );
}
