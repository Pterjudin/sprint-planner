import { Suspense } from 'react';
import { requireOwner } from '@/server/owner';
import { loadBoard } from '@/server/views';
import { Loading } from '../ui/loading';
import { Shell } from '../ui/shell';
import { TodoPanel } from './todo-panel';

export default async function TodosPage() {
  await requireOwner();
  return (
    <Shell current="To-dos">
      <Suspense fallback={<Loading />}>
        <Todos />
      </Suspense>
    </Shell>
  );
}

async function Todos() {
  const { today, todos } = await loadBoard('current');
  return (
    <main className="w-full max-w-xl self-center">
      <h1 className="sr-only">To-dos</h1>
      <TodoPanel todos={todos} today={today} />
    </main>
  );
}
