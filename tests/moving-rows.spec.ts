import { expect, test, type Page } from './support/test';
import { openPage } from './support/demo';
import { openNative, repoRow } from './support/nativeRepos';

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
  const mock = await openNative(page, { more: 10 });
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
