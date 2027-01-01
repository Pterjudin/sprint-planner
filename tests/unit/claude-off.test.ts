import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Chat } from '@/app/plan/chat';
import type { PlanPage } from '@/server/views';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock('@/app/ui/changes', () => ({ useChanges: () => ({ online: true }) }));

const KEY = 'canary-key';
async function setup(extra: Record<string, string>) {
  vi.resetModules();
  const required = {
    DATABASE_URL: 'postgres://localhost/none',
    APP_URL: 'http://localhost:3000',
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    GITHUB_CLIENT_ID: 'x',
    GITHUB_CLIENT_SECRET: 'x',
    ANTHROPIC_API_KEY: '',
    ANTHROPIC_MODEL: '',
  };
  for (const [name, value] of Object.entries({ ...required, ...extra })) vi.stubEnv(name, value);
  return (await import('@/server/claude')).claudeSetup();
}
afterEach(() => void vi.unstubAllEnvs());

function screen(state: 'ready' | 'no_key' | 'no_price') {
  const brainstorm: NonNullable<PlanPage['brainstorm']> = {
    setup: { state, model: 'claude-new', demo: false },
    messages: [{ id: '1', role: 'claude', body: 'An earlier answer' }],
    answering: false,
    spent: { session: 0, month: 0 },
    caps: { session: 1_000_000, month: 5_000_000 },
    hasYearGoal: true,
  };
  const session = { id: '1', version: 1 } as NonNullable<PlanPage['session']>;
  return renderToStaticMarkup(
    createElement(Chat, { brainstorm, session, onWriteGoal: () => undefined }),
  );
}

describe('when Claude cannot be used', () => {
  it('is off without a key, and explains it', async () => {
    expect(await setup({})).toEqual({ state: 'no_key', model: 'claude-sonnet-5-6' });
    expect(screen('no_key')).toContain('has no Anthropic API key');
    expect(screen('no_key')).toContain('An earlier answer');
    expect(screen('no_key')).not.toContain('<form');
  });

  it('is off for a model without a known price, and explains it', async () => {
    expect(await setup({ ANTHROPIC_API_KEY: KEY, ANTHROPIC_MODEL: 'claude-new' })).toEqual({
      state: 'no_price',
      model: 'claude-new',
    });
    expect(screen('no_price')).toContain('does not know the price of claude-new');
    expect(screen('no_price')).not.toContain('<form');
  });

  it('is on with a key and a known price, and keeps the key to itself', async () => {
    const ready = await setup({ ANTHROPIC_API_KEY: KEY });
    expect(ready).toMatchObject({ state: 'ready', demo: false });
    expect(JSON.stringify(ready)).not.toContain(KEY);
    expect(screen('ready')).toContain('<form');
  });
});
