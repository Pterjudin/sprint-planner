'use client';

import { useState } from 'react';
import type { IsoDate } from '@/domain/dates';
import { formatDay } from '@/domain/format';
import { dueGroup } from '@/domain/todos';
import type { TodoLists } from '@/server/views';
import { addTodo, archiveTodo, convertTodo, editTodo } from '../actions';
import { useChanges } from '../ui/changes';
import { Dialog, Field, text } from '../ui/dialog';

type Todo = TodoLists['open'][number];

const due = (todo: Todo, today: IsoDate) => {
  if (!todo.dueOn) return 'No date';
  const group = dueGroup(todo.dueOn, today);
  if (group === 'today') return 'Today';
  return group === 'overdue' ? `Overdue, ${formatDay(todo.dueOn)}` : formatDay(todo.dueOn);
};

export function TodoPanel({ todos, today }: { todos: TodoLists; today: IsoDate }) {
  const { run, busy } = useChanges();
  const [editing, setEditing] = useState<Todo | 'new' | null>(null);
  const row = (todo: Todo, done: boolean) => (
    <li key={todo.id} className="flex items-start gap-2">
      <label className="flex min-h-11 min-w-11 items-center">
        <input
          type="checkbox"
          checked={done}
          disabled={busy}
          aria-label={`${todo.title}, done`}
          onChange={() =>
            void run(editTodo, {
              id: todo.id,
              expectedVersion: todo.version,
              title: todo.title,
              dueOn: todo.dueOn,
              done: !done,
            })
          }
        />
      </label>
      <button
        className="flex min-h-11 min-w-0 flex-col text-left"
        onClick={() => setEditing(todo)}
        disabled={done}
      >
        <span className={`font-semibold break-words ${done ? 'line-through' : ''}`}>
          {todo.title}
        </span>
        {!done && (
          <span
            className={`text-sm ${todo.dueOn && todo.dueOn < today ? 'text-alarm' : 'text-ink-soft'}`}
          >
            {due(todo, today)}
          </span>
        )}
      </button>
    </li>
  );

  return (
    <section aria-label="To-dos" className="paper flex flex-col gap-3">
      <h2 className="text-lg font-bold">To-dos</h2>
      {todos.open.length === 0 && <p>Nothing to do. Small jobs that need no estimate go here.</p>}
      <ul className="flex flex-col gap-1">{todos.open.map((todo) => row(todo, false))}</ul>
      <button className="btn-line" onClick={() => setEditing('new')}>
        Add a to-do
      </button>
      {todos.done.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">
            Done ({todos.done.length})
          </summary>
          <ul className="flex flex-col gap-1">{todos.done.map((todo) => row(todo, true))}</ul>
        </details>
      )}
      {editing && (
        <TodoDialog todo={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
    </section>
  );
}

function TodoDialog({ todo, onClose }: { todo: Todo | null; onClose: () => void }) {
  const { run, busy } = useChanges();
  const target = todo && { id: todo.id, expectedVersion: todo.version };
  return (
    <Dialog title={todo ? 'Edit to-do' : 'New to-do'} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const fields = {
            title: text(form, 'title'),
            dueOn: (text(form, 'dueOn') || null) as IsoDate | null,
          };
          const handlers = { done: onClose };
          if (target) void run(editTodo, { ...target, ...fields, done: false }, handlers);
          else void run(addTodo, fields, handlers);
        }}
      >
        <Field label="Title">
          {(field) => (
            <input
              {...field}
              name="title"
              required
              maxLength={200}
              defaultValue={todo?.title}
              autoFocus
            />
          )}
        </Field>
        <Field label="Due date, if it has one">
          {(field) => (
            <input {...field} name="dueOn" type="date" defaultValue={todo?.dueOn ?? ''} />
          )}
        </Field>
        <button className="btn-main" disabled={busy}>
          Save to-do
        </button>
      </form>
      {target && (
        <div className="grid gap-2 sm:grid-cols-2">
          <button
            className="btn-line"
            disabled={busy}
            onClick={() => void run(convertTodo, target, { done: onClose })}
          >
            Make it a backlog note
          </button>
          <button
            className="btn-line"
            disabled={busy}
            onClick={() => void run(archiveTodo, target, { done: onClose })}
          >
            Archive
          </button>
        </div>
      )}
    </Dialog>
  );
}
