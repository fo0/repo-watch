import { expect, test } from './support/test';
import { notice, openNative } from './support/nativeRepos';
import { readCalls } from './support/tauriMock';

/** The fixture was read at 08:42 UTC; the clock runs on from NOW. */
const NOW = Date.parse('2026-11-01T12:00:00Z');

test('a panel that comes back reads GitHub at once, quietly and not in a burst', async ({
  page,
}) => {
  await page.clock.setFixedTime(NOW);
  const mock = await openNative(page);
  const focus = () =>
    page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const reads = async () => (await readCalls(page, 'refresh_snapshot')).length;

  // Right after the start the worker reads anyway.
  await focus();
  expect(await reads()).toBe(0);

  await mock.configure({
    patch: { updatedAt: new Date(NOW + 60_000).toISOString() },
  });
  await page.clock.setFixedTime(NOW + 60_000);
  await focus();
  await expect.poll(reads).toBe(1);
  // The rows and the footer follow; no notice says so.
  const stamp = await page.evaluate(
    (at) =>
      new Date(at).toLocaleTimeString('de-DE', {
        hour: '2-digit',
        minute: '2-digit',
      }),
    NOW + 60_000,
  );
  await expect(page.locator('.app-footer')).toContainText(`Stand ${stamp}`);
  await expect(notice(page, 'GitHub-Status aktualisiert.')).toHaveCount(0);

  await page.clock.setFixedTime(NOW + 80_000);
  await focus();
  expect(await reads()).toBe(1);
  await page.clock.setFixedTime(NOW + 91_000);
  await focus();
  await expect.poll(reads).toBe(2);
});
