import Link from 'next/link';
import { Suspense } from 'react';
import { requireOwner } from '@/server/owner';
import { loadClose } from '@/server/views';
import { Loading } from '../ui/loading';
import { Shell } from '../ui/shell';
import { CloseForm } from './close-form';

export default async function ClosePage() {
  await requireOwner();
  return (
    <Shell current="Close sprint">
      <Suspense fallback={<Loading />}>
        <Close />
      </Suspense>
    </Shell>
  );
}

async function Close() {
  const closing = await loadClose();
  if (closing) return <CloseForm closing={closing} />;
  return (
    <main className="flex max-w-xl flex-col items-start gap-4 py-6">
      <h1 className="text-3xl font-extrabold">No sprint to close</h1>
      <p>Only a sprint that has started can be closed.</p>
      <Link className="btn flex items-center bg-note-yellow text-sticky" href="/sprints">
        See past sprints
      </Link>
    </main>
  );
}
