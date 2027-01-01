import { headers } from 'next/headers';
import Link from 'next/link';
import { Suspense } from 'react';
import { requireOwner } from '@/server/owner';
import { loadBoard } from '@/server/views';
import { Board } from './board/board';
import { FirstSprint } from './plan/first-sprint';
import { TodoPanel } from './todos/todo-panel';
import { Loading } from './ui/loading';
import { Shell } from './ui/shell';

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ sprint?: string; landed?: string }>;
}) {
  await requireOwner();
  const { sprint, landed } = await searchParams;
  return (
    <Shell current="Board">
      <Suspense fallback={<Loading />}>
        <BoardPage next={sprint === 'next'} landing={landed !== undefined} />
      </Suspense>
    </Shell>
  );
}

async function BoardPage({ next, landing }: { next: boolean; landing: boolean }) {
  const { today, todos, board, hasPast, planning } = await loadBoard(next ? 'next' : 'current');
  return (
    <div className="flex grow flex-col gap-5 lg:flex-row">
      <div className="flex min-w-0 grow flex-col gap-5">
        {board ? (
          <Board
            key={board.sprint.id}
            board={board}
            nonce={(await headers()).get('x-nonce') ?? ''}
            landing={landing}
          />
        ) : !hasPast && !planning ? (
          <main className="py-2">
            <FirstSprint today={today} />
          </main>
        ) : (
          <main className="flex max-w-xl flex-col items-start gap-4 py-6">
            <h1 className="text-3xl font-extrabold">
              {planning ? 'Your plan is open' : 'No sprint is running'}
            </h1>
            <p>Pick a few goals, break them into notes, and commit. The board appears here.</p>
            <Link className="btn flex items-center bg-note-yellow text-sticky" href="/plan">
              {planning ? 'Continue planning' : 'Plan a sprint'}
            </Link>
            {hasPast && (
              <Link className="underline underline-offset-4" href="/sprints">
                See past sprints
              </Link>
            )}
          </main>
        )}
      </div>
      <aside className="hidden w-72 flex-none lg:block">
        <TodoPanel todos={todos} today={today} />
      </aside>
    </div>
  );
}
