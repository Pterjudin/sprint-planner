import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, signIn, test } from './demo';

const violations = async (page: Page) => (await new AxeBuilder({ page }).analyze()).violations;

test('signed-out visitors only ever reach sign-in', async ({ page, request }) => {
  for (const path of ['/', '/plan', '/todos', '/settings', '/close', '/sprints']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/sign-in$/);
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(307);
  }
  expect(await violations(page)).toEqual([]);
});

test('a strict policy is sent and no page breaks it', async ({ page }) => {
  const blocked: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) blocked.push(message.text());
  });
  const response = await page.goto('/sign-in');
  const headers = response!.headers();
  expect(headers['content-security-policy']).toMatch(
    /script-src 'self' 'nonce-[^']+' 'strict-dynamic';/,
  );
  expect(headers['content-security-policy']).not.toContain('unsafe');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  await signIn(page);
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByLabel('Timezone')).toBeVisible();
  expect(blocked).toEqual([]);
});

test('a setting is saved, and a stale tab gets a conflict', async ({ page, context }, info) => {
  const [first, second] =
    info.project.name === 'phone' ? ['Europe/Paris', 'Europe/Rome'] : ['Asia/Tokyo', 'Asia/Seoul'];
  await signIn(page);
  await page.goto('/settings');
  const stale = await context.newPage();
  await stale.goto('/settings');

  await page.getByLabel('Timezone').selectOption(first);
  await page.getByRole('button', { name: 'Save timezone' }).click();
  await expect(page.getByText('Timezone saved.')).toBeVisible();

  await stale.getByLabel('Timezone').selectOption(second);
  await stale.getByRole('button', { name: 'Save timezone' }).click();
  await expect(stale.getByText('This changed in another tab.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Timezone')).toHaveValue(first);
  expect(await violations(page)).toEqual([]);
});

test('a lost connection shows an error, never a false success', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings');
  await page.route('**/settings', (route) =>
    route.request().method() === 'POST' ? route.abort() : route.continue(),
  );
  await page.getByRole('button', { name: 'Save timezone' }).click();
  await expect(page.getByText('The planner could not be reached.')).toBeVisible();
  await expect(page.getByText('Timezone saved.')).toBeHidden();
});

test('everything can be downloaded as JSON, but only by the owner', async ({
  page,
  request,
  baseURL,
}) => {
  const origin = { origin: baseURL! };
  expect((await request.post('/api/export', { headers: origin })).status()).toBe(403);
  await signIn(page);
  const forged = await page.request.post('/api/export', {
    headers: { origin: 'https://evil.example' },
  });
  expect(forged.status()).toBe(403);

  await page.goto('/settings');
  const started = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download everything as JSON' }).click();
  const file = await (await started).path();
  const { tables } = JSON.parse(readFileSync(file, 'utf8')) as { tables: { notes: unknown[] } };
  expect(tables.notes).toHaveLength(12);
  await expect(page.getByText('Downloaded.')).toBeVisible();

  await page.route('**/api/export', (route) => route.abort());
  await page.getByRole('button', { name: 'Download everything as JSON' }).click();
  await expect(page.getByText('The export did not finish, so no file was saved.')).toBeVisible();
});

test('a stranger is refused before the server reads what they send', async ({ baseURL }) => {
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const sent = request(`${baseURL}/api/brainstorm`, {
      method: 'POST',
      headers: { origin: baseURL!, 'content-length': 50_000_000 },
    });
    sent.on('response', (response) => {
      resolve(response.statusCode);
      sent.destroy();
    });
    sent.on('error', reject);
    // Most of the body never arrives.
    sent.write('{');
  });
  expect(status).toBe(403);
});

test('a failed sign-out says so', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/auth/sign-out', (route) => route.abort());
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You are still signed in. Try again.')).toBeVisible();
});

test('sign-out ends the session', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/sign-in$/);
});

test('requests from another site are refused', async ({ page, request, baseURL }) => {
  const demo = await request.post('/api/demo/sign-in', {
    headers: { origin: 'https://evil.example' },
    maxRedirects: 0,
  });
  expect(demo.status()).toBe(404);

  await signIn(page);
  await page.goto('/settings');
  const sent = page.waitForRequest((r) => r.method() === 'POST');
  await page.getByRole('button', { name: 'Save timezone' }).click();
  const action = await sent;
  const headers = await action.allHeaders();
  const forged = await page.request.post(`${baseURL}/settings`, {
    headers: {
      'next-action': headers['next-action']!,
      'content-type': headers['content-type']!,
      accept: 'text/x-component',
      origin: 'https://evil.example',
    },
    data: action.postData()!,
  });
  expect(await forged.text()).not.toContain('"ok":true');
});
