import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEnv } from '@/server/env';

const valid = {
  DATABASE_URL: 'postgres://app:pw@db.example/planner',
  APP_URL: 'https://planner.example/',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  GITHUB_CLIENT_ID: 'id',
  GITHUB_CLIENT_SECRET: 'secret',
  OWNER_GITHUB_ID: '1001',
};
afterEach(() => vi.unstubAllEnvs());

describe('environment', () => {
  it('accepts a full production setup, with the Anthropic key optional', () => {
    expect(parseEnv({ ...valid, ANTHROPIC_API_KEY: '' })).toMatchObject({
      APP_URL: 'https://planner.example',
      ANTHROPIC_MODEL: 'claude-sonnet-5-6',
    });
  });
  it.each([
    ['DATABASE_URL', ''],
    ['DATABASE_URL', 'mysql://x'],
    ['APP_URL', 'http://planner.example'],
    ['BETTER_AUTH_SECRET', 'short'],
    ['OWNER_GITHUB_ID', 'my-username'],
  ])('rejects %s=%s and names the variable without its value', (name, value) => {
    const parse = () => parseEnv({ ...valid, [name]: value });
    expect(parse).toThrow(name);
    if (value) expect(parse).not.toThrow(value);
  });
  it('refuses to start the demo build on Vercel or a public address', () => {
    vi.stubEnv('APP_BUILD', 'demo');
    expect(() => parseEnv(valid)).toThrow('localhost');
    expect(() => parseEnv({ ...valid, APP_URL: 'http://localhost:3000', VERCEL: '1' })).toThrow(
      'localhost',
    );
    expect(() => parseEnv({ ...valid, APP_URL: 'http://localhost:3000' })).not.toThrow();
  });
});
