import type pg from 'pg';
import { addDays, isoWeekday, todayIn } from '../src/domain/dates';

type Query = Pick<pg.Client, 'query'>;

const GOALS = [
  {
    year: 'Run a 10 km race',
    why: 'I want more energy and something to train for',
    outcome: 'Run 5 km without stopping',
    title: 'Run 3 km without stopping',
    done: 'One 3 km run, logged, with no walking',
  },
  {
    year: 'Hold a ten-minute chat in Portuguese',
    why: 'To talk with my neighbours',
    outcome: 'Finish the beginner course',
    title: 'Introduce myself in Portuguese',
    done: 'A two-minute recording without notes',
  },
  {
    year: 'Sell ten prints',
    why: 'To share photos that only I have seen',
    outcome: 'Open a small print shop',
    title: 'List three prints for sale',
    done: 'Three listings a friend can open and buy from',
  },
];

// Goal, title, minutes, column, reason it is blocked.
const NOTES: [number, string, number, 'this_sprint' | 'doing' | 'done', string?][] = [
  [0, 'Buy running shoes', 60, 'done'],
  [0, 'Run and walk, 20 minutes', 45, 'done'],
  [1, 'Learn 40 core words', 120, 'done'],
  [2, 'Photograph three prints', 120, 'doing', 'frame arrives Monday'],
  [0, 'Run and walk, 30 minutes', 45, 'doing'],
  [0, 'Easy 2 km run', 30, 'this_sprint'],
  [1, 'Practise with a tutor', 60, 'this_sprint'],
  [2, 'Write the listing text', 75, 'this_sprint'],
  [0, 'Timed 3 km attempt', 45, 'this_sprint'],
  [1, 'Record the final take', 45, 'this_sprint'],
];

/** Fictional goals, dated so the demo always opens part-way through a sprint. */
export async function addDemoData(client: Query, now = new Date()) {
  const insert = async (sql: string, values: unknown[]) =>
    (await client.query<{ id: string }>(`${sql} returning id`, values)).rows[0]?.id;
  const today = todayIn('Europe/London', now);
  const monday = addDays(today, 1 - isoWeekday(today));
  const quarter = Math.ceil(Number(today.slice(5, 7)) / 3);
  const year = Number(today.slice(0, 4));

  const sprint = await insert(
    'insert into sprints (starts_on, available_minutes, life_admin_minutes) values ($1, 1200, 120)',
    [monday],
  );
  const goals: (string | undefined)[] = [];
  for (const [index, goal] of GOALS.entries()) {
    const yearGoal = await insert('insert into year_goals (year, title, why) values ($1, $2, $3)', [
      year,
      goal.year,
      goal.why,
    ]);
    const outcome = await insert(
      `insert into quarterly_outcomes (year_goal_id, year, quarter, title) values ($1, $2, $3, $4)`,
      [yearGoal, year, quarter, goal.outcome],
    );
    goals.push(
      await insert(
        `insert into sprint_goals (sprint_id, outcome_id, slot, title, done_statement)
         values ($1, $2, $3, $4, $5)`,
        [sprint, outcome, index + 1, goal.title, goal.done],
      ),
    );
  }

  let doing = 0;
  for (const [position, [goal, title, minutes, kind, blocked]] of NOTES.entries()) {
    const note = await insert(
      `insert into notes (title, estimate_minutes, done_test, state)
       values ($1, $2, 'It is logged', 'in_sprint')`,
      [title, minutes],
    );
    await client.query(
      `insert into sprint_notes (note_id, sprint_id, goal_id, column_id, column_kind, doing_slot,
         position, title, estimate_minutes, done_test, blocked_reason)
       select $1, $2, $3, id, kind, $4, $5, $6, $7, 'It is logged', $8
       from board_columns where kind = $9`,
      [
        note,
        sprint,
        goals[goal],
        kind === 'doing' ? ++doing : null,
        position,
        title,
        minutes,
        blocked ?? null,
        kind,
      ],
    );
  }
  await client.query(`update sprints set status = 'active', activated_at = now() where id = $1`, [
    sprint,
  ]);
  await client.query(
    `insert into notes (title) values ('Compare print paper samples'), ('Find a beginner running group')`,
  );
  await client.query(`insert into ideas (body) values ('Try a photo walk at sunrise')`);
  await client.query(
    `insert into todos (title, due_on) values ('Renew library card', $1), ('Book dentist', $2),
       ('Post birthday card', $3), ('Replace hallway bulb', null)`,
    [addDays(today, -2), today, addDays(today, 3)],
  );
}
