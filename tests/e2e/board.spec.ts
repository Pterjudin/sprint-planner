import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { clear, expect, signIn, test, withDemo } from './demo';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;
const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const show = async (page: Page, name: string) => {
  if (isPhone(page)) await page.getByRole('tab', { name: new RegExp(`^${name}`) }).click();
};
const note = (page: Page, title: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title }) });
const grip = (page: Page, title: string) => page.getByRole('button', { name: `Drag ${title}` });
const moveTo = async (page: Page, title: string, to: string) => {
  await page.getByRole('button', { name: `Move ${title}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: to }).click();
};
const scan = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze())
    .violations;
const centre = async (target: Locator) => {
  const box = await target.boundingBox();
  if (!box) throw new Error('Nothing to drag to.');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** While a dropped note settles, dnd-kit shows a copy of it. */
const settled = (page: Page) =>
  expect
    .poll(async () => {
      const titles = await page.locator('.note h3').allTextContents();
      return titles.length - new Set(titles).size;
    })
    .toBe(0);

async function dragByMouse(page: Page, from: Locator, to: Locator) {
  const start = await centre(from);
  const end = await centre(to);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 4, { steps: 4 });
  await page.mouse.move(end.x, end.y, { steps: 20 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await settled(page);
}

async function dragByTouch(page: Page, from: Locator, to: Locator) {
  const session = await page.context().newCDPSession(page);
  const start = await centre(from);
  const end = await centre(to);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  await send('touchStart', start.x, start.y);
  // A still finger for a moment starts a drag. Moving at once scrolls instead.
  await page.waitForTimeout(400);
  for (let step = 1; step <= 20; step++) {
    await send(
      'touchMove',
      start.x + ((end.x - start.x) * step) / 20,
      start.y + ((end.y - start.y) * step) / 20,
    );
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(150);
  await send('touchEnd');
  await settled(page);
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole('heading', { name: /^Day \d+ of 14$/ })).toBeVisible();
});

test('a note is dragged to another column with the mouse or a finger', async ({ page }) => {
  await show(page, 'Sprint');
  if (isPhone(page)) {
    await dragByTouch(page, grip(page, 'Easy 2 km run'), page.getByRole('tab', { name: /^Doing/ }));
  } else {
    await dragByMouse(page, note(page, 'Easy 2 km run'), note(page, 'Run and walk, 30 minutes'));
  }
  await expect(column(page, 'Doing').getByText('Easy 2 km run')).toBeVisible();
  await expect(column(page, 'Doing').getByText('3 of 3')).toBeVisible();
  await page.reload();
  await show(page, 'Doing');
  await expect(column(page, 'Doing').getByText('Easy 2 km run')).toBeVisible();
});

test('a note is reordered, and the order on screen is the order saved', async ({ page }) => {
  await show(page, 'Sprint');
  const titles = column(page, 'This Sprint').getByRole('heading', { level: 3 });
  await expect(titles.first()).toHaveText('Easy 2 km run');
  // A slow device gives a late drag event time to arrive after the drop.
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const drag = isPhone(page) ? dragByTouch : dragByMouse;
  const target = note(page, 'Write the listing text');
  if (isPhone(page)) await target.scrollIntoViewIfNeeded();
  await drag(page, grip(page, 'Easy 2 km run'), target);
  await expect(titles.first()).toHaveText('Practise with a tutor');
  await expect(grip(page, 'Easy 2 km run')).toBeEnabled();
  const saved = await withDemo((client) =>
    client.query<{ title: string }>(
      `select title from sprint_notes where column_kind = 'this_sprint' order by position`,
    ),
  );
  const order = saved.rows.map(({ title }) => title);
  expect(order[0]).toBe('Practise with a tutor');
  await expect(titles).toHaveText(order);
  await page.reload();
  await show(page, 'Sprint');
  await expect(titles).toHaveText(order);
});

test('a note is moved with the keyboard alone', async ({ page }) => {
  await show(page, 'Sprint');
  await grip(page, 'Easy 2 km run').focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(250);
  await page.keyboard.press('Escape');
  const titles = column(page, 'This Sprint').getByRole('heading', { level: 3 });
  await expect(titles.first()).toHaveText('Easy 2 km run');

  await page.getByRole('button', { name: 'Move Easy 2 km run' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Move to' })).toBeVisible();
  const choice = page.getByRole('dialog').getByRole('button', { name: 'Done' });
  for (let i = 0; i < 6 && !(await choice.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Enter');
  await show(page, 'Done');
  await expect(column(page, 'Done').getByText('Easy 2 km run')).toBeVisible();
});

test('a note is dragged to another column with the keyboard', async ({ page }) => {
  test.skip(isPhone(page), 'A phone shows one column at a time. Move to covers it there.');
  await grip(page, 'Easy 2 km run').focus();
  await page.keyboard.press('Enter');
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(120);
    if (await column(page, 'Doing').getByText('Easy 2 km run').first().isVisible()) break;
  }
  await page.keyboard.press('Enter');
  await settled(page);
  await expect(column(page, 'Doing').getByText('Easy 2 km run')).toBeVisible();
  await expect(grip(page, 'Easy 2 km run')).toBeEnabled();
  await page.reload();
  await expect(column(page, 'Doing').getByText('Easy 2 km run')).toBeVisible();
});

test('a full Doing column refuses a fourth note and says why', async ({ page }) => {
  await show(page, 'Sprint');
  await moveTo(page, 'Easy 2 km run', 'Doing');
  await show(page, 'Sprint');
  await page.getByRole('button', { name: 'Move Practise with a tutor' }).click();
  await expect(page.getByRole('button', { name: 'Doing (full, 3 of 3)' })).toBeDisabled();
  await page.getByRole('button', { name: 'Close' }).click();
  const drag = isPhone(page) ? dragByTouch : dragByMouse;
  await drag(
    page,
    grip(page, 'Practise with a tutor'),
    isPhone(page)
      ? page.getByRole('tab', { name: /^Doing/ })
      : note(page, 'Run and walk, 30 minutes'),
  );
  await expect(page.getByRole('alert').getByText('Doing already has 3 notes')).toBeVisible();
  await show(page, 'Sprint');
  await expect(column(page, 'This Sprint').getByText('Practise with a tutor')).toBeVisible();
  await show(page, 'Doing');
  await expect(column(page, 'Doing').getByText('3 of 3', { exact: true })).toBeVisible();
});

test('a stale tab is told about the change and shows the latest board', async ({
  page,
  context,
}) => {
  const stale = await context.newPage();
  await stale.goto('/');
  await show(page, 'Sprint');
  await show(stale, 'Sprint');
  await moveTo(page, 'Easy 2 km run', 'Done');
  await show(page, 'Done');
  await expect(column(page, 'Done').getByText('Easy 2 km run')).toBeVisible();
  await expect(grip(page, 'Easy 2 km run')).toBeEnabled();
  await moveTo(stale, 'Easy 2 km run', 'Doing');
  await expect(stale.getByRole('alert').getByText('This changed somewhere else')).toBeVisible();
  await show(stale, 'Done');
  await expect(column(stale, 'Done').getByText('Easy 2 km run')).toBeVisible();
});

test('a failed save puts the note back, and a retry saves it once', async ({ page }) => {
  await show(page, 'Sprint');
  let lost = 0;
  await page.route('**/*', async (route) => {
    if (route.request().method() !== 'POST' || lost > 0) return route.continue();
    lost++;
    // The change is saved, but the reply never arrives.
    await route.fetch();
    return route.abort();
  });
  await moveTo(page, 'Easy 2 km run', 'Doing');
  await expect(page.getByRole('alert').getByText('could not be reached')).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('could not be reached')).toBeHidden();
  await show(page, 'Doing');
  await expect(column(page, 'Doing').getByText('Easy 2 km run')).toBeVisible();
  const moves = await withDemo((client) =>
    client.query(`select 1 from audit_events where action = 'note_moved'`),
  );
  expect(moves.rowCount).toBe(1);
});

test('offline, the board stays readable and refuses changes', async ({ page, context }) => {
  await show(page, 'Sprint');
  await context.setOffline(true);
  await expect(page.getByText('You are offline. This is the last version loaded')).toBeVisible();
  await expect(note(page, 'Easy 2 km run')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Move Easy 2 km run' })).toBeDisabled();
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Move Easy 2 km run' })).toBeEnabled();
});

test('a backlog note needs a goal, an estimate and a test before it joins', async ({ page }) => {
  await show(page, 'Backlog');
  await page.getByRole('button', { name: 'Add Compare print paper samples to the sprint' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Sprint goal').selectOption({ label: 'List three prints for sale' });
  await dialog.getByLabel('How will you know').fill('One paper chosen');
  await dialog.getByLabel('Estimate in minutes').fill('240');
  await dialog.getByRole('button', { name: 'Add to sprint' }).click();
  await expect(page.getByRole('alert').getByText('21 minutes over your limit')).toBeVisible();
  await dialog.getByLabel('Estimate in minutes').fill('219');
  await dialog.getByRole('button', { name: 'Add to sprint' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('0 min free')).toBeVisible();
  await show(page, 'Sprint');
  await expect(column(page, 'This Sprint').getByText('Compare print paper samples')).toBeVisible();
});

test('a custom column is added, used, and kept while it holds a note', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit columns' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('New column').fill('Waiting');
  await dialog.getByRole('button', { name: 'Add column' }).click();
  await expect(dialog.getByLabel('Name of Waiting')).toBeVisible();
  await dialog.getByRole('button', { name: 'Move Waiting left' }).click();
  await expect(dialog.getByRole('button', { name: 'Move Waiting left' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await show(page, 'Sprint');
  await moveTo(page, 'Easy 2 km run', 'Waiting');
  await show(page, 'Waiting');
  await expect(column(page, 'Waiting').getByText('Easy 2 km run')).toBeVisible();
  await expect(grip(page, 'Easy 2 km run')).toBeEnabled();
  await page.getByRole('button', { name: 'Edit columns' }).click();
  await dialog.getByRole('button', { name: 'Remove Waiting' }).click();
  await expect(page.getByRole('alert').getByText('Move its notes to another')).toBeVisible();
});

test('a second change made at once never conflicts with the first', async ({ page }) => {
  // A slow refresh leaves time to click while the page still holds the old version.
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (request.method() === 'GET' && request.headers().rsc) {
      await new Promise((done) => setTimeout(done, 700));
    }
    await route.continue();
  });
  const conflict = page.getByRole('alert').getByText('somewhere else');
  await show(page, 'Sprint');
  await moveTo(page, 'Easy 2 km run', 'Doing');
  await show(page, 'Doing');
  await moveTo(page, 'Easy 2 km run', 'Done');
  await show(page, 'Done');
  const saved = () =>
    withDemo(async (client) => {
      const { rows } = await client.query<{ column_kind: string }>(
        `select column_kind from sprint_notes where title = 'Easy 2 km run'`,
      );
      return rows[0]?.column_kind;
    });
  await expect.poll(saved).toBe('done');
  await expect(conflict).toBeHidden();

  await page.getByRole('button', { name: 'Edit columns' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('New column').fill('Waiting');
  await dialog.getByRole('button', { name: 'Add column' }).click();
  await dialog.getByRole('button', { name: 'Move Waiting left' }).click();
  await dialog.getByRole('button', { name: 'Remove Waiting' }).click();
  await expect(dialog.getByLabel('Name of Waiting')).toBeHidden();
  await expect(conflict).toBeHidden();
});

test('only finishing a goal is celebrated', async ({ page }) => {
  await show(page, 'Sprint');
  await moveTo(page, 'Easy 2 km run', 'Done');
  await expect(page.getByText('Goal met:')).toBeHidden();
  await page.getByRole('button', { name: 'Run 3 km without stopping' }).first().click();
  await page.getByRole('button', { name: 'I met this goal' }).click();
  await expect(page.getByRole('heading', { name: 'Goal met: Run 3 km' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to the board' }).click();
  await expect(page.getByRole('button', { name: 'Run 3 km without stopping (met)' })).toBeVisible();
});

test('fewer hours are saved together with the notes that no longer fit', async ({ page }) => {
  await page.getByRole('button', { name: 'Change time' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Hours available').fill('15');
  await expect(dialog.getByText('21 min over your limit')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save time' })).toBeDisabled();
  await dialog.getByLabel('Easy 2 km run').check();
  await dialog.getByRole('button', { name: 'Save time' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('9 min free')).toBeVisible();
  await show(page, 'Backlog');
  await expect(column(page, 'Backlog').getByText('Easy 2 km run')).toBeVisible();
});

test('an idea is parked from any page, and a to-do is added and finished', async ({ page }) => {
  await page.goto('/todos');
  await page.getByRole('button', { name: 'Park an idea' }).click();
  await page.getByLabel('What is it?').fill('Learn to juggle');
  await page.getByRole('button', { name: 'Park it' }).click();
  await expect(page.getByText('Parked', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add a to-do' }).click();
  await page.getByLabel('Title').fill('Water the plants');
  await page.getByRole('button', { name: 'Save to-do' }).click();
  await page.getByRole('checkbox', { name: 'Water the plants, done' }).click();
  await page.getByText('Done (1)').click();
  await expect(page.getByRole('checkbox', { name: 'Water the plants, done' })).toBeChecked();
  const open = page.getByRole('checkbox', { checked: false });
  await expect(open).toHaveCount(4);
  await expect(open.first()).toHaveAccessibleName('Renew library card, done');
});

test('every page and dialog is accessible and fits the screen', async ({ page }) => {
  test.setTimeout(60_000);
  const check = async (where: string) => {
    expect(await scan(page), where).toEqual([]);
    const spare = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(spare, `${where} scrolls sideways`).toBe(0);
  };
  await check('board');
  for (const name of ['Edit columns', 'Change time', 'Park an idea', 'Run 3 km without stopping']) {
    await page.getByRole('button', { name }).first().click();
    await check(name);
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  }
  await show(page, 'Sprint');
  await check('sprint column');
  await page.getByRole('button', { name: 'Easy 2 km run', exact: true }).click();
  await check('note');
  for (const path of ['/todos', '/plan', '/settings']) {
    await page.goto(path);
    await check(path);
  }
  await page.goto('/plan');
  await page.getByRole('button', { name: 'Start planning' }).click();
  await expect(page.getByRole('heading', { name: 'Draft plan' })).toBeVisible();
  await check('draft');
  await page.getByRole('button', { name: 'Add a quarterly outcome' }).click();
  await check('draft item');
});

test('nothing moves on its own when motion is reduced', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?landed');
  const running = await page.evaluate(
    () => document.getAnimations().filter((animation) => animation.playState === 'running').length,
  );
  expect(running).toBe(0);
});

test('an empty planner leads from a goal to a committed sprint', async ({ page, context }) => {
  await withDemo(clear);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'No sprint yet' })).toBeVisible();
  await page.getByRole('link', { name: 'Plan a sprint' }).click();
  await page.getByRole('button', { name: 'Start planning' }).click();

  const dialog = page.getByRole('dialog');
  const add = async (kind: string, fields: Record<string, string>) => {
    await page.getByRole('button', { name: `Add a ${kind}` }).click();
    for (const [label, value] of Object.entries(fields)) await dialog.getByLabel(label).fill(value);
    await dialog.getByRole('button', { name: 'Save to draft' }).click();
    await expect(dialog).toBeHidden();
  };
  await page.getByLabel('Hours available').fill('10');
  await page.getByRole('button', { name: 'Save dates and time' }).click();
  await expect(page.getByText('8 h free')).toBeVisible();
  await add('year goal', { Title: 'Swim 1 km', 'Why does it matter': 'For my back' });
  await add('quarterly outcome', { Title: 'Swim 500 m' });
  await expect(page.getByRole('button', { name: 'Review and commit' })).toBeDisabled();
  await add('sprint goal', { Title: 'Swim 200 m', 'Done means': 'Eight lengths, no stops' });
  await add('note', { Title: 'Join the pool', 'Estimate in minutes': '30', 'How will': 'Card' });
  await expect(page.getByText('30 min planned, 7 h 30 min free')).toBeVisible();

  await page.getByRole('button', { name: 'Review and commit' }).click();
  const other = await context.newPage();
  await other.goto('/plan');
  await other.getByRole('button', { name: 'Edit Join the pool' }).click();
  await other.getByLabel('Title').fill('Join the lido');
  await other.getByRole('button', { name: 'Save to draft' }).click();
  await expect(other.getByRole('dialog')).toBeHidden();

  await dialog.getByRole('button', { name: 'Commit', exact: true }).click();
  await expect(dialog.getByText('Changed: Join the lido')).toBeVisible();
  await dialog.getByRole('button', { name: 'Review the latest draft' }).click();
  await expect(dialog.getByText('Join the lido')).toBeVisible();
  await dialog.getByRole('button', { name: 'Commit', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Planned sprint' })).toBeVisible();
  await expect(column(page, 'This Sprint').getByText('Join the lido')).toBeVisible();
  expect(await scan(page)).toEqual([]);
});
