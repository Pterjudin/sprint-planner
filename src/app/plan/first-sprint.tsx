'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { nextSprintStart, type IsoDate } from '@/domain/dates';
import { formatSprint } from '@/domain/format';
import { SPRINT_DEFAULTS } from '@/domain/sprint';
import { openPlan } from '../actions';
import { useChanges } from '../ui/changes';
import { fromTyped, SprintFields, toTyped } from '../ui/sprint-fields';

/** What a new owner sees first. Everything here can still change while they plan. */
export function FirstSprint({ today }: { today: IsoDate }) {
  const { run, busy } = useChanges();
  const router = useRouter();
  const [typed, setTyped] = useState(() => ({
    ...toTyped({
      ...SPRINT_DEFAULTS,
      startsOn: nextSprintStart(today, null),
      availableMinutes: 0,
      lifeAdminMinutes: 0,
    }),
    availableMinutes: '',
  }));
  const settings = fromTyped(typed);
  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <div>
        <h1 className="text-3xl font-extrabold">Set up your first sprint</h1>
        <p>
          A sprint is a short stretch of time with a few goals. Choose what fits your life. You can
          change any of this later.
        </p>
      </div>
      <form
        className="paper flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(openPlan, { settings }, { done: () => router.push('/plan') });
        }}
      >
        {typed.startsOn && (
          <h2 className="text-lg font-bold">Your sprint, {formatSprint(settings)}</h2>
        )}
        <SprintFields typed={typed} onChange={setTyped} />
        <button className="btn-main" disabled={busy}>
          Save and start planning
        </button>
      </form>
    </div>
  );
}
