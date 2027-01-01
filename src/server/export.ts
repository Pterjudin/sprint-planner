import 'server-only';
import { sql } from 'drizzle-orm';
import type { Database } from '@/db/client';

/** Parents come before children, so the file also reads well from top to bottom. */
export const EXPORTED = [
  'planner',
  'year_goals',
  'quarterly_outcomes',
  'sprints',
  'sprint_goals',
  'board_columns',
  'notes',
  'sprint_notes',
  'sprint_reviews',
  'ideas',
  'todos',
  'planning_sessions',
  'draft_versions',
  'sprint_commits',
  'chat_messages',
  'ai_calls',
  'proposals',
  'audit_events',
];
/** Sign-in data and bookkeeping, not the owner's work. */
export const NOT_EXPORTED = [
  'auth_user',
  'auth_session',
  'auth_account',
  'auth_verification',
  'auth_rate_limit',
  'rate_limits',
  'idempotency_keys',
];
const BATCH = 200;

/** Writes one JSON document from one snapshot, in pieces, because history has no size limit. */
export async function writeExport(
  database: Database,
  write: (text: string) => Promise<void>,
  now = new Date(),
) {
  await database.transaction(
    async (tx) => {
      await write(
        `{"format":"sprint-planner-export","version":1,"exportedAt":${JSON.stringify(now)},"tables":{`,
      );
      for (const [index, table] of EXPORTED.entries()) {
        await write(`${index === 0 ? '' : ','}\n${JSON.stringify(table)}:[`);
        const name = sql.identifier(table);
        await tx.execute(
          sql`declare rows_to_export no scroll cursor for select to_jsonb(t)::text as row from ${name} t`,
        );
        for (let first = true; ; first = false) {
          const { rows } = await tx.execute<{ row: string }>(
            sql`fetch ${sql.raw(String(BATCH))} from rows_to_export`,
          );
          if (rows.length === 0) break;
          await write(`${first ? '' : ','}\n${rows.map(({ row }) => row).join(',\n')}`);
        }
        await tx.execute(sql`close rows_to_export`);
        await write(']');
      }
      await write('}}\n');
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
