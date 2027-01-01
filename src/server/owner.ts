import 'server-only';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { db } from '@/db/client';
import { auth, isOwnerUser } from './auth';
import { env } from './env';
import { describeError, log } from './log';

export type Owner = { userId: string };

export const getOwner = cache(async (): Promise<Owner | null> => {
  const session = await auth().api.getSession({ headers: await headers() });
  if (!session) return null;
  const isOwner = await isOwnerUser(db(), env().OWNER_GITHUB_ID, session.user.id);
  return isOwner ? { userId: session.user.id } : null;
});

/** Every page calls this before it reads anything. */
export async function requireOwner(): Promise<Owner> {
  const owner = await getOwner();
  if (!owner) redirect('/sign-in');
  return owner;
}

/** Runs a read, and replaces any database error, whose message may hold private text. */
export async function read<T>(action: string, query: () => Promise<T>): Promise<T> {
  try {
    return await query();
  } catch (error) {
    log('error', 'read_failed', { action, ...describeError(error) });
    throw new Error('The planner could not load this.');
  }
}
