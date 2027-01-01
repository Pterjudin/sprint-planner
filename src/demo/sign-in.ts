import 'server-only';
import { betterAuth } from 'better-auth';
import { createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { eq } from 'drizzle-orm';
import { db } from '@/db/client';
import { authAccount, planner } from '@/db/schema';
import { authOptions } from '@/server/auth';
import { env } from '@/server/env';

const demoLogin = (ownerId: string) => ({
  id: 'demo-login',
  endpoints: {
    signInDemo: createAuthEndpoint('/demo/sign-in', { method: 'POST' }, async (context) => {
      const { internalAdapter } = context.context;
      const [account] = await db()
        .select({ userId: authAccount.userId })
        .from(authAccount)
        .where(eq(authAccount.accountId, ownerId));
      const user = account && (await internalAdapter.findUserById(account.userId));
      if (!user) throw new Error('Run the demo seed first.');
      const session = await internalAdapter.createSession(user.id);
      await setSessionCookie(context, { session, user });
      return context.json({ ok: true });
    }),
  },
});

export async function signInToDemo(request: Request): Promise<Response> {
  const config = env();
  const [settings] = await db().select({ isDemo: planner.isDemo }).from(planner);
  const allowed =
    process.env.APP_BUILD === 'demo' &&
    !config.VERCEL &&
    settings?.isDemo === true &&
    config.OWNER_GITHUB_ID !== undefined &&
    request.headers.get('origin') === config.APP_URL;
  if (!allowed || !config.OWNER_GITHUB_ID) return new Response('Not found', { status: 404 });

  const demo = betterAuth({
    ...authOptions(db(), config),
    plugins: [demoLogin(config.OWNER_GITHUB_ID)],
  });
  const signedIn = await demo.api.signInDemo({ headers: request.headers, asResponse: true });
  const headers = new Headers({ location: '/' });
  for (const cookie of signedIn.headers.getSetCookie()) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}
