import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { clear, expect, signIn, test, withDemo } from './demo';

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024;
const show = async (page: Page, panel: 'Chat' | 'Draft') => {
  if (phone(page)) await page.getByRole('tab', { name: panel }).click();
};
const messages = (page: Page) => page.getByRole('list', { name: 'Messages' });
const alarm = (page: Page) => page.getByRole('region', { name: 'Brainstorm' }).getByRole('alert');
async function startPlan(page: Page, { first = false } = {}) {
  await page.goto('/plan');
  if (first) await page.getByLabel('Hours available').fill('10');
  await page
    .getByRole('button', { name: first ? 'Save and start planning' : 'Start planning' })
    .click();
  await expect(page.getByRole('heading', { name: 'Draft plan' })).toBeVisible();
  await show(page, 'Chat');
}
async function say(page: Page, text: string) {
  await page.getByLabel('Your message').fill(text);
  await page.getByRole('button', { name: 'Send to Claude' }).click();
}
async function scan(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  return { violations: violations.map(({ id, nodes }) => [id, nodes[0]?.html]), overflow };
}
const CLEAN = { violations: [], overflow: 0 };

test('a goal becomes a committed sprint through a brainstorm', async ({ page }) => {
  await withDemo(clear);
  await startPlan(page, { first: true });
  await expect(page.getByLabel('Your message')).toBeHidden();
  await page.getByRole('button', { name: 'Write your goal' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Title').fill('Swim 1 km');
  await dialog.getByLabel('Why does it matter').fill('For my back');
  await dialog.getByRole('button', { name: 'Save to draft' }).click();
  await expect(dialog).toBeHidden();

  await say(page, 'I want to swim more');
  await expect(messages(page).getByText('I want to swim more')).toBeVisible();
  await expect(messages(page).getByText('1. When does this need to be done?')).toBeVisible();
  expect(await scan(page)).toEqual(CLEAN);
  await say(page, 'By summer, and I can barely swim');
  await expect(messages(page).getByText('Start smaller than the year goal.')).toBeVisible();

  await show(page, 'Draft');
  await expect(page.getByText('Waiting for you', { exact: true })).toHaveCount(5);
  await expect(page.getByText('2 h waiting for you')).toBeVisible();
  const commit = page.getByRole('button', { name: 'Review and commit' });
  await expect(commit).toBeDisabled();
  expect(await scan(page)).toEqual(CLEAN);

  await expect(page.getByText('8 h free')).toBeVisible();
  await page.getByRole('button', { name: 'Accept First proof' }).click();
  await page.getByRole('button', { name: 'Accept Finish one small' }).click();
  await page.getByRole('button', { name: 'Accept Do the first attempt' }).click();
  await page.getByRole('button', { name: 'Reject Decide what to change' }).click();
  await expect(commit).toBeDisabled();
  await page.getByRole('button', { name: 'Edit Write down where' }).click();
  await dialog.getByLabel('Title').fill('Time one length');
  await dialog.getByRole('button', { name: 'Save to draft' }).click();
  await expect(dialog).toBeHidden();

  await commit.click();
  await expect(dialog.getByText('Time one length')).toBeVisible();
  await expect(dialog.getByText('Decide what to change next time')).toBeHidden();
  await dialog.getByRole('button', { name: 'Commit', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Planned sprint' })).toBeVisible();
  await expect(page.getByText('Time one length')).toBeVisible();
});

test('a failure in the middle of an answer changes nothing and can be tried again', async ({
  page,
}) => {
  await startPlan(page);
  for (const [word, message] of [
    ['[overloaded]', 'Claude is overloaded'],
    ['[timeout]', 'longer than two minutes'],
    ['[refused]', 'declined to answer'],
    ['[truncated]', 'cut off'],
    ['[invalid]', "broke the planner's rules"],
    ['[rate_limited]', 'limit for your account'],
    ['[unreachable]', 'connection to Claude failed'],
  ] as const) {
    await say(page, `Please help ${word}`);
    await expect(alarm(page)).toContainText(message);
    await expect(page.getByText('Claude has not answered your last message.')).toBeVisible();
    await expect(messages(page).getByText('Claude', { exact: true })).toHaveCount(0);
  }
  expect(await scan(page)).toEqual(CLEAN);
  await page.getByRole('button', { name: 'Ask again' }).click();
  await expect(alarm(page)).toContainText('connection to Claude failed');

  await show(page, 'Draft');
  await expect(page.getByText('Waiting for you', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add a quarterly outcome' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('an answer is saved when the owner leaves, and the draft stays editable', async ({ page }) => {
  await startPlan(page);
  await say(page, 'Hello [slow]');
  await expect(page.getByText('Claude is answering.')).toBeVisible();
  await show(page, 'Draft');
  await page.getByLabel('Hours available').fill('5');
  await page.getByRole('button', { name: 'Save sprint' }).click();
  await expect(page.getByText('2 h 24 min free')).toBeVisible();
  await page.reload();
  await show(page, 'Chat');
  await expect(page.getByText('Claude is answering.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask again' })).toBeHidden();
  await expect(messages(page).getByText('1. When does this need')).toBeVisible({ timeout: 15_000 });
  await expect(messages(page).getByText('Hello [slow]')).toHaveCount(1);
});

test('a lost reply is never asked for twice', async ({ page }) => {
  await startPlan(page);
  await page.route('**/api/brainstorm', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await say(page, 'Hello there');
  await expect(alarm(page)).toContainText('The connection dropped');
  await expect(messages(page).getByText('1. When does this need')).toBeVisible();
  await page.unroute('**/api/brainstorm');
  await page.getByRole('button', { name: 'Send to Claude' }).click();
  await expect(alarm(page)).toBeEmpty();
  const calls = await withDemo((client) => client.query('select 1 from ai_calls'));
  expect(calls.rowCount).toBe(1);
});

test('a suggested change waits beside the owner’s own words', async ({ page }) => {
  await startPlan(page);
  await say(page, 'Hello');
  await expect(messages(page).getByText('1. When does this need')).toBeVisible();
  await say(page, 'Go on');
  await expect(messages(page).getByText('Start smaller')).toBeVisible();
  await show(page, 'Draft');
  await page.getByRole('button', { name: 'Accept Write down where' }).click();
  await expect(page.getByText('30 min planned')).toBeVisible();
  await show(page, 'Chat');
  await say(page, 'What about the first step?');
  await expect(messages(page).getByText('looks too short to me')).toBeVisible();
  await show(page, 'Draft');
  await expect(page.getByText('Claude suggests a change')).toBeVisible();
  await expect(page.getByText('30 min planned')).toBeVisible();
  expect(await scan(page)).toEqual(CLEAN);
  await page.getByRole('button', { name: 'Use this suggestion for Write down' }).click();
  await expect(page.getByText('1 h 30 min planned')).toBeVisible();
  await expect(page.getByText('Claude suggests a change')).toBeHidden();
});

test('hostile text from Claude is shown as plain text', async ({ page }) => {
  await startPlan(page);
  await say(page, '[hostile]');
  await expect(messages(page).getByText('<img src=x onerror=')).toBeVisible();
  await show(page, 'Draft');
  await expect(page.getByText('<script>document.title="hacked"</script>').first()).toBeVisible();
  expect(await page.title()).not.toContain('hacked');
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
});

test('a gentle nudge appears after 15 minutes and can be closed', async ({ page }) => {
  await page.clock.install();
  await startPlan(page);
  const nudge = page.getByText('You have been planning for 15 minutes.');
  await page.clock.fastForward('14:00');
  await expect(nudge).toBeHidden();
  await page.clock.fastForward('01:05');
  await expect(nudge).toBeVisible();
  await page.getByRole('button', { name: 'Keep planning' }).click();
  await expect(nudge).toBeHidden();
});

test('the page says what is sent, and strangers cannot ask', async ({ page, browser, baseURL }) => {
  await startPlan(page);
  await expect(page.getByText('This demo gives scripted answers.')).toBeVisible();
  await expect(page.getByText('$0.00 of $1.00 for this plan')).toBeVisible();
  await page.getByText('What is sent to Anthropic').click();
  await expect(page.getByText('Never sent: notes on your board')).toBeVisible();

  const body = { key: crypto.randomUUID(), sessionId: crypto.randomUUID(), expectedVersion: 1 };
  const post = (context: Awaited<ReturnType<typeof browser.newContext>>, origin: string) =>
    context.request.post('/api/brainstorm', {
      headers: { origin },
      data: { ...body, text: 'Hi' },
    });
  const stranger = await browser.newContext({ baseURL: baseURL ?? '' });
  expect((await post(stranger, baseURL ?? '')).status()).toBe(403);
  expect((await post(page.context(), 'https://evil.example')).status()).toBe(403);
  await stranger.close();
});
