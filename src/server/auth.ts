import 'server-only';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { APIError } from 'better-auth/api';
import { and, eq } from 'drizzle-orm';
import { db, type Database } from '@/db/client';
import * as schema from '@/db/schema';
import { env, type Env } from './env';
import { log } from './log';

const DAY = 86_400;

export async function isOwnerUser(database: Database, ownerId: string | undefined, userId: string) {
  if (!ownerId) return false;
  const rows = await database
    .select({ id: schema.authAccount.id })
    .from(schema.authAccount)
    .where(
      and(
        eq(schema.authAccount.userId, userId),
        eq(schema.authAccount.providerId, 'github'),
        eq(schema.authAccount.accountId, ownerId),
      ),
    );
  return rows.length === 1;
}

export function authOptions(database: Database, config: Env) {
  const ownerId = config.OWNER_GITHUB_ID;
  const deny = (): never => {
    log('warn', 'sign_in_denied');
    throw new APIError('FORBIDDEN', { message: 'This account cannot use this planner.' });
  };
  const withoutTokens = {
    accessToken: null,
    refreshToken: null,
    idToken: null,
    accessTokenExpiresAt: null,
    refreshTokenExpiresAt: null,
  };

  return {
    appName: 'Sprint planner',
    baseURL: config.APP_URL,
    secret: config.BETTER_AUTH_SECRET,
    trustedOrigins: [config.APP_URL],
    database: drizzleAdapter(database, {
      provider: 'pg',
      transaction: true,
      schema: {
        user: schema.authUser,
        session: schema.authSession,
        account: schema.authAccount,
        verification: schema.authVerification,
        rateLimit: schema.authRateLimit,
      },
    }),
    socialProviders: {
      github: {
        clientId: config.GITHUB_CLIENT_ID,
        clientSecret: config.GITHUB_CLIENT_SECRET,
        // Runs before anything is stored, so a stranger leaves no record.
        mapProfileToUser: (profile) => (ownerId && String(profile.id) === ownerId ? {} : deny()),
      },
    },
    account: { accountLinking: { enabled: false } },
    session: { expiresIn: 30 * DAY, updateAge: DAY, cookieCache: { enabled: false } },
    rateLimit: { enabled: true, storage: 'database', window: 60, max: 60 },
    advanced: {
      useSecureCookies: config.APP_URL.startsWith('https:'),
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
    },
    telemetry: { enabled: false },
    // Library messages can include profile data, so only their level is kept.
    logger: {
      level: 'warn',
      log: (level) => log(level === 'error' ? 'error' : 'warn', 'auth_library'),
    },
    databaseHooks: {
      account: {
        create: {
          before: async (account) =>
            ownerId && account.providerId === 'github' && account.accountId === ownerId
              ? { data: { ...account, ...withoutTokens } }
              : deny(),
        },
        update: { before: async (account) => ({ data: { ...account, ...withoutTokens } }) },
      },
      session: {
        create: {
          before: async (session) => {
            if (!(await isOwnerUser(database, ownerId, session.userId))) deny();
          },
        },
      },
    },
  } satisfies BetterAuthOptions;
}

export const createAuth = (database: Database, config: Env) =>
  betterAuth(authOptions(database, config));

let instance: ReturnType<typeof createAuth> | undefined;
export const auth = () => (instance ??= createAuth(db(), env()));
