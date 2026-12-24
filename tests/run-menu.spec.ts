import fixture from '../fixtures/demo.json' with { type: 'json' };
import { expect, test, type Page } from './support/test';
import { openConnection, openDemoActivity, openPage } from './support/demo';
import { row } from './support/nativeActivity';
import { menuButton, notice, openNative, repoRow } from './support/nativeRepos';
import { readCalls } from './support/tauriMock';

const url = (id: number) =>
  `https://github.com/demo-dev/launch-kit-demo/actions/runs/${id}`;
type Point = { x: number; y: number };
/** Favorites that show the open runs #8401 and #8402. */
const PINS = [
  fixture.pins[0]!,
  {
    ...fixture.pins[0]!,
    id: 'pin-checks',
    label: 'Checks',
    workflowId: 102,
    ref: 'develop',
  },
];
/** The favorite that shows a run. */
const favorite = (page: Page, id: number) =>
  page.locator(`.pin-row[data-run$=":${id}"]`);
/** A run on the overview or in the Verlauf: its row and the button it is. */
const listed = (page: Page, list: 'overview' | 'runs', id: number) => {
  const target = list === 'overview' ? favorite(page, id) : row(page, id);
  const button = target.locator(
    list === 'overview' ? '.run-state-mark' : '.run-button',
  );
  return { target, button };
};
const runMenu = (page: Page) => page.locator('[role="menu"][data-run]');
const item = (page: Page, name: string) =>
  runMenu(page).getByRole('menuitem', { name, exact: true });
const scrollBody = (page: Page, top: number) =>
  page.locator('.content').evaluate((node, top) => (node.scrollTop = top), top);

/** Presses `button` 6 px inside the bottom right corner of the row's button. */
async function pressCorner(page: Page, target: ReturnType<typeof row>) {
  const box = (await target.locator('button').first().boundingBox())!;
  const at = { x: box.x + box.width - 6, y: box.y + box.height - 6 };
  await page.mouse.click(at.x, at.y, { button: 'right' });
  return at;
}
/** The menu's box, checked to lie inside the panel. */
async function menuBox(page: Page) {
  const box = (await runMenu(page).boundingBox())!;
  const size = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(8);
  expect(box.y).toBeGreaterThanOrEqual(8);
  expect(box.x + box.width).toBeLessThanOrEqual(size.width - 8);
  expect(box.y + box.height).toBeLessThanOrEqual(size.height - 8);
  return box;
}
/** Records whether the last context menu event left the web view's own menu closed. */
async function watchWebMenu(page: Page) {
  await page.evaluate(() =>
    window.addEventListener('contextmenu', (event) =>
      Object.assign(window, { __closed: event.defaultPrevented }),
    ),
  );
}
const webMenuClosed = (page: Page) =>
  page.evaluate(() => (window as { __closed?: boolean }).__closed);
/** Drags across an element from its left to its right edge. */
async function dragAcross(page: Page, target: ReturnType<typeof row>) {
  const box = (await target.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, y, { steps: 5 });
  await page.mouse.up();
}
const selected = (page: Page) =>
  page.evaluate(() => getSelection()!.toString().trim());

test.describe('demo', () => {
  test('both lists offer the menu, off with its reason; the keys still work', async ({
    page,
  }) => {
    await page.goto('/');
    for (const list of ['overview', 'runs'] as const) {
      await openPage(page, list);
      const { button } = listed(page, list, 8401);
      await button.click({ button: 'right' });
      const menu = page.getByRole('menu', {
        name: 'demo-dev/launch-kit-demo · Desktop build #8401',
        exact: true,
      });
      await expect(menu).toBeVisible();
      await expect(menu.getByRole('menuitem')).toHaveText([
        'Auf GitHub öffnen',
        'Link kopieren',
      ]);
      for (const entry of await menu.getByRole('menuitem').all()) {
        await expect(entry).toBeDisabled();
        await expect(entry).toHaveAttribute(
          'title',
          'Demo-Runs haben keinen GitHub-Link',
        );
      }
      // Nothing to focus in it, so the menu itself takes the keys.
      await expect(menu).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expect(button).toBeFocused();
      await expect(page.locator('.tray')).toHaveAttribute('data-page', list);

      await page.keyboard.press('Shift+F10');
      await expect(menu).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(menu).toHaveCount(0);

      // Without a link a middle click does nothing.
      await button.click({ button: 'middle' });
      await expect(page.locator('.tray')).toHaveAttribute('data-page', list);
    }
    await expect(row(page, 8401).locator('.run-button')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(page.context().pages()).toHaveLength(1);
  });

  test('panel texts take no selection; run facts, notices and fields do', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const clipboard = () =>
      page.evaluate(() => navigator.clipboard.readText().then((t) => t.trim()));
    await openDemoActivity(page);
    await dragAcross(page, page.locator('.page-title'));
    expect(await selected(page)).toBe('');
    await page.locator('.section-header h3').first().dblclick();
    expect(await selected(page)).toBe('');

    await row(page, 8401).locator('.run-button').click();
    const fact = row(page, 8401).locator('.run-fact strong').first();
    await dragAcross(page, fact);
    expect(await selected(page)).toBe('demo-dev');
    await page.keyboard.press('Control+c');
    expect(await clipboard()).toBe('demo-dev');
    await expect(page.locator('.search-field input')).toHaveValue('');

    await page.keyboard.press('F5');
    const text = notice(page, 'Demo-Status aktualisiert.').locator('span');
    await text.first().click({ clickCount: 3 });
    expect(await selected(page)).toBe('Demo-Status aktualisiert.');

    const search = page.locator('.search-field input');
    await search.fill('kit demo');
    await dragAcross(page, search);
    await page.keyboard.press('Control+c');
    expect(await clipboard()).toBe('kit demo');
    await search.dblclick({ position: { x: 8, y: 10 } });
    await page.keyboard.press('Control+c');
    expect(await clipboard()).toBe('kit');

    // Dialogs are part of the panel.
    const dialog = await openConnection(page);
    await dialog.getByRole('heading', { name: 'GitHub verbinden' }).dblclick();
    expect(await selected(page)).toBe('');
  });
});

