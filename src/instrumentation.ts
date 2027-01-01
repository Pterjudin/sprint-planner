export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { env } = await import('@/server/env');
    const { log } = await import('@/server/log');
    const config = env();
    if (!config.OWNER_GITHUB_ID) log('warn', 'owner_not_set_everyone_denied');
  }
}
