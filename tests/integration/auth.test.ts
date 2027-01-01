import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAuth, isOwnerUser } from '@/server/auth';
import { parseEnv } from '@/server/env';
import { createTestDatabase, type TestDatabase } from './setup';

const ORIGIN = 'http://localhost:3000';
const OWNER = '1001';
let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterAll(() => t.drop());
afterEach(async () => {
  vi.unstubAllGlobals();
  await t.owner.query('truncate auth_user, auth_verification, auth_rate_limit cascade');
});

const config = (ownerId?: string) =>
  parseEnv({
    DATABASE_URL: t.appUrl,
    APP_URL: ORIGIN,
    BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-chars',
    GITHUB_CLIENT_ID: 'client',
    GITHUB_CLIENT_SECRET: 'secret',
    OWNER_GITHUB_ID: ownerId,
  });

function stubGitHub(profile: { id: number; login: string }) {
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes('/login/oauth/access_token')) {
      return Response.json({ access_token: 'CANARY-token', token_type: 'bearer', scope: 'user' });
    }
    if (url.endsWith('/user/emails')) {
      return Response.json([{ email: 'owner@example.com', primary: true, verified: true }]);
    }
    if (url.endsWith('/user')) {
      return Response.json({
        ...profile,
        name: 'Name',
        email: 'owner@example.com',
        avatar_url: '',
      });
    }
    throw new Error(`Unexpected request to ${new URL(url).host}`);
  });
}

const cookiesFrom = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');

/** The whole OAuth flow through the real handler. Only GitHub is replaced. */
async function signIn(profile: { id: number; login: string }, ownerId?: string) {
  stubGitHub(profile);
  const auth = createAuth(t.app, config(ownerId));
  const start = await auth.handler(
    new Request(`${ORIGIN}/api/auth/sign-in/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ provider: 'github', callbackURL: '/' }),
    }),
  );
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get('state');
  const callback = await auth.handler(
    new Request(`${ORIGIN}/api/auth/callback/github?code=abc&state=${state}`, {
      headers: { cookie: cookiesFrom(start) },
    }),
  );
  const session = await auth.api.getSession({
    headers: new Headers({ cookie: cookiesFrom(callback) }),
  });
  const { rows } = await t.owner.query<{ users: number; sessions: number }>(
    `select (select count(*) from auth_user)::int as users,
            (select count(*) from auth_session)::int as sessions`,
  );
  return { session, callback, ...rows[0]! };
}

describe('GitHub sign-in', () => {
  it('lets the owner in, matched by numeric id, and stores no GitHub token', async () => {
    const result = await signIn({ id: 1001, login: 'owner' }, OWNER);
    expect(result).toMatchObject({ users: 1, sessions: 1 });
    expect(await isOwnerUser(t.app, OWNER, result.session!.user.id)).toBe(true);
    const { rows } = await t.owner.query('select to_jsonb(a) as row from auth_account a');
    expect(JSON.stringify(rows)).not.toContain('CANARY');
  });

  it('still works after the owner renames their GitHub account', async () => {
    await signIn({ id: 1001, login: 'owner' }, OWNER);
    const renamed = await signIn({ id: 1001, login: 'new-name' }, OWNER);
    expect(renamed.session).not.toBeNull();
    expect(renamed.users).toBe(1);
    const { rows } = await t.owner.query('select to_jsonb(a) as row from auth_account a');
    expect(JSON.stringify(rows)).not.toContain('CANARY');
  });

  it.each([
    ['a stranger', { id: 2002, login: 'stranger' }, OWNER],
    ["a stranger using the owner's old username", { id: 2002, login: 'owner' }, OWNER],
    ['everyone when no owner is set', { id: 1001, login: 'owner' }, undefined],
  ])('denies %s and stores nothing', async (_, profile, ownerId) => {
    expect(await signIn(profile, ownerId)).toMatchObject({ session: null, users: 0, sessions: 0 });
  });

  it('stops trusting an existing session when the owner id changes', async () => {
    const { session } = await signIn({ id: 1001, login: 'owner' }, OWNER);
    expect(await isOwnerUser(t.app, '3003', session!.user.id)).toBe(false);
    expect(await isOwnerUser(t.app, undefined, session!.user.id)).toBe(false);
  });

  it('marks cookies HttpOnly, SameSite and, on https, Secure', async () => {
    const { callback } = await signIn({ id: 1001, login: 'owner' }, OWNER);
    const cookie = callback.headers.getSetCookie().find((c) => c.includes('session_token'))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    const secure = createAuth(t.app, { ...config(OWNER), APP_URL: 'https://planner.example' });
    const context = await secure.$context;
    expect(context.authCookies.sessionToken.attributes.secure).toBe(true);
  });

  it('has no email and password route', async () => {
    const auth = createAuth(t.app, config(OWNER));
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ email: 'a@example.com', password: 'password123', name: 'A' }),
      }),
    );
    expect(response.ok).toBe(false);
    expect(await t.app.$count((await import('@/db/schema')).authUser)).toBe(0);
  });
});
