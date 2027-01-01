import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from '@/db/client';
import { writeExport } from '@/server/export';
import { describeError, log } from '@/server/log';
import { authorize } from '@/server/owner-action';
import { withinRateLimit } from '@/server/rate-limit';

export const maxDuration = 120;

const problem = (message: string, status: number) =>
  Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });

/** POST, so that the same origin check as every change protects it. */
export async function POST(): Promise<Response> {
  const requestId = randomUUID();
  const action = 'export';
  const fail = (error: unknown) =>
    log('error', 'action_failed', { requestId, action, ...describeError(error) });
  try {
    const allowed = await authorize({ action, requestId, key: requestId, input: {} }, z.object({}));
    if (!allowed.ok) {
      const { code, message } = allowed.error;
      return problem(message, code === 'forbidden' ? 403 : 429);
    }
    const bucket = `export:${allowed.owner.userId}`;
    if (!(await withinRateLimit(db(), bucket, { max: 5, seconds: 60 }))) {
      return problem('Too many downloads at once. Wait a minute and try again.', 429);
    }
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    const encoder = new TextEncoder();
    void writeExport(db(), (text) => writer.write(encoder.encode(text)))
      .then(async () => {
        await writer.close();
        log('info', 'exported', { requestId, action });
      })
      .catch(async (error: unknown) => {
        fail(error);
        // Breaks the download, so a part of the file never looks like all of it.
        await writer.abort().catch(fail);
      });
    return new Response(readable, {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    fail(error);
    return problem('The export did not start. Try again in a moment.', 500);
  }
}
