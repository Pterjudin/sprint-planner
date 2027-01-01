import Link from 'next/link';
import { db } from '@/db/client';
import { planner } from '@/db/schema';
import { nextSprintStart, sprintEnd, todayIn } from '@/domain/dates';
import { read, requireOwner } from '@/server/owner';
import { SignOutButton } from './sign-out-button';

export default async function HomePage() {
  await requireOwner();
  const settings = await read('home', async () => (await db().select().from(planner))[0]);
  const today = todayIn(settings?.timezone ?? 'Europe/London', new Date());
  const start = nextSprintStart(today, null);

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-6 px-4 py-12">
      <h1 className="text-3xl font-bold">No sprint yet</h1>
      <p>
        Your next sprint can run from {start} to {sprintEnd(start)}. Planning arrives in the next
        release step.
      </p>
      <nav className="flex gap-3">
        <Link className="rounded-md bg-white px-5 py-3 font-bold text-ink" href="/settings">
          Settings
        </Link>
        <SignOutButton />
      </nav>
    </main>
  );
}
