import 'server-only';
import { asc, desc, eq, inArray, isNotNull, isNull, and } from 'drizzle-orm';
import { db, type Transaction } from '@/db/client';
import {
  boardColumns,
  draftVersions,
  ideas,
  notes,
  planner,
  planningSessions,
  quarterlyOutcomes,
  sprintCommits,
  sprintGoals,
  sprintNotes,
  sprintReviews,
  sprints,
  todos,
  yearGoals,
} from '@/db/schema';
import { daysBetween, sprintEnd, todayIn, type IsoDate } from '@/domain/dates';
import { comparePlan, plannedNotes } from '@/domain/retro';
import { isOverdueForClosing } from '@/domain/sprint';
import { sortTodos } from '@/domain/todos';
import { datesOf, plannedMinutes } from './board';
import { hasYearGoal, isAnswering, loadChat, loadSpending } from './brainstorm';
import { claudeSetup } from './claude';
import { openPlacements } from './close';
import { present } from './mutate';
import { read } from './owner';
import { draftContent, loadDraft, loadDraftContext, settingsOf } from './planning';

/** One snapshot, so a page never mixes two states of the board. */
const snapshot = <T>(
  action: string,
  query: (tx: Transaction, today: IsoDate, timezone: string) => Promise<T>,
) =>
  read(action, () =>
    db().transaction(
      async (tx) => {
        const [settings] = await tx.select({ timezone: planner.timezone }).from(planner);
        if (!settings) throw new Error('The planner row is missing.');
        return query(tx, todayIn(settings.timezone, new Date()), settings.timezone);
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    ),
  );

async function loadTodos(tx: Transaction, today: IsoDate) {
  const columns = {
    id: todos.id,
    title: todos.title,
    dueOn: todos.dueOn,
    version: todos.version,
  };
  const open = await tx
    .select(columns)
    .from(todos)
    .where(and(isNull(todos.archivedAt), isNull(todos.doneAt)))
    .orderBy(asc(todos.createdAt));
  const done = await tx
    .select(columns)
    .from(todos)
    .where(and(isNull(todos.archivedAt), isNotNull(todos.doneAt)))
    .orderBy(desc(todos.doneAt))
    .limit(20);
  const typed = (rows: typeof open) =>
    rows.map((row) => ({ ...row, dueOn: row.dueOn as IsoDate | null }));
  return { open: sortTodos(typed(open), today), done: typed(done) };
}

const looseNotes = (tx: Transaction) =>
  tx
    .select({
      id: notes.id,
      version: notes.version,
      title: notes.title,
      estimateMinutes: notes.estimateMinutes,
      doneTest: notes.doneTest,
      color: notes.color,
      toCarry: eq(notes.state, 'to_carry').mapWith(Boolean),
    })
    .from(notes)
    .where(inArray(notes.state, ['backlog', 'to_carry']))
    .orderBy(asc(notes.createdAt));

export const loadBoard = (which: 'current' | 'next') =>
  snapshot('board', async (tx, today) => {
    const open = await tx
      .select()
      .from(sprints)
      .where(inArray(sprints.status, ['planned', 'active']));
    const active = open.find((sprint) => sprint.status === 'active');
    const planned = open.find((sprint) => sprint.status === 'planned');
    const sprint = which === 'next' ? planned : (active ?? planned);
    const todoLists = await loadTodos(tx, today);
    if (!sprint) {
      const hasPast = (await tx.$count(sprints)) > 0;
      const planning = (await tx.$count(planningSessions, eq(planningSessions.status, 'open'))) > 0;
      return { today, todos: todoLists, board: null, hasPast, planning };
    }

    const dates = datesOf(sprint);
    return {
      today,
      todos: todoLists,
      hasPast: false,
      planning: false,
      board: {
        sprint: {
          id: sprint.id,
          version: sprint.version,
          status: sprint.status as 'planned' | 'active',
          ...settingsOf(sprint),
          endsOn: sprintEnd(dates),
          day: daysBetween(dates.startsOn, today) + 1,
          overdue: isOverdueForClosing(sprint.status, dates, today),
          plannedMinutes: await plannedMinutes(tx, sprint.id),
        },
        otherSprint: active && planned ? (sprint === active ? 'next' : 'current') : null,
        goals: await tx
          .select({
            id: sprintGoals.id,
            version: sprintGoals.version,
            slot: sprintGoals.slot,
            title: sprintGoals.title,
            doneStatement: sprintGoals.doneStatement,
            met: sprintGoals.met,
            outcome: quarterlyOutcomes.title,
          })
          .from(sprintGoals)
          .innerJoin(quarterlyOutcomes, eq(quarterlyOutcomes.id, sprintGoals.outcomeId))
          .where(eq(sprintGoals.sprintId, sprint.id))
          .orderBy(asc(sprintGoals.slot)),
        columns: await tx
          .select({
            id: boardColumns.id,
            version: boardColumns.version,
            kind: boardColumns.kind,
            name: boardColumns.name,
          })
          .from(boardColumns)
          .where(isNull(boardColumns.archivedAt))
          .orderBy(asc(boardColumns.position)),
        notes: await tx
          .select({
            id: notes.id,
            version: notes.version,
            title: sprintNotes.title,
            estimateMinutes: sprintNotes.estimateMinutes,
            doneTest: sprintNotes.doneTest,
            color: notes.color,
            goalId: sprintNotes.goalId,
            columnId: sprintNotes.columnId,
            blockedReason: sprintNotes.blockedReason,
          })
          .from(sprintNotes)
          .innerJoin(notes, eq(notes.id, sprintNotes.noteId))
          .where(and(eq(sprintNotes.sprintId, sprint.id), isNull(sprintNotes.outcome)))
          .orderBy(asc(sprintNotes.position), asc(sprintNotes.createdAt)),
        backlog: await looseNotes(tx),
      },
    };
  });

export type BoardPage = Awaited<ReturnType<typeof loadBoard>>;
export type BoardData = NonNullable<BoardPage['board']>;
export type TodoLists = BoardPage['todos'];
export type BoardGoal = BoardData['goals'][number];
export type PlacedNote = BoardData['notes'][number];
export type LooseNote = BoardData['backlog'][number];

async function loadBrainstorm(tx: Transaction, sessionId: string, timezone: string) {
  const setup = await claudeSetup();
  const [caps] = await tx
    .select({ session: planner.sessionCapMicros, month: planner.monthCapMicros })
    .from(planner);
  const messages = await loadChat(tx, sessionId);
  return {
    setup: { state: setup.state, model: setup.model, demo: setup.state === 'ready' && setup.demo },
    messages,
    answering: messages.at(-1)?.role === 'owner' && (await isAnswering(tx, sessionId)),
    spent: await loadSpending(tx, sessionId, timezone),
    caps: present(caps),
  };
}

export const loadPlan = () =>
  snapshot('plan', async (tx, today, timezone) => {
    const [session] = await tx
      .select()
      .from(planningSessions)
      .where(eq(planningSessions.status, 'open'));
    const [planned] = await tx.select().from(sprints).where(eq(sprints.status, 'planned'));
    const context = await loadDraftContext(tx, timezone, new Date());
    const draft = session && (await loadDraft(tx, session.id, session.headVersion)).draft;
    return {
      today,
      first: !session && (await tx.$count(sprints)) === 0,
      session: session && draft ? { id: session.id, version: session.headVersion, draft } : null,
      brainstorm:
        session && draft
          ? {
              ...(await loadBrainstorm(tx, session.id, timezone)),
              hasYearGoal: hasYearGoal(draft, context),
            }
          : null,
      context,
      planned: planned
        ? {
            ...datesOf(planned),
            goals: await tx
              .select({ id: sprintGoals.id, title: sprintGoals.title })
              .from(sprintGoals)
              .where(eq(sprintGoals.sprintId, planned.id))
              .orderBy(asc(sprintGoals.slot)),
          }
        : null,
      yearGoals: await tx
        .select({
          id: yearGoals.id,
          version: yearGoals.version,
          title: yearGoals.title,
          why: yearGoals.why,
          year: yearGoals.year,
        })
        .from(yearGoals)
        .where(isNull(yearGoals.archivedAt))
        .orderBy(asc(yearGoals.year), asc(yearGoals.createdAt)),
      outcomes: await tx
        .select({
          id: quarterlyOutcomes.id,
          version: quarterlyOutcomes.version,
          yearGoalId: quarterlyOutcomes.yearGoalId,
          title: quarterlyOutcomes.title,
          year: quarterlyOutcomes.year,
          quarter: quarterlyOutcomes.quarter,
        })
        .from(quarterlyOutcomes)
        .where(isNull(quarterlyOutcomes.archivedAt))
        .orderBy(asc(quarterlyOutcomes.year), asc(quarterlyOutcomes.quarter)),
      ideas: await tx
        .select({ id: ideas.id, version: ideas.version, body: ideas.body })
        .from(ideas)
        .where(eq(ideas.status, 'parked'))
        .orderBy(asc(ideas.createdAt)),
      backlog: await looseNotes(tx),
      lastChange: (
        await tx
          .select({ text: sprintReviews.nextChange })
          .from(sprintReviews)
          .innerJoin(sprints, eq(sprints.id, sprintReviews.sprintId))
          .orderBy(desc(sprints.startsOn))
          .limit(1)
      )[0]?.text,
    };
  });

export type PlanPage = Awaited<ReturnType<typeof loadPlan>>;

export const loadClose = () =>
  snapshot('close', async (tx, today) => {
    const [sprint] = await tx.select().from(sprints).where(eq(sprints.status, 'active'));
    if (!sprint) return null;
    const dates = datesOf(sprint);
    const placed = await openPlacements(tx, sprint.id);
    return {
      sprint: {
        id: sprint.id,
        version: sprint.version,
        name: sprint.name,
        ...dates,
        endsOn: sprintEnd(dates),
        daysLeft: daysBetween(today, sprintEnd(dates)),
      },
      goals: await tx
        .select({
          id: sprintGoals.id,
          version: sprintGoals.version,
          slot: sprintGoals.slot,
          title: sprintGoals.title,
          doneStatement: sprintGoals.doneStatement,
          met: sprintGoals.met,
        })
        .from(sprintGoals)
        .where(eq(sprintGoals.sprintId, sprint.id))
        .orderBy(asc(sprintGoals.slot)),
      notes: placed.map(({ note, placement, done, timesCarried }) => ({
        id: note.id,
        version: note.version,
        title: placement.title,
        minutes: placement.estimateMinutes,
        blockedReason: placement.blockedReason,
        goalId: placement.goalId,
        done,
        timesCarried,
      })),
    };
  });

export type ClosePage = NonNullable<Awaited<ReturnType<typeof loadClose>>>;

export const loadPast = () =>
  snapshot('past', async (tx) => {
    const closed = await tx
      .select({ sprint: sprints, review: sprintReviews })
      .from(sprints)
      .innerJoin(sprintReviews, eq(sprintReviews.sprintId, sprints.id))
      .where(eq(sprints.status, 'closed'))
      .orderBy(desc(sprints.startsOn));
    const sprintIds = closed.map(({ sprint }) => sprint.id);
    const goals = await tx
      .select()
      .from(sprintGoals)
      .where(inArray(sprintGoals.sprintId, sprintIds))
      .orderBy(asc(sprintGoals.slot));
    const placed = await tx
      .select({
        sprintId: sprintNotes.sprintId,
        noteId: sprintNotes.noteId,
        title: sprintNotes.title,
        minutes: sprintNotes.estimateMinutes,
        outcome: sprintNotes.outcome,
        carryReason: sprintNotes.carryReason,
      })
      .from(sprintNotes)
      .where(inArray(sprintNotes.sprintId, sprintIds))
      .orderBy(asc(sprintNotes.createdAt));
    const commits = await tx
      .select({ sprintId: sprintCommits.sprintId, content: draftVersions.content })
      .from(sprintCommits)
      .innerJoin(draftVersions, eq(draftVersions.id, sprintCommits.draftVersionId))
      .where(inArray(sprintCommits.sprintId, sprintIds))
      .orderBy(asc(sprintCommits.createdAt));

    return closed.map(({ sprint, review }) => {
      const mine = <T extends { sprintId: string }>(rows: T[]) =>
        rows.filter(({ sprintId }) => sprintId === sprint.id);
      const drafts = mine(commits).map(({ content }) => draftContent.parse(content));
      const { notes: results, planned, finished } = comparePlan(plannedNotes(drafts), mine(placed));
      return {
        id: sprint.id,
        name: sprint.name,
        ...datesOf(sprint),
        planned: drafts.length > 0 ? planned : null,
        finished,
        goals: mine(goals).map(({ id, slot, title, met }) => ({ id, slot, title, met })),
        notes: results.map((note) => ({
          ...note,
          carryReason:
            mine(placed).findLast(({ noteId }) => noteId === note.noteId)?.carryReason ?? null,
        })),
        review: { slipped: review.slipped, why: review.why, nextChange: review.nextChange },
      };
    });
  });

export type PastSprint = Awaited<ReturnType<typeof loadPast>>[number];
