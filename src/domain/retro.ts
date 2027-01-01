import type { Draft } from './draft';

type Planned = { noteId: string; title: string; minutes: number };
type Placed = Planned & { outcome: string | null };

export type RetroNote = {
  noteId: string;
  title: string;
  /** Null when the note joined after the plan was committed. */
  plannedMinutes: number | null;
  minutes: number;
  outcome: string | null;
};

/** The notes in a committed draft. A later commit to the same sprint adds to the plan. */
export const plannedNotes = (drafts: readonly Pick<Draft, 'items'>[]): Planned[] =>
  drafts.flatMap(({ items }) =>
    items.flatMap((item) =>
      item.kind === 'note' && item.status === 'accepted'
        ? [{ noteId: item.noteId ?? item.id, title: item.title, minutes: item.estimateMinutes }]
        : [],
    ),
  );

/** `placed` is oldest first. A note that left and came back counts once, as it ended. */
export function comparePlan(planned: readonly Planned[], placed: readonly Placed[]) {
  const plan = new Map(planned.map((note) => [note.noteId, note]));
  const last = new Map(placed.map((note) => [note.noteId, note]));
  const notes = [...last.values()].map(({ noteId, title, minutes, outcome }): RetroNote => ({
    noteId,
    title,
    plannedMinutes: plan.get(noteId)?.minutes ?? null,
    minutes,
    outcome,
  }));
  const total = (rows: readonly { minutes: number }[]) => ({
    notes: rows.length,
    minutes: rows.reduce((sum, { minutes }) => sum + minutes, 0),
  });
  return {
    notes,
    planned: total([...plan.values()]),
    finished: total(notes.filter(({ outcome }) => outcome === 'done')),
  };
}
