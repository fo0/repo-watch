import { expect, test, type Page } from './support/test';
import { openPage } from './support/demo';
import { menuButton, openNative, repoRow } from './support/nativeRepos';

/**
 * Rows that change their place while the user is in the list: a refresh (F5)
 * reports a newer push or a completed run.
 */
const names = (page: Page) => page.locator('.repository-card .repository-name');
const scrollTop = (page: Page) =>
  page.locator('.content').evaluate((node) => node.scrollTop);
const scrollToEnd = (page: Page) =>
  page.locator('.content').evaluate((node) => {
    node.scrollTop = node.scrollHeight;
    return node.scrollTop;
  });

test('a focused repository row that moves out of sight does not scroll the list', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 500 });
  const mock = await openNative(page, { more: 14 });
  await openPage(page, 'repos');
  const toggle = repoRow(page, 'demo-dev/bulk-01-demo').locator(
    '.repository-toggle',
  );
  await toggle.focus();
  const before = await scrollToEnd(page);
  await expect(toggle).not.toBeInViewport();

  await mock.configure({ pushed: 'bulk-01-demo' });
  await page.keyboard.press('F5');
  await expect(names(page).first()).toHaveText('demo-dev/bulk-01-demo');
  await expect(toggle).toBeFocused();
  await expect(toggle).not.toBeInViewport();
  expect(await scrollTop(page)).toBeGreaterThanOrEqual(before);
});

test('a focused run that completes out of sight does not scroll the Verlauf', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 500 });
  const mock = await openNative(page, { history: 10 });
  await openPage(page, 'runs');
  const run = page.locator('article.run').filter({ hasText: '#8401' });
  await run.locator('.run-button').focus();
  const before = await scrollToEnd(page);
  await expect(run).not.toBeInViewport();

  await mock.configure({ completed: 8401 });
  await page.keyboard.press('F5');
  await expect(
    page.getByRole('group', { name: 'Abgeschlossen' }).locator(run),
  ).toHaveCount(1);
  await expect(run.locator('.run-button')).toBeFocused();
  await expect(run).not.toBeInViewport();
  expect(await scrollTop(page)).toBeGreaterThanOrEqual(before);
});

for (const [ends, stays] of [
  [8402, 8401],
  [8401, 8402],
])
  test(`focus on a running row that ends moves to the row ${ends === 8402 ? 'below' : 'above'} it, then to the search field`, async ({
    page,
  }) => {
    const mock = await openNative(page);
    const live = (id: number) =>
      page.locator('.live-row').filter({ hasText: `#${id}` });
    await expect(page.locator('.live-row')).toHaveCount(2);
    await live(ends!)
      .getByRole('button', { name: /abbrechen/ })
      .focus();
    await mock.configure({ completed: ends! });
    await page.keyboard.press('F5');
    await expect(live(ends!)).toHaveCount(0);
    await expect(live(stays!).locator('.live-run')).toBeFocused();
    // The only row ends: no neighbour is left.
    await mock.configure({ completed: stays! });
    await page.keyboard.press('F5');
    await expect(live(stays!)).toHaveCount(0);
    await expect(page.getByLabel('Übersicht durchsuchen')).toBeFocused();
  });

/** Opens the „⋯“ menu of a repository row with the keyboard. */
async function openRowMenu(page: Page, name: string) {
  const trigger = menuButton(page, name);
  await trigger.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: `Aktionen für ${name}` });
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  return { trigger, menu };
}
type RowMenu = Awaited<ReturnType<typeof openRowMenu>>;
/** Distance from the button's lower edge to the menu's upper one. */
const gap = async ({ trigger, menu }: RowMenu) => {
  const [button, list] = [
    await trigger.boundingBox(),
    await menu.boundingBox(),
  ];
  return Math.round(list!.y - button!.y - button!.height);
};

for (const [what, pushed] of [
  ['its row moves', 'bulk-02-demo'],
  ['another row moves above it', 'bulk-05-demo'],
] as const)
  test(`an open menu stays at its button and usable when ${what}`, async ({
    page,
  }) => {
    const mock = await openNative(page, { more: 6 });
    await openPage(page, 'repos');
    const row = await openRowMenu(page, 'demo-dev/bulk-02-demo');
    expect(await gap(row)).toBe(4);
    const top = (await row.trigger.boundingBox())!.y;
    await mock.configure({ pushed });
    await page.keyboard.press('F5');
    await expect(names(page).first()).toHaveText(`demo-dev/${pushed}`);
    expect((await row.trigger.boundingBox())!.y).not.toBe(top);
    await expect.poll(() => gap(row)).toBe(4);
    // Its keys still work, and Escape closes it.
    await page.keyboard.press('ArrowDown');
    await expect(
      row.menu.getByRole('menuitem', { name: 'Ausblenden' }),
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(row.menu).toHaveCount(0);
    await expect(row.trigger).toBeFocused();
    // So does a click outside once it is open again.
    await page.keyboard.press('Enter');
    await expect(row.menu).toBeVisible();
    await page.locator('.search-field input').click();
    await expect(row.menu).toHaveCount(0);
  });

test('an open menu whose row moves out of sight closes and does not scroll the list', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 500 });
  const mock = await openNative(page, { more: 12 });
  await openPage(page, 'repos');
  const before = await scrollToEnd(page);
  const { trigger, menu } = await openRowMenu(page, 'demo-dev/bulk-11-demo');
  await mock.configure({ pushed: 'bulk-11-demo' });
  await page.keyboard.press('F5');
  await expect(names(page).first()).toHaveText('demo-dev/bulk-11-demo');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).not.toBeInViewport();
  expect(await scrollTop(page)).toBeGreaterThanOrEqual(before);
});

test('an open menu closes when the window loses focus', async ({ page }) => {
  await openNative(page);
  const { menu } = await openRowMenu(page, 'demo-dev/launch-kit-demo');
  // As the browser reports it: the item stays the active element.
  await page.evaluate(() => {
    document.hasFocus = () => false;
    document.activeElement!.dispatchEvent(
      new FocusEvent('focusout', { bubbles: true }),
    );
  });
  await expect(menu).toHaveCount(0);
});

test('an open menu leaves focus to the element that takes it', async ({
  page,
}) => {
  await openNative(page);
  const { menu } = await openRowMenu(page, 'demo-dev/launch-kit-demo');
  // Assistive technology moves focus without a key, a click or a script.
  const browser = await page.context().newCDPSession(page);
  const { root } = await browser.send('DOM.getDocument');
  const { nodeId } = await browser.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '[aria-keyshortcuts="/ Control+F"]',
  });
  await browser.send('DOM.focus', { nodeId });
  await expect(menu).toHaveCount(0);
  await expect(page.locator('[aria-keyshortcuts="/ Control+F"]')).toBeFocused();
});
