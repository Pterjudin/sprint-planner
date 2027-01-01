'use client';

import { CollisionPriority } from '@dnd-kit/abstract';
import {
  Accessibility,
  AutoScroller,
  PointerSensor,
  KeyboardSensor,
  StyleInjector,
  type DragDropManager,
} from '@dnd-kit/dom';
import { move } from '@dnd-kit/helpers';
import {
  DragDropProvider,
  useDroppable,
  type DragEndEvent,
  type DragOverEvent,
} from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { formatMinutes } from '@/domain/format';
import type { BoardData } from '@/server/views';
import { moveNote, returnNote } from '../actions';
import { useChanges } from '../ui/changes';
import { Glide } from './glide';
import { BoardHeader } from './header';
import { isPlaced, MoveDialog, NoteDialog, type AnyNote } from './note-dialogs';

type Order = Record<string, string[]>;
type Open = { kind: 'edit' | 'place' | 'move'; note: AnyNote } | { kind: 'new' } | null;

const TAB = 'tab:';
const orderOf = (board: BoardData): Order => ({
  backlog: board.backlog.map(({ id }) => id),
  ...Object.fromEntries(
    board.columns.map((column) => [
      column.id,
      board.notes.filter((note) => note.columnId === column.id).map(({ id }) => id),
    ]),
  ),
});
const placeOf = (order: Order, noteId: string) =>
  Object.keys(order).find((column) => order[column]?.includes(noteId));

/** The browser keeps the nonce the page first loaded with. Later ones from the server are refused. */
const pageNonce = () =>
  typeof document === 'undefined'
    ? undefined
    : document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce;

