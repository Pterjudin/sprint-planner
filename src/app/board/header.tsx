'use client';

import Link from 'next/link';
import { useState } from 'react';
import { capacityLimit } from '@/domain/capacity';
import { formatDay, formatMinutes, formatSprint } from '@/domain/format';
import type { BoardData, BoardGoal } from '@/server/views';
import { startSprint } from '../actions';
import { useChanges } from '../ui/changes';
import { ColumnsDialog, GoalDialog, SprintDialog } from './sprint-dialogs';

export function BoardHeader({ board }: { board: BoardData }) {
  const { run, busy } = useChanges();
  const { sprint, goals } = board;
  const [open, setOpen] = useState<'sprint' | 'columns' | null>(null);
  const [goal, setGoal] = useState<BoardGoal | null>(null);
  const [met, setMet] = useState<string | null>(null);
  const active = sprint.status === 'active';
  const limit = capacityLimit(sprint);
  const free = limit - sprint.plannedMinutes;
  const heading = !active
    ? 'Planned sprint'
    : sprint.overdue
      ? 'Time to close'
      : `Day ${sprint.day} of ${sprint.weeks * 7}`;

  return (
    <header className="flex flex-wrap items-start gap-x-10 gap-y-5">
      <div>
        <h1 className="text-3xl leading-tight font-extrabold lg:text-[34px]">{heading}</h1>
        {sprint.name && <p className="max-w-80 font-bold break-words">{sprint.name}</p>}
        <p>{formatSprint(sprint)}</p>
        {board.otherSprint && (
          <Link
            className="inline-flex min-h-11 items-center underline underline-offset-4"
            href={board.otherSprint === 'next' ? '/?sprint=next' : '/'}
          >
            {board.otherSprint === 'next' ? 'See the next sprint' : 'Back to the current sprint'}
          </Link>
        )}
      </div>
      <ul aria-label="Sprint goals" className="flex flex-[1_1_260px] flex-col">
        {goals.map((item) => (
          <li key={item.id}>
            <button
              className="flex min-h-8 items-center gap-2.5 text-left"
              onClick={() => setGoal(item)}
            >
              <span aria-hidden="true" className="swatch" data-slot={item.slot} />
              <span>
                {item.title}
                {item.met && <strong> (met)</strong>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="flex max-w-96 min-w-0 flex-[1_1_260px] flex-col gap-1">
        <div className="flex justify-between gap-3">
          <strong>{formatMinutes(sprint.plannedMinutes)} planned</strong>
          <span>{formatMinutes(free)} free</span>
        </div>
        <svg
          role="img"
          aria-label={`${formatMinutes(sprint.plannedMinutes)} planned of a ${formatMinutes(limit)} limit`}
          className="h-3.5 w-full rounded-[3px] border border-on-mat/40 bg-mat-deep"
        >
          <rect
            className="fill-meter"
            height="100%"
            width={`${limit === 0 ? 0 : (sprint.plannedMinutes / limit) * 100}%`}
          />
        </svg>
        <div className="flex flex-wrap gap-x-5">
          <button className="btn-quiet" onClick={() => setOpen('sprint')}>
            Edit sprint
          </button>
          <button className="btn-quiet" onClick={() => setOpen('columns')}>
            Edit columns
          </button>
          {active && !sprint.overdue && (
            <Link className="btn-quiet inline-flex items-center" href="/close">
              Close sprint
            </Link>
          )}
        </div>
      </div>
      {!active && (
        <div className="flex flex-col gap-1">
          <button
            className="btn bg-note-yellow text-sticky"
            disabled={busy || sprint.day < 1}
            onClick={() =>
              void run(startSprint, { sprintId: sprint.id, expectedVersion: sprint.version })
            }
          >
            Start sprint
          </button>
          {sprint.day < 1 && <p className="text-sm">From {formatDay(sprint.startsOn)}</p>}
        </div>
      )}
      {sprint.overdue && (
        <div className="flex basis-full flex-wrap items-center justify-between gap-3 rounded-md bg-paper px-4 py-3 text-ink">
          <p>This sprint ended on {formatDay(sprint.endsOn)}. It stays open until you close it.</p>
          <Link className="btn-main flex items-center" href="/close">
            Close sprint
          </Link>
        </div>
      )}

      {open === 'sprint' && <SprintDialog board={board} onClose={() => setOpen(null)} />}
      {open === 'columns' && <ColumnsDialog board={board} onClose={() => setOpen(null)} />}
      {goal && (
        <GoalDialog
          goal={goal}
          active={active}
          onMet={() => setMet(goal.title)}
          onClose={() => setGoal(null)}
        />
      )}
      {met && (
        <div className="fixed inset-0 z-20 flex items-center justify-center overflow-hidden bg-mat-deep/85 p-6">
          <div aria-hidden="true">
            {Array.from({ length: 12 }, (_, index) => (
              <span key={index} className="scrap swatch" data-slot={(index % 6) + 1} />
            ))}
          </div>
          <div className="paper flex max-w-md flex-col items-start gap-4">
            <div role="status">
              <h2 className="text-2xl font-extrabold">Goal met: {met}</h2>
            </div>
            <button className="btn-main" autoFocus onClick={() => setMet(null)}>
              Back to the board
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
