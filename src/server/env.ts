import 'server-only';
import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    APP_URL: z.url({ protocol: /^https?$/ }).transform((url) => new URL(url).origin),
    BETTER_AUTH_SECRET: z.string().min(32),
    GITHUB_CLIENT_ID: z.string().min(1),
    GITHUB_CLIENT_SECRET: z.string().min(1),
    OWNER_GITHUB_ID: z
      .string()
      .regex(/^\d+$/, 'must be the numeric GitHub user ID, not the username')
      .optional(),
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    ANTHROPIC_MODEL: z.string().min(1).default('claude-sonnet-5-6'),
    VERCEL: z.string().optional(),
  })
  .superRefine((value, context) => {
    const { protocol, hostname } = new URL(value.APP_URL);
    const local = hostname === 'localhost' || hostname === '127.0.0.1';
    if (protocol !== 'https:' && !local) {
      context.addIssue({ code: 'custom', path: ['APP_URL'], message: 'must use https' });
    }
    if (process.env.APP_BUILD === 'demo' && (!local || value.VERCEL)) {
      context.addIssue({
        code: 'custom',
        path: ['APP_URL'],
        message: 'the demo build only runs on localhost',
      });
    }
  });

export type Env = z.output<typeof schema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const filled = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const parsed = schema.safeParse(filled);
  if (parsed.success) return parsed.data;
  // Names and rules only. Values may be secrets.
  const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new Error(`Invalid environment variables:\n${problems.join('\n')}`);
}

let cached: Env | undefined;
export const env = () => (cached ??= parseEnv(process.env));
