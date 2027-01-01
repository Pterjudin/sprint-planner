import { sql, type SQL } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at('created_at').notNull().defaultNow();
const version = () => integer('version').notNull().default(1);
const filled = (column: AnyPgColumn): SQL => sql`btrim(${column}) <> ''`;

/** One row. Every mutation locks it first, which serialises all writes. */
export const planner = pgTable(
  'planner',
  {
    id: smallint('id').primaryKey().default(1),
    timezone: text('timezone').notNull().default('Europe/London'),
    sessionCapMicros: bigint('session_cap_micros', { mode: 'number' }).notNull().default(1_000_000),
    monthCapMicros: bigint('month_cap_micros', { mode: 'number' }).notNull().default(5_000_000),
    isDemo: boolean('is_demo').notNull().default(false),
    version: version(),
  },
  (t) => [
    check('planner_one_row', sql`${t.id} = 1`),
    check('planner_caps', sql`${t.sessionCapMicros} >= 0 and ${t.monthCapMicros} >= 0`),
  ],
);

export const yearGoals = pgTable(
  'year_goals',
  {
    id: id(),
    year: smallint('year').notNull(),
    title: text('title').notNull(),
    why: text('why').notNull(),
    archivedAt: at('archived_at'),
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [check('year_goals_text', sql`${filled(t.title)} and ${filled(t.why)}`)],
);

export const quarterlyOutcomes = pgTable(
  'quarterly_outcomes',
  {
    id: id(),
    yearGoalId: uuid('year_goal_id')
      .notNull()
      .references(() => yearGoals.id),
    year: smallint('year').notNull(),
    quarter: smallint('quarter').notNull(),
    title: text('title').notNull(),
    archivedAt: at('archived_at'),
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [
    check('quarterly_outcomes_quarter', sql`${t.quarter} between 1 and 4`),
    check('quarterly_outcomes_text', filled(t.title)),
    index('quarterly_outcomes_goal').on(t.yearGoalId),
  ],
);

export const sprints = pgTable(
  'sprints',
  {
    id: id(),
    name: text('name'),
    startsOn: date('starts_on').notNull(),
    weeks: smallint('weeks').notNull().default(2),
    endsOn: date('ends_on')
      .notNull()
      .generatedAlwaysAs(sql`starts_on + weeks * 7 - 1`),
    status: text('status', { enum: ['planned', 'active', 'closed'] })
      .notNull()
      .default('planned'),
    availableMinutes: integer('available_minutes').notNull(),
    lifeAdminMinutes: integer('life_admin_minutes').notNull().default(0),
    plannedPercent: smallint('planned_percent').notNull().default(80),
    goalLimit: smallint('goal_limit').notNull().default(3),
    doingLimit: smallint('doing_limit').notNull().default(3),
    activatedAt: at('activated_at'),
    closedAt: at('closed_at'),
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [
    check('sprints_status', sql`${t.status} in ('planned', 'active', 'closed')`),
    check(
      'sprints_name',
      sql`${t.name} is null or (${filled(t.name)} and char_length(${t.name}) <= 60)`,
    ),
    check('sprints_weeks', sql`${t.weeks} between 1 and 4`),
    check(
      'sprints_limits',
      sql`${t.goalLimit} between 1 and 6 and ${t.doingLimit} between 1 and 6
        and ${t.plannedPercent} between 50 and 100 and ${t.plannedPercent} % 10 = 0`,
    ),
    check('sprints_available', sql`${t.availableMinutes} between 0 and ${t.weeks} * 7 * 1440`),
    check('sprints_life_admin', sql`${t.lifeAdminMinutes} between 0 and ${t.availableMinutes}`),
    uniqueIndex('sprints_one_active')
      .on(t.status)
      .where(sql`${t.status} = 'active'`),
    uniqueIndex('sprints_one_planned')
      .on(t.status)
      .where(sql`${t.status} = 'planned'`),
  ],
);

export const sprintGoals = pgTable(
  'sprint_goals',
  {
    id: id(),
    sprintId: uuid('sprint_id')
      .notNull()
      .references(() => sprints.id),
    outcomeId: uuid('outcome_id')
      .notNull()
      .references(() => quarterlyOutcomes.id),
    slot: smallint('slot').notNull(),
    title: text('title').notNull(),
    doneStatement: text('done_statement').notNull(),
    met: boolean('met'),
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [
    check('sprint_goals_slot', sql`${t.slot} between 1 and 6`),
    check('sprint_goals_text', sql`${filled(t.title)} and ${filled(t.doneStatement)}`),
    unique('sprint_goals_one_per_slot').on(t.sprintId, t.slot),
    unique('sprint_goals_id_sprint').on(t.id, t.sprintId),
  ],
);

export const boardColumns = pgTable(
  'board_columns',
  {
    id: id(),
    kind: text('kind', { enum: ['this_sprint', 'doing', 'custom', 'done'] }).notNull(),
    name: text('name').notNull(),
    position: integer('position').notNull(),
    archivedAt: at('archived_at'),
    version: version(),
  },
  (t) => [
    check('board_columns_kind', sql`${t.kind} in ('this_sprint', 'doing', 'custom', 'done')`),
    check('board_columns_name', sql`${filled(t.name)} and char_length(${t.name}) <= 40`),
    check('board_columns_core_kept', sql`${t.kind} = 'custom' or ${t.archivedAt} is null`),
    unique('board_columns_id_kind').on(t.id, t.kind),
    uniqueIndex('board_columns_one_core')
      .on(t.kind)
      .where(sql`${t.kind} <> 'custom'`),
    uniqueIndex('board_columns_live_name')
      .on(sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
  ],
);

export const notes = pgTable(
  'notes',
  {
    id: id(),
    title: text('title').notNull(),
    estimateMinutes: integer('estimate_minutes'),
    doneTest: text('done_test'),
    state: text('state', { enum: ['backlog', 'to_carry', 'in_sprint', 'archived'] })
      .notNull()
      .default('backlog'),
    position: integer('position').notNull().default(0),
    /** Null means the colour of the note's goal. */
    color: smallint('color'),
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [
    check('notes_color', sql`${t.color} between 1 and 6`),
    check('notes_state', sql`${t.state} in ('backlog', 'to_carry', 'in_sprint', 'archived')`),
    check('notes_title', filled(t.title)),
    check('notes_estimate', sql`${t.estimateMinutes} between 15 and 240`),
  ],
);

/** One placement of a note in a sprint. Closed placements keep a sprint's results. */
export const sprintNotes = pgTable(
  'sprint_notes',
  {
    id: id(),
    noteId: uuid('note_id')
      .notNull()
      .references(() => notes.id),
    sprintId: uuid('sprint_id')
      .notNull()
      .references(() => sprints.id),
    goalId: uuid('goal_id').notNull(),
    columnId: uuid('column_id').notNull(),
    columnKind: text('column_kind', {
      enum: ['this_sprint', 'doing', 'custom', 'done'],
    }).notNull(),
    doingSlot: smallint('doing_slot'),
    position: integer('position').notNull().default(0),
    // Copied from the note, so a later rename cannot change a closed sprint.
    title: text('title').notNull(),
    estimateMinutes: integer('estimate_minutes').notNull(),
    doneTest: text('done_test').notNull(),
    blockedReason: text('blocked_reason'),
    outcome: text('outcome', { enum: ['done', 'carried', 'returned', 'dropped', 'removed'] }),
    carryReason: text('carry_reason'),
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: 'sprint_notes_goal_in_sprint',
      columns: [t.goalId, t.sprintId],
      foreignColumns: [sprintGoals.id, sprintGoals.sprintId],
    }),
    foreignKey({
      name: 'sprint_notes_column',
      columns: [t.columnId, t.columnKind],
      foreignColumns: [boardColumns.id, boardColumns.kind],
    }),
    check('sprint_notes_estimate', sql`${t.estimateMinutes} between 15 and 240`),
    check('sprint_notes_title', filled(t.title)),
    check('sprint_notes_done_test', filled(t.doneTest)),
    check('sprint_notes_blocked', sql`${t.blockedReason} is null or ${filled(t.blockedReason)}`),
    check(
      'sprint_notes_outcome',
      sql`${t.outcome} in ('done', 'carried', 'returned', 'dropped', 'removed')`,
    ),
    check('sprint_notes_doing_slot', sql`${t.doingSlot} between 1 and 6`),
    check(
      'sprint_notes_doing_has_slot',
      sql`(${t.columnKind} = 'doing') = (${t.doingSlot} is not null)`,
    ),
    uniqueIndex('sprint_notes_one_per_doing_slot')
      .on(t.sprintId, t.doingSlot)
      .where(sql`${t.outcome} is null`),
    uniqueIndex('sprint_notes_one_open')
      .on(t.noteId)
      .where(sql`${t.outcome} is null`),
    index('sprint_notes_sprint').on(t.sprintId),
  ],
);

export const sprintReviews = pgTable(
  'sprint_reviews',
  {
    sprintId: uuid('sprint_id')
      .primaryKey()
      .references(() => sprints.id),
    slipped: text('slipped').notNull(),
    why: text('why').notNull(),
    nextChange: text('next_change').notNull(),
    createdAt: createdAt(),
  },
  (t) => [check('sprint_reviews_change', filled(t.nextChange))],
);

export const ideas = pgTable(
  'ideas',
  {
    id: id(),
    body: text('body').notNull(),
    status: text('status', { enum: ['parked', 'promoted', 'discarded'] })
      .notNull()
      .default('parked'),
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [
    check('ideas_body', filled(t.body)),
    check('ideas_status', sql`${t.status} in ('parked', 'promoted', 'discarded')`),
  ],
);

export const todos = pgTable(
  'todos',
  {
    id: id(),
    title: text('title').notNull(),
    dueOn: date('due_on'),
    doneAt: at('done_at'),
    archivedAt: at('archived_at'),
    noteId: uuid('note_id')
      .unique()
      .references(() => notes.id),
    version: version(),
    createdAt: createdAt(),
  },
  (t) => [
    check('todos_title', filled(t.title)),
    check('todos_linked_is_archived', sql`${t.noteId} is null or ${t.archivedAt} is not null`),
  ],
);

export const planningSessions = pgTable(
  'planning_sessions',
  {
    id: id(),
    status: text('status', { enum: ['open', 'committed', 'abandoned'] })
      .notNull()
      .default('open'),
    headVersion: integer('head_version').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    check('planning_sessions_status', sql`${t.status} in ('open', 'committed', 'abandoned')`),
    uniqueIndex('planning_sessions_one_open')
      .on(t.status)
      .where(sql`${t.status} = 'open'`),
  ],
);

export const draftVersions = pgTable(
  'draft_versions',
  {
    id: id(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => planningSessions.id),
    number: integer('number').notNull(),
    cause: text('cause', { enum: ['owner', 'claude'] }).notNull(),
    content: jsonb('content').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('draft_versions_number').on(t.sessionId, t.number),
    check('draft_versions_cause', sql`${t.cause} in ('owner', 'claude')`),
  ],
);

export const sprintCommits = pgTable('sprint_commits', {
  id: id(),
  sprintId: uuid('sprint_id')
    .notNull()
    .references(() => sprints.id),
  draftVersionId: uuid('draft_version_id')
    .notNull()
    .unique()
    .references(() => draftVersions.id),
  createdAt: createdAt(),
});

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: id(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => planningSessions.id),
    role: text('role', { enum: ['owner', 'claude'] }).notNull(),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('chat_messages_role', sql`${t.role} in ('owner', 'claude')`),
    check('chat_messages_length', sql`char_length(${t.body}) <= 20000`),
    index('chat_messages_session').on(t.sessionId, t.createdAt),
  ],
);

export const aiCalls = pgTable(
  'ai_calls',
  {
    id: id(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => planningSessions.id),
    model: text('model').notNull(),
    status: text('status', { enum: ['reserved', 'settled', 'unknown'] })
      .notNull()
      .default('reserved'),
    reservedMicros: bigint('reserved_micros', { mode: 'number' }).notNull(),
    actualMicros: bigint('actual_micros', { mode: 'number' }),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    price: jsonb('price').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('ai_calls_status', sql`${t.status} in ('reserved', 'settled', 'unknown')`),
    check('ai_calls_amounts', sql`${t.reservedMicros} >= 0 and ${t.actualMicros} >= 0`),
    check('ai_calls_settled', sql`(${t.status} = 'settled') = (${t.actualMicros} is not null)`),
    index('ai_calls_created').on(t.createdAt),
  ],
);

export const proposals = pgTable(
  'proposals',
  {
    id: id(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => planningSessions.id),
    aiCallId: uuid('ai_call_id')
      .notNull()
      .unique()
      .references(() => aiCalls.id),
    baseVersion: integer('base_version').notNull(),
    content: jsonb('content').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('proposals_session').on(t.sessionId)],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    key: uuid('key').primaryKey(),
    action: text('action').notNull(),
    requestHash: text('request_hash').notNull(),
    status: text('status', { enum: ['in_progress', 'complete'] }).notNull(),
    result: jsonb('result'),
    createdAt: createdAt(),
  },
  (t) => [check('idempotency_keys_status', sql`${t.status} in ('in_progress', 'complete')`)],
);

export const auditEvents = pgTable(
  'audit_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    requestId: uuid('request_id').notNull(),
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_events_entity').on(t.entity, t.entityId)],
);

export const rateLimits = pgTable('rate_limits', {
  bucket: text('bucket').primaryKey(),
  windowStart: at('window_start').notNull(),
  count: integer('count').notNull(),
});

export const authUser = pgTable('auth_user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: at('created_at').notNull().defaultNow(),
  updatedAt: at('updated_at').notNull().defaultNow(),
});

export const authSession = pgTable('auth_session', {
  id: text('id').primaryKey(),
  expiresAt: at('expires_at').notNull(),
  token: text('token').notNull().unique(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => authUser.id, { onDelete: 'cascade' }),
  createdAt: at('created_at').notNull().defaultNow(),
  updatedAt: at('updated_at').notNull().defaultNow(),
});

export const authAccount = pgTable(
  'auth_account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => authUser.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: at('access_token_expires_at'),
    refreshTokenExpiresAt: at('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [unique('auth_account_provider').on(t.providerId, t.accountId)],
);

export const authVerification = pgTable('auth_verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: at('expires_at').notNull(),
  createdAt: at('created_at').notNull().defaultNow(),
  updatedAt: at('updated_at').notNull().defaultNow(),
});

export const authRateLimit = pgTable('auth_rate_limit', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  lastRequest: bigint('last_request', { mode: 'number' }).notNull(),
});
