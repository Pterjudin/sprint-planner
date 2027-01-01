import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, signIn, test, withDemo } from './demo';

const scan = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze())
    .violations;
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Moves the running sprint back, as if its days had passed. */
const endSprint = (days: number) =>
  withDemo((client) =>
    client.query(`update sprints set starts_on = starts_on - $1::int where status = 'active'`, [
      days,
    ]),
  );
const answer = (page: Page, question: string, choice: string) =>
  page.getByRole('group', { name: question }).getByLabel(choice, { exact: true }).check();

const GOALS = [
  'Run 3 km without stopping',
  'Introduce myself in Portuguese',
  'List three prints for sale',
];
const UNFINISHED = [
  'Photograph three prints',
  'Run and walk, 30 minutes',
  'Practise with a tutor',
  'Write the listing text',
  'Timed 3 km attempt',
  'Record the final take',
];

async function fillClose(page: Page) {
  await answer(page, GOALS[0]!, 'Met');
  for (const goal of GOALS.slice(1)) await answer(page, goal, 'Not met');
  await answer(page, 'Easy 2 km run', 'Carry forward');
  await answer(page, UNFINISHED[0]!, 'Back to backlog');
  for (const title of UNFINISHED.slice(1)) await answer(page, title, 'Drop');
  await page.getByLabel('What slipped?').fill('The listing and the recording');
  await page.getByLabel('Why did it slip?').fill('I planned two evenings I did not have');
  await page.getByLabel('What one thing will you change').fill('Plan one evening less');
}
const submit = (page: Page) => page.getByRole('button', { name: 'Close sprint' }).click();

test('an ended sprint is closed, its note is carried, and a second carry needs a reason', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await endSprint(14);
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Time to close' })).toBeVisible();
  await page.getByRole('link', { name: 'Close sprint' }).click();
  await expect(page.getByText('3 of 10 notes finished, 3 h 45 min of 10 h 45 min.')).toBeVisible();
  await submit(page);
  await expect(page).toHaveURL(/\/close$/);
  await fillClose(page);
  await submit(page);

  await expect(page.getByRole('heading', { name: 'Past sprints' })).toBeVisible();
  const past = page.getByRole('article');
  await expect(past.getByText('1 of 3')).toBeVisible();
  await expect(past.getByText('Not recorded')).toBeVisible();
  await expect(past.getByText('3 notes, 3 h 45 min')).toBeVisible();
  await expect(past.getByText('I planned two evenings I did not have')).toBeVisible();
  await past.getByText('Plan against result').click();
  await expect(past.getByText('Easy 2 km run: Carried forward')).toBeVisible();

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'No sprint is running' })).toBeVisible();
  await page.getByRole('link', { name: 'Plan a sprint' }).click();
  await expect(page.getByText('Plan one evening less')).toBeVisible();
  const carry = page.getByRole('region', { name: 'To carry' });
  await expect(carry.getByText('Easy 2 km run')).toBeVisible();
  await page.getByRole('button', { name: 'Start planning' }).click();

  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Add a sprint goal' }).click();
  await dialog.getByLabel('Title').fill('Run 4 km');
  await dialog.getByLabel('Done means').fill('One 4 km run');
  await dialog.getByLabel('Quarterly outcome').selectOption('Run 5 km without stopping');
  await dialog.getByRole('button', { name: 'Save to draft' }).click();
  await expect(dialog).toBeHidden();
  await carry.getByRole('button', { name: 'Add: Easy 2 km run' }).click();
  await dialog.getByRole('button', { name: 'Save to draft' }).click();
  await expect(dialog).toBeHidden();
  await expect(carry).toBeHidden();
  await page.getByRole('button', { name: 'Review and commit' }).click();
  await dialog.getByRole('button', { name: 'Commit', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Planned sprint' })).toBeVisible();

  await withDemo((client) =>
    client.query(
      `update sprints set starts_on = (now() at time zone 'Europe/London')::date
       where status = 'planned'`,
    ),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Start sprint' }).click();
  await expect(page.getByRole('heading', { name: 'Day 1 of 14' })).toBeVisible();

  await page.getByRole('link', { name: 'Close sprint' }).click();
  await page.getByLabel('Close it before it ends').check();
  await answer(page, 'Run 4 km', 'Not met');
  await expect(page.getByText('Already carried once.')).toBeVisible();
  await answer(page, 'Easy 2 km run', 'Carry forward');
  await page.getByLabel('What slipped?').fill('The run');
  await page.getByLabel('Why did it slip?').fill('Ice');
  await page.getByLabel('What one thing will you change').fill('Use the treadmill');
  await submit(page);
  await expect(page).toHaveURL(/\/close$/);
  await page.getByLabel('Why carry “Easy 2 km run” again?').fill('The path was icy');
  await submit(page);
  await expect(page.getByRole('article')).toHaveCount(2);
  await page.getByText('Plan against result').first().click();
  await expect(page.getByText('Carried again because: The path was icy')).toBeVisible();
  await expect(page.getByText('1 note, 30 min')).toBeVisible();
  await expect(page.getByText('added after the plan')).toBeHidden();
});

test('a close from a stale tab is refused, keeps the answers and can be sent again', async ({
  page,
  context,
}) => {
  await endSprint(14);
  await signIn(page);
  await page.goto('/close');
  await fillClose(page);
  const other = await context.newPage();
  await other.goto('/');
  const show = async (name: RegExp) => {
    if ((other.viewportSize()?.width ?? 0) < 1024) await other.getByRole('tab', { name }).click();
  };
  await show(/^Sprint/);
  await other.getByRole('button', { name: 'Move Easy 2 km run' }).click();
  await other.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await show(/^Done/);
  await expect(other.getByRole('button', { name: 'Drag Easy 2 km run' })).toBeEnabled();
  await submit(page);
  await expect(page.getByRole('alert').getByText('This changed somewhere else')).toBeVisible();
  await expect(page.getByText('4 of 10 notes finished')).toBeVisible();
  await expect(page.getByLabel('What slipped?')).toHaveValue('The listing and the recording');
  await submit(page);
  await expect(page.getByRole('heading', { name: 'Past sprints' })).toBeVisible();
});

test('a lost reply while closing is retried without closing twice', async ({ page }) => {
  await endSprint(14);
  await signIn(page);
  await page.goto('/close');
  await fillClose(page);
  let lost = false;
  await page.route('**/close', async (route) => {
    if (route.request().method() !== 'POST' || lost) return route.continue();
    lost = true;
    await route.fetch();
    await route.abort();
  });
  await submit(page);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Past sprints' })).toBeVisible();
  const { rows } = await withDemo((client) =>
    client.query(`select count(*)::int as closes from audit_events where action = 'sprint_closed'`),
  );
  expect(rows).toEqual([{ closes: 1 }]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`closing and past sprints are accessible and fit in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await signIn(page);
    await page.goto('/close');
    await page.getByLabel('Close it before it ends').check();
    await fillClose(page);
    expect(await scan(page)).toEqual([]);
    expect(await fits(page)).toBe(0);
    await submit(page);
    await page.getByText('Plan against result').click();
    expect(await scan(page)).toEqual([]);
    expect(await fits(page)).toBe(0);
    for (const path of ['/', '/plan', '/close']) {
      await page.goto(path);
      expect(await scan(page), path).toEqual([]);
      expect(await fits(page), path).toBe(0);
    }
  });
}
