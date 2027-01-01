import 'server-only';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { ideas, notes, planningSessions, todos } from '@/db/schema';
import { isoDate, notFound, titleText } from './board';
import { checkVersion, present, reject, type MutationContext } from './mutate';

const item = z.object({ id: z.uuid(), expectedVersion: z.int().positive() });

export const parkIdeaInput = z.object({ body: titleText });
export async function parkIdea(
  input: z.output<typeof parkIdeaInput>,
  { tx, audit }: MutationContext,
) {
  const [idea] = await tx.insert(ideas).values(input).returning();
  await audit({
    action: 'idea_parked',
    entity: 'idea',
    entityId: present(idea).id,
    before: null,
    after: idea,
  });
  return { id: present(idea).id };
}

export const settleIdeaInput = item.extend({ decision: z.enum(['promoted', 'discarded']) });
export async function settleIdea(
  input: z.output<typeof settleIdeaInput>,
  { tx, audit }: MutationContext,
) {
  if ((await tx.$count(planningSessions, eq(planningSessions.status, 'open'))) === 0) {
    reject({ code: 'forbidden', message: 'Ideas are decided while planning. Open a plan first.' });
  }
  const [idea] = await tx.select().from(ideas).where(eq(ideas.id, input.id));
  if (idea?.status !== 'parked') return notFound('idea');
  checkVersion(input.expectedVersion, idea);
  const [saved] = await tx
    .update(ideas)
    .set({ status: input.decision, version: idea.version + 1 })
    .where(eq(ideas.id, idea.id))
    .returning();
  let noteId = null;
  if (input.decision === 'promoted') {
    const [note] = await tx.insert(notes).values({ title: idea.body }).returning();
    noteId = present(note).id;
    await audit({
      action: 'note_added',
      entity: 'note',
      entityId: noteId,
      before: null,
      after: note,
    });
  }
  await audit({
    action: `idea_${input.decision}`,
    entity: 'idea',
    entityId: idea.id,
    before: idea,
    after: { ...saved, noteId },
  });
  return { noteId };
}

const todoFields = { title: titleText, dueOn: isoDate.nullable() };
export const addTodoInput = z.object(todoFields);
export async function addTodo(
  input: z.output<typeof addTodoInput>,
  { tx, audit }: MutationContext,
) {
  const [todo] = await tx.insert(todos).values(input).returning();
  await audit({
    action: 'todo_added',
    entity: 'todo',
    entityId: present(todo).id,
    before: null,
    after: todo,
  });
  return { id: present(todo).id };
}

async function findTodo({ tx }: MutationContext, input: z.output<typeof item>) {
  const [todo] = await tx.select().from(todos).where(eq(todos.id, input.id));
  if (!todo || todo.archivedAt) return notFound('to-do');
  checkVersion(input.expectedVersion, todo);
  return todo;
}

async function saveTodo(
  { tx, audit }: MutationContext,
  before: typeof todos.$inferSelect,
  action: string,
  change: Partial<typeof todos.$inferInsert>,
) {
  const [saved] = await tx
    .update(todos)
    .set({ ...change, version: before.version + 1 })
    .where(eq(todos.id, before.id))
    .returning();
  await audit({ action, entity: 'todo', entityId: before.id, before, after: saved });
  return { version: before.version + 1 };
}

export const editTodoInput = item.extend({ ...todoFields, done: z.boolean() });
export async function editTodo(input: z.output<typeof editTodoInput>, context: MutationContext) {
  const todo = await findTodo(context, input);
  const action = input.done === (todo.doneAt !== null) ? 'todo_edited' : 'todo_done_changed';
  return saveTodo(context, todo, action, {
    title: input.title,
    dueOn: input.dueOn,
    doneAt: input.done ? (todo.doneAt ?? new Date()) : null,
  });
}

export const todoInput = item;
export async function archiveTodo(input: z.output<typeof todoInput>, context: MutationContext) {
  const todo = await findTodo(context, input);
  return saveTodo(context, todo, 'todo_archived', { archivedAt: new Date() });
}

export async function convertTodo(input: z.output<typeof todoInput>, context: MutationContext) {
  const todo = await findTodo(context, input);
  const [note] = await context.tx.insert(notes).values({ title: todo.title }).returning();
  await context.audit({
    action: 'note_added',
    entity: 'note',
    entityId: present(note).id,
    before: null,
    after: note,
  });
  await saveTodo(context, todo, 'todo_converted', {
    archivedAt: new Date(),
    noteId: present(note).id,
  });
  return { noteId: present(note).id };
}
