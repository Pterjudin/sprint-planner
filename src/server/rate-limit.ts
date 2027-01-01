import 'server-only';
import { sql } from 'drizzle-orm';
import type { Database } from '@/db/client';
import { rateLimits } from '@/db/schema';

/** Fixed window, counted in the database because functions share no memory. */
export async function withinRateLimit(
  database: Database,
  bucket: string,
  { max, seconds }: { max: number; seconds: number },
): Promise<boolean> {
  const expired = sql`${rateLimits.windowStart} <= now() - make_interval(secs => ${seconds})`;
  const [row] = await database
    .insert(rateLimits)
    .values({ bucket, windowStart: sql`now()`, count: 1 })
    .onConflictDoUpdate({
      target: rateLimits.bucket,
      set: {
        count: sql`case when ${expired} then 1 else ${rateLimits.count} + 1 end`,
        windowStart: sql`case when ${expired} then now() else ${rateLimits.windowStart} end`,
      },
    })
    .returning({ count: rateLimits.count });
  return row !== undefined && row.count <= max;
}