export function Board({ board, landing }: { board: BoardData; landing: boolean }) {
  const { run, online } = useChanges();
  const saved = useMemo(() => orderOf(board), [board]);
  // What the owner sees while a move is being dragged or saved.
  const [draft, setDraft] = useState<Order | null>(null);
  const [saving, setSaving] = useState<string[]>([]);
  // Saved, but the board on screen still has the old version.
  const [landed, setLanded] = useState<string[]>([]);
  const [seen, setSeen] = useState(board);
  const [open, setOpen] = useState<Open>(null);
  const [tab, setTab] = useState(
    board.columns.find(
      ({ kind }) => kind === (board.sprint.status === 'active' ? 'doing' : 'this_sprint'),
    )?.id ?? 'backlog',
  );
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const latest = useRef<Order | null>(null);
  const dragging = useRef(false);
  const held = useRef(false);
  if (seen !== board) {
    setSeen(board);
    setLanded([]);
    if (saving.length === 0) setDraft(null);
  }

  const order = draft ?? saved;
  const { doingLimit } = board.sprint;
  const notes = new Map<string, AnyNote>(
    [...board.backlog, ...board.notes].map((note) => [note.id, note]),
  );
  const columns = [{ id: 'backlog', name: 'Backlog', kind: 'backlog' as const }, ...board.columns];
  const nameOf = (columnId: string) =>
    columns.find(({ id }) => id === columnId.replace(TAB, ''))?.name ?? 'the board';
  const titleOf = (id: unknown) => notes.get(String(id))?.title ?? 'the note';

  /**
   * dnd-kit calls its handlers inside a React transition, then waits for the board to redraw. React
   * finishes no transition while a save is running, so a dropped note would hang until the reply.
   * Every event needs a redraw, even one that changes nothing.
   */
  const outsideTransition = (update: () => void) =>
    queueMicrotask(() => {
      update();
      redraw();
    });

  const show = (next: Order | null) => {
    latest.current = next;
    setDraft(next);
  };

  async function send(note: AnyNote, to: string, next: Order) {
    if (to === 'backlog' || !isPlaced(note)) {
      if (!isPlaced(note)) {
        show(null);
        if (to !== 'backlog') setOpen({ kind: 'place', note });
        return;
      }
    }
    const target = { noteId: note.id, expectedVersion: note.version };
    show(next);
    setSaving((all) => [...all, note.id]);
    const column = next[to] ?? [];
    const ok =
      to === 'backlog'
        ? await run(returnNote, target)
        : await run(moveNote, {
            ...target,
            columnId: to,
            beforeNoteId: column[column.indexOf(note.id) + 1] ?? null,
          });
    setSaving((all) => all.filter((id) => id !== note.id));
    if (ok) setLanded((all) => [...all, note.id]);
    else show(null);
  }

  const moveTo = (note: AnyNote, to: string) => {
    const without = Object.fromEntries(
      Object.entries(order).map(([column, ids]) => [column, ids.filter((id) => id !== note.id)]),
    );
    void send(note, to, { ...without, [to]: [...(without[to] ?? []), note.id] });
  };

  /** Near the top of a scrolled page, scrolling would pull a tab out from under the finger. */
  function holdPage(manager: DragDropManager, hold: boolean) {
    const scroller = manager.registry.plugins.get(AutoScroller);
    // Keyboard drags run with scrolling off. Only undo what this did.
    if (!scroller || (hold ? scroller.disabled : !held.current)) return;
    held.current = hold;
    if (hold) scroller.disable();
    else scroller.enable();
  }

  function onDragOver(event: DragOverEvent, manager: DragDropManager) {
    const target = event.operation.target;
    holdPage(manager, target !== null && String(target.id).startsWith(TAB));
    // dnd-kit can report one more target while a dropped note settles. By then the move may
    // already be refused and undone, so a late report must not redo it.
    if (dragging.current && target && !String(target.id).startsWith(TAB)) {
      latest.current = move(latest.current ?? saved, event);
    }
    outsideTransition(() => setDraft(latest.current));
    // Otherwise dnd-kit also reorders the page itself, and the screen can differ from what is saved.
    event.preventDefault();
  }

  function onDragEnd(event: DragEndEvent, manager: DragDropManager) {
    dragging.current = false;
    holdPage(manager, false);
    const { source, target } = event.operation;
    const note = source && notes.get(String(source.id));
    const dropped = event.canceled || !target ? null : String(target.id);
    const next = latest.current ?? order;
    outsideTransition(() => {
      if (!note || dropped === null) return show(null);
      if (dropped.startsWith(TAB)) {
        const to = dropped.slice(TAB.length);
        if (to === placeOf(saved, note.id)) return show(null);
        setTab(to);
        return moveTo(note, to);
      }
      const to = placeOf(next, note.id);
      if (!to || JSON.stringify(next[to]) === JSON.stringify(saved[to])) return show(null);
      void send(note, to, next);
    });
  }

  const [plugins] = useState(() => StyleInjector.configure({ nonce: pageNonce() }));
  const announcements = {
    dragstart: ({ operation }: { operation: { source: { id: unknown } | null } }) =>
      `Picked up ${titleOf(operation.source?.id)}. Use the arrow keys to move it, Space to drop it, and Escape to cancel.`,
    dragover: ({ operation }: { operation: { source: { id: unknown } | null } }) => {
      const id = String(operation.source?.id);
      const column = placeOf(latest.current ?? saved, id);
      return column ? `${titleOf(id)} is over ${nameOf(column)}.` : undefined;
    },
    dragend: (event: { operation: { source: { id: unknown } | null }; canceled: boolean }) =>
      event.canceled ? 'Move cancelled.' : `Dropped ${titleOf(event.operation.source?.id)}.`,
  };

  return (
    <>
      <BoardHeader board={board} />
      <DragDropProvider
        plugins={(defaults) => [
          ...defaults,
          plugins,
          Accessibility.configure({ announcements } as never),
        ]}
        sensors={[
          PointerSensor.configure({
            activatorElements: (source) => [source.element, source.handle],
          }),
          KeyboardSensor.configure({ offset: { x: 60, y: 40 } }),
        ]}
        onDragStart={() => {
          dragging.current = true;
          show(saved);
        }}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
      >
        <div
          role="tablist"
          aria-label="Columns"
          className="flex gap-1 overflow-x-auto rounded-lg bg-mat-deep p-1 lg:hidden"
        >
          {columns.map(({ id, name, kind }) => (
            <ColumnTab
              key={id}
              id={id}
              selected={id === tab}
              onSelect={() => setTab(id)}
              label={`${kind === 'this_sprint' ? 'Sprint' : name} ${order[id]?.length ?? 0}`}
            />
          ))}
        </div>
        <Glide
          className={`flex grow gap-4 overflow-x-auto pb-3 ${landing ? 'landing' : ''}`}
          label="Board"
          isDragging={() => dragging.current}
        >
          {columns.map(({ id, name, kind }) => {
            const ids = order[id] ?? [];
            return (
              <Column
                key={id}
                id={id}
                name={name}
                doing={kind === 'doing'}
                count={kind === 'doing' ? `${ids.length} of ${doingLimit}` : String(ids.length)}
                selected={id === tab}
              >
                <ul className="flex flex-col gap-4">
                  {ids.map((noteId, index) => {
                    const note = notes.get(noteId);
                    return (
                      note && (
                        <NoteCard
                          key={noteId}
                          note={note}
                          board={board}
                          column={id}
                          index={index}
                          disabled={!online || saving.includes(noteId) || landed.includes(noteId)}
                          onOpen={(action) => setOpen({ kind: action, note })}
                        />
                      )
                    );
                  })}
                </ul>
                {kind === 'doing' && ids.length >= doingLimit && (
                  <p className="text-sm">
                    Doing is full. Finish or move a note before starting another.
                  </p>
                )}
                {(id === 'backlog' || kind === 'this_sprint') && (
                  <button className="btn-quiet self-start" onClick={() => setOpen({ kind: 'new' })}>
                    Add a note
                  </button>
                )}
              </Column>
            );
          })}
        </Glide>
      </DragDropProvider>

      {open?.kind === 'move' && isPlaced(open.note) && (
        <MoveDialog
          board={board}
          note={open.note}
          onClose={() => setOpen(null)}
          onMove={(to) => {
            setOpen(null);
            moveTo(open.note, to);
          }}
        />
      )}
      {(open?.kind === 'edit' || open?.kind === 'place' || open?.kind === 'new') && (
        <NoteDialog
          board={board}
          note={open.kind === 'new' ? null : open.note}
          placing={open.kind === 'place'}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function ColumnTab({
  id,
  label,
  selected,
  onSelect,
}: {
  id: string;
  label: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const { ref, isDropTarget } = useDroppable({ id: TAB + id, accept: 'note' });
  return (
    <button
      ref={ref}
      role="tab"
      id={`tab-${id}`}
      aria-selected={selected}
      aria-controls={`column-${id}`}
      onClick={onSelect}
      className={`min-h-11 grow rounded-md px-2 sm:px-3 font-bold whitespace-nowrap ${
        isDropTarget ? 'bg-note-yellow text-sticky' : selected ? 'bg-paper text-ink' : ''
      }`}
    >
      {label}
    </button>
  );
}

function Column({
  id,
  name,
  count,
  doing,
  selected,
  children,
}: {
  id: string;
  name: string;
  count: string;
  doing: boolean;
  selected: boolean;
  children: ReactNode;
}) {
  const { ref, isDropTarget } = useDroppable({
    id,
    type: 'column',
    accept: 'note',
    collisionPriority: CollisionPriority.Low,
  });
  return (
    <section
      ref={ref}
      id={`column-${id}`}
      aria-label={name}
      className={`min-w-0 flex-[1_0_210px] flex-col gap-4 rounded-[10px] p-4 lg:flex ${
        selected ? 'flex' : 'hidden'
      } ${doing ? 'bg-mat-deep/80' : 'bg-mat-deep/40'} ${isDropTarget ? 'ring-2 ring-on-mat' : ''}`}
    >
      <h2 className="flex justify-between text-lg font-bold">
        <span>{name}</span>
        <span className="font-medium">{count}</span>
      </h2>
      {children}
    </section>
  );
}

function NoteCard({
  note,
  board,
  column,
  index,
  disabled,
  onOpen,
}: {
  note: AnyNote;
  board: BoardData;
  column: string;
  index: number;
  disabled: boolean;
  onOpen: (action: 'edit' | 'place' | 'move') => void;
}) {
  const placed = isPlaced(note) ? note : null;
  const goal = board.goals.find(({ id }) => id === placed?.goalId);
  const { ref, handleRef, isDragging } = useSortable({
    id: note.id,
    index,
    group: column,
    type: 'note',
    accept: 'note',
    disabled,
  });
  const time = note.estimateMinutes === null ? null : formatMinutes(note.estimateMinutes);
  return (
    <li
      ref={ref}
      className="note"
      data-note={note.id}
      data-slot={note.color ?? goal?.slot}
      data-tilt={parseInt(note.id.slice(-2), 16) % 3}
      data-dragging={isDragging}
    >
      <div className="flex items-start gap-1">
        <h3 className="min-w-0 grow">
          <button
            className="w-full pb-1 text-left leading-snug font-bold break-words"
            onClick={() => onOpen('edit')}
          >
            {note.title}
          </button>
        </h3>
        <button ref={handleRef} className="grip" aria-label={`Drag ${note.title}`}>
          <svg viewBox="0 0 10 16" width="10" height="16" aria-hidden="true" className="mx-auto">
            {[2, 8, 14].flatMap((y) =>
              [2, 8].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" />),
            )}
          </svg>
        </button>
      </div>
      {placed?.blockedReason && (
        <p className="self-start rounded-sm bg-sticky px-2 py-1 text-sm font-semibold text-white">
          Blocked: {placed.blockedReason}
        </p>
      )}
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="min-w-0">
          {placed
            ? `${goal?.title} · ${time}`
            : `${!placed && 'toCarry' in note && note.toCarry ? 'Carried over' : 'Backlog'}${time ? ` · ${time}` : ''}`}
        </span>
        <button
          className="btn-quiet"
          disabled={disabled}
          aria-label={placed ? `Move ${note.title}` : `Add ${note.title} to the sprint`}
          onClick={() => onOpen(placed ? 'move' : 'place')}
        >
          {placed ? 'Move to' : 'Add'}
        </button>
      </div>
    </li>
  );
}