test('opens the run through the shell and copies its link, on both lists', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openNative(page);
  for (const [index, list] of (['overview', 'runs'] as const).entries()) {
    await openPage(page, list);
    const id = 8401 + index;
    const { button } = listed(page, list, id);
    await button.focus();
    await page.keyboard.press('Shift+F10');
    await expect(item(page, 'Auf GitHub öffnen')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(runMenu(page)).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect
      .poll(async () => (await readCalls(page, 'open_run')).slice(index))
      .toEqual([{ cmd: 'open_run', args: { url: url(id) } }]);

    await button.click({ button: 'right' });
    await item(page, 'Link kopieren').click();
    await expect(notice(page, 'Link kopiert.')).toBeVisible();
    await expect(button).toBeFocused();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      url(id),
    );
  }
  expect(page.context().pages()).toHaveLength(1);
  // The rows themselves were never pressed.
  await expect(page.locator('.run.expanded')).toHaveCount(0);
});

test('a middle click opens the run once and leaves its row as it is', async ({
  page,
}) => {
  await openNative(page);
  await page.evaluate(() => {
    const presses: boolean[] = [];
    Object.assign(window, { __presses: presses });
    window.addEventListener('mousedown', (event) => {
      if (event.button === 1) presses.push(event.defaultPrevented);
    });
  });
  await favorite(page, 8401)
    .locator('.run-state-mark')
    .click({ button: 'middle' });
  // The stop button is not part of the link.
  await favorite(page, 8401).locator('.run-stop').click({ button: 'middle' });
  await expect(page.locator('.tray')).toHaveAttribute('data-page', 'overview');

  await openPage(page, 'runs');
  const run = row(page, 8401);
  await run.locator('.run-button').click({ button: 'middle' });
  await expect(run.locator('.run-button')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await run.locator('.run-button').click();
  await run.getByText('Konto', { exact: true }).click({ button: 'middle' });
  // Its own link still opens once, not once more for the row.
  await run
    .getByRole('link', { name: 'Auf GitHub öffnen' })
    .click({ button: 'middle' });
  await expect(run.locator('.run-button')).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  expect((await readCalls(page, 'open_run')).map((call) => call.args)).toEqual(
    Array(4).fill({ url: url(8401) }),
  );
  // No press started the browser's autoscroll.
  expect(
    await page.evaluate(
      () => (window as unknown as { __presses: boolean[] }).__presses,
    ),
  ).toEqual([true, true, true, true, true]);
  expect(page.context().pages()).toHaveLength(1);
});

test('letters stay with the open menu; a click elsewhere closes it, a right click moves it', async ({
  page,
}) => {
  await openNative(page, { pins: PINS });
  const search = page.locator('.search-field input');
  await favorite(page, 8402).locator('.pin-open').click({ button: 'right' });
  await expect(item(page, 'Auf GitHub öffnen')).toBeFocused();
  await page.keyboard.press('w');
  await expect(search).toHaveValue('');
  await expect(item(page, 'Auf GitHub öffnen')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(item(page, 'Link kopieren')).toBeFocused();

  // Inside the menu a right click changes nothing.
  const before = await menuBox(page);
  await item(page, 'Link kopieren').click({ button: 'right' });
  expect(await menuBox(page)).toEqual(before);

  await pressCorner(page, favorite(page, 8401));
  await expect(runMenu(page)).toHaveCount(1);
  await expect(runMenu(page)).toHaveAccessibleName(/#8401$/);
  await expect(item(page, 'Auf GitHub öffnen')).toBeFocused();

  // The repository's menu takes over from it.
  await repoRow(page, 'demo-dev/website-demo')
    .locator('.repository-copy')
    .click({ button: 'right' });
  await expect(page.getByRole('menu')).toHaveCount(1);
  await expect(runMenu(page)).toHaveCount(0);
  await expect(menuButton(page, 'demo-dev/website-demo')).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await favorite(page, 8401).locator('.pin-open').click({ button: 'right' });
  await expect(runMenu(page)).toBeVisible();
  await page.locator('#section-repos').click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.keyboard.press('w');
  await expect(search).toHaveValue('w');
});

for (const list of ['overview', 'runs'] as const)
  test(`a press on the menu’s own row closes it and does what it always does (${list})`, async ({
    page,
  }) => {
    await openNative(page);
    await openPage(page, list);
    const { button } = listed(page, list, 8401);
    const box = (await button.boundingBox())!;
    // The menu opens below the pointer: every next press is above the last.
    const [low, middle, high] = [box.height - 3, box.height / 2, 3].map(
      (y) => ({ x: box.x + 9, y: box.y + y }),
    ) as [Point, Point, Point];

    // A second right click opens it anew, where the pointer is now.
    await page.mouse.click(low.x, low.y, { button: 'right' });
    await expect(item(page, 'Auf GitHub öffnen')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.mouse.click(middle.x, middle.y, { button: 'right' });
    await expect(runMenu(page)).toHaveCount(1);
    await expect(item(page, 'Auf GitHub öffnen')).toBeFocused();
    const menu = await menuBox(page);
    // At the pointer, as far as the panel's right edge leaves room.
    const panel = (await page.locator('.tray').boundingBox())!;
    const right = panel.x + panel.width - 8 - menu.width;
    expect(menu.x).toBeCloseTo(Math.min(middle.x, right), 0);
    expect(menu.y).toBeCloseTo(middle.y, 0);

    // A middle click opens the run and leaves focus on the row.
    await page.mouse.click(high.x, high.y, { button: 'middle' });
    await expect(runMenu(page)).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect
      .poll(() => readCalls(page, 'open_run'))
      .toEqual([{ cmd: 'open_run', args: { url: url(8401) } }]);
    await expect(page.locator('.run.expanded')).toHaveCount(0);

    // A left click shows the run's details, from the overview in the Verlauf.
    await page.mouse.click(middle.x, middle.y, { button: 'right' });
    await expect(runMenu(page)).toBeVisible();
    await page.mouse.click(high.x, high.y);
    await expect(runMenu(page)).toHaveCount(0);
    await expect(page.locator('.tray')).toHaveAttribute('data-page', 'runs');
    const details = row(page, 8401).locator('.run-button');
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    await expect(details).toBeFocused();
    await page.keyboard.press('w');
    await expect(page.locator('.search-field input')).toHaveValue('w');
  });

test('an open menu closes when the window changes its size', async ({
  page,
}) => {
  await page.setViewportSize({ width: 700, height: 760 });
  await openNative(page);
  const button = favorite(page, 8401).locator('.pin-open');
  await pressCorner(page, favorite(page, 8401));
  await expect(item(page, 'Auf GitHub öffnen')).toBeFocused();
  await page.setViewportSize({ width: 360, height: 760 });
  await expect(runMenu(page)).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('the menu stays inside the panel and follows its row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 560 });
  await openNative(page, { history: 12 });

  // By key: under the row, right edges aligned.
  const pin = favorite(page, 8401);
  await pin.locator('.run-state-mark').focus();
  await page.keyboard.press('Shift+F10');
  await expect(runMenu(page)).toBeVisible();
  const pinBox = (await pin.boundingBox())!;
  let box = await menuBox(page);
  expect(box.y).toBeCloseTo(pinBox.y + pinBox.height + 4, 0);
  expect(box.x + box.width).toBeCloseTo(pinBox.x + pinBox.width, 0);
  await page.keyboard.press('Escape');

  await openPage(page, 'runs');
  // At the pointer near the right edge: moved in, still at its height.
  const first = row(page, 8401);
  let at = await pressCorner(page, first);
  await expect(runMenu(page)).toBeVisible();
  box = await menuBox(page);
  expect(box.y).toBeCloseTo(at.y, 0);
  expect(box.x + box.width).toBeCloseTo(352, 0);

  // Scrolling keeps it at its row; out of sight it closes without a jump.
  await scrollBody(page, 60);
  await expect
    .poll(async () => {
      const line = (await first.boundingBox())!;
      return Math.round((await menuBox(page)).y - line.y - line.height);
    })
    .toBe(4);
  await scrollBody(page, 700);
  await expect(runMenu(page)).toHaveCount(0);
  await expect(first.locator('.run-button')).toBeFocused();
  expect(
    await page.locator('.content').evaluate((node) => node.scrollTop),
  ).toBeGreaterThan(300);

  // At the bottom it opens upwards.
  await scrollBody(page, 9999);
  at = await pressCorner(page, page.locator('article.run').last());
  await expect(runMenu(page)).toBeVisible();
  box = await menuBox(page);
  expect(box.y + box.height).toBeCloseTo(at.y, 0);
});

test('a run that leaves the list takes its open menu along; focus goes to the neighbour, then to the title', async ({
  page,
}) => {
  const mock = await openNative(page);
  await openPage(page, 'runs');
  await page.getByRole('button', { name: /^Aktiv/ }).click();
  await row(page, 8401).locator('.run-button').click({ button: 'right' });
  await expect(item(page, 'Auf GitHub öffnen')).toBeFocused();
  // An unchanged refresh leaves the menu open.
  await page.keyboard.press('F5');
  await expect
    .poll(async () => (await readCalls(page, 'refresh_snapshot')).length)
    .toBe(1);
  await expect(item(page, 'Auf GitHub öffnen')).toBeFocused();
  await mock.configure({ completed: 8401 });
  await page.keyboard.press('F5');
  await expect(row(page, 8401)).toHaveCount(0);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(row(page, 8402).locator('.run-button')).toBeFocused();

  await page.keyboard.press('Shift+F10');
  await expect(item(page, 'Auf GitHub öffnen')).toBeFocused();
  await mock.configure({ patch: { runs: [] } });
  await page.keyboard.press('F5');
  await expect(page.locator('article.run')).toHaveCount(0);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.locator('.page-title')).toBeFocused();
});

test('in the Verlauf the focus follows an ended run to its new row', async ({
  page,
}) => {
  const mock = await openNative(page);
  await openPage(page, 'runs');
  await row(page, 8401).locator('.run-button').click({ button: 'right' });
  await expect(item(page, 'Auf GitHub öffnen')).toBeFocused();
  await mock.configure({ completed: 8401 });
  await page.keyboard.press('F5');
  await expect(row(page, 8401)).toContainText('Erfolgreich');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(row(page, 8401).locator('.run-button')).toBeFocused();
});

test('the web view’s own menu opens only on text fields and selected text', async ({
  page,
}) => {
  await openNative(page);
  await watchWebMenu(page);
  for (const chrome of [
    '.brand',
    '.app-footer',
    '#section-repos',
    '#section-favorites',
  ])
    await test.step(chrome, async () => {
      await page.locator(chrome).first().click({ button: 'right' });
      expect(await webMenuClosed(page)).toBe(true);
    });
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.locator('.search-field input').click({ button: 'right' });
  expect(await webMenuClosed(page)).toBe(false);

  await openPage(page, 'runs');
  await row(page, 8401).locator('.run-button').click();
  const facts = row(page, 8401).locator('.run-fact strong');
  await facts.first().dblclick();
  expect(await selected(page)).not.toBe('');
  await facts.first().click({ button: 'right' });
  expect(await webMenuClosed(page)).toBe(false);
  await expect(page.getByRole('menu')).toHaveCount(0);
  // Beside the selected text the run's menu opens.
  await facts.nth(1).click({ button: 'right' });
  expect(await webMenuClosed(page)).toBe(true);
  await expect(runMenu(page)).toBeVisible();
  await page.keyboard.press('Escape');

  const dialog = await openConnection(page);
  await dialog
    .getByRole('radio', { name: /Fine-grained/ })
    .click({ button: 'right' });
  expect(await webMenuClosed(page)).toBe(true);
  await dialog.getByRole('radio', { name: /Fine-grained/ }).check();
  await dialog.getByRole('button', { name: 'Weiter', exact: true }).click();
  await dialog.getByRole('textbox').click({ button: 'right' });
  expect(await webMenuClosed(page)).toBe(false);
  await dialog.locator('.modal-heading').click({ button: 'right' });
  expect(await webMenuClosed(page)).toBe(true);
});

test('in the browser demo the page keeps its own menu', async ({ page }) => {
  await page.goto('/');
  await watchWebMenu(page);
  await page.locator('.app-footer').click({ button: 'right' });
  expect(await webMenuClosed(page)).toBe(false);
});
