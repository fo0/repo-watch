import fixture from '../fixtures/demo.json' with { type: 'json' };
import { expect, test, type Locator, type Page } from './support/test';
import { expectPage, maximizeButton, openPage } from './support/demo';
import { installTauriMock, readCalls } from './support/tauriMock';

const liveSection = (page: Page) =>
  page.getByRole('region', { name: 'Läuft gerade', exact: true });
const stop = (page: Page, id: number) =>
  page.locator(`.live-row [data-cancel-run="${id}"]`);
/** The confirming click, once the armed button takes it (`CONFIRM_GUARD_MS`). */
async function confirm(page: Page, button: Locator) {
  await page.clock.runFor(500);
  await button.click();
}
const RUN = 'demo-dev/launch-kit-demo · Desktop build #8401';

test.describe('demo', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    await expect(maximizeButton(page, 'runs')).toBeVisible();
  });

  test('„Läuft gerade“ cancels a run with two clicks on its stop button', async ({
    page,
  }) => {
    const button = stop(page, 8401);
    await expect(button).toHaveAccessibleName(`${RUN} abbrechen`);
    await expect(button).toHaveAttribute('title', 'Run abbrechen');
    // Every open demo run belongs to a repository with write access.
    await expect(liveSection(page).locator('.run-stop')).toHaveCount(3);

    await button.click();
    await expect(button).toHaveText('Abbrechen?');
    await expect(button).toHaveAccessibleName(`${RUN} wirklich abbrechen?`);
    // The first click never cancels; the row is still there.
    await expect(
      liveSection(page).locator(
        '[data-focus-key="run:demo-personal-kit:8401"]',
      ),
    ).toBeVisible();

    await confirm(page, button);
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'Abbruch von #8401 angefordert.' }),
    ).toBeVisible();
    await expect(
      liveSection(page).locator(
        '[data-focus-key="run:demo-personal-kit:8401"]',
      ),
    ).toHaveCount(0);
    await openPage(page, 'runs');
    await expect(
      page.locator('article.run').filter({ hasText: '#8401' }),
    ).toContainText('Abgebrochen');
  });

  test('a double-click only arms the stop button', async ({ page }) => {
    const button = stop(page, 8401);
    await button.dblclick();
    await expect(button).toHaveText('Abbrechen?');
    // Past the demo's latency: nothing was cancelled.
    await page.clock.runFor(1000);
    await expect(button).toHaveText('Abbrechen?');
    // The ignored click left the 4 s of the first one running.
    await page.clock.runFor(3000);
    await expect(button).toHaveAccessibleName(`${RUN} abbrechen`);
  });

  test('a slow double-click only arms the stop button; the next click cancels', async ({
    page,
  }) => {
    const button = stop(page, 8401);
    await button.click();
    await expect(button).toHaveText('Abbrechen?');
    // Windows can be set to a double-click time above the guard's 500 ms.
    await page.clock.runFor(800);
    await button.dispatchEvent('click', { detail: 2 });
    await page.clock.runFor(1000);
    await expect(button).toHaveText('Abbrechen?');
    await button.click();
    await page.clock.runFor(1000);
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'Abbruch von #8401 angefordert.' }),
    ).toBeVisible();
  });

  for (const view of ['Läuft gerade', 'Verlauf'] as const)
    test(`a held Enter only arms the stop button; the next press cancels (${view})`, async ({
      page,
    }) => {
      if (view === 'Verlauf') {
        await openPage(page, 'runs');
        await page
          .locator('article.run')
          .filter({ hasText: '#8403' })
          .locator('.run-button')
          .click();
      }
      const button =
        view === 'Verlauf' ? page.locator('.run-cancel') : stop(page, 8403);
      const cancelled = page
        .getByRole('status')
        .filter({ hasText: 'Abbruch von #8403 angefordert.' });
      await button.focus();
      await page.keyboard.down('Enter');
      for (let repeat = 0; repeat < 5; repeat++) {
        await page.clock.runFor(500);
        await page.keyboard.down('Enter');
      }
      await expect(button).toHaveText(/bbrechen\?$/);
      await expect(cancelled).toHaveCount(0);
      await page.keyboard.up('Enter');
      await page.keyboard.press('Enter');
      await page.clock.runFor(1000);
      await expect(cancelled).toBeVisible();
    });

  test('leaving an armed stop button disarms it', async ({ page }) => {
    const button = stop(page, 8402);
    await button.click();
    await expect(button).toHaveText('Abbrechen?');
    await page.keyboard.press('Tab');
    await expect(button).not.toHaveText('Abbrechen?');
    await expect(button).toHaveAccessibleName(/abbrechen$/);
  });

  test('Escape disarms an armed stop button and keeps focus on it', async ({
    page,
  }) => {
    const button = stop(page, 8402);
    await button.click();
    await expect(button).toHaveText('Abbrechen?');
    await page.keyboard.press('Escape');
    // Well under ARM_MS (4 s), so the timeout cannot be what disarms it.
    await expect(button).not.toHaveText('Abbrechen?', { timeout: 1000 });
    await expect(button).toHaveAccessibleName(/abbrechen$/);
    await expect(button).toBeFocused();
    // Disarmed, the next click arms again instead of cancelling.
    await button.click();
    await expect(button).toHaveText('Abbrechen?');
  });

  test('an open run’s details in the Verlauf offer „Run abbrechen“', async ({
    page,
  }) => {
    await openPage(page, 'runs');
    const row = page.locator('article.run').filter({ hasText: '#8403' });
    await row.locator('.run-button').click();
    // By class: the accessible name changes once it is armed.
    const cancel = row.locator('.run-cancel');
    await expect(cancel).toHaveText('Run abbrechen');
    await cancel.click();
    await expect(cancel).toHaveText('Wirklich abbrechen?');
    await confirm(page, cancel);
    await expect(row.locator('.run-status')).toHaveText('Abgebrochen');
    // A completed run offers no cancel.
    await expect(row.getByRole('button', { name: /abbrechen/i })).toHaveCount(
      0,
    );
  });

  test('Escape disarms an armed „Run abbrechen“ and stays in the Verlauf', async ({
    page,
  }) => {
    await openPage(page, 'runs');
    const row = page.locator('article.run').filter({ hasText: '#8403' });
    await row.locator('.run-button').click();
    const cancel = row.locator('.run-cancel');
    await cancel.click();
    await expect(cancel).toHaveText('Wirklich abbrechen?');
    await page.keyboard.press('Escape');
    // Well under ARM_MS (4 s), so the timeout cannot be what disarms it.
    await expect(cancel).toHaveText('Run abbrechen', { timeout: 1000 });
    await expect(cancel).toBeFocused();
    // The key disarmed the button instead of leaving the page.
    await expectPage(page, 'runs');
    // Disarmed, the next click arms again instead of cancelling.
    await cancel.click();
    await expect(cancel).toHaveText('Wirklich abbrechen?');
  });
});

test('natively the stop button sends exactly one cancel_run for the run', async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  await installTauriMock<typeof fixture, { cancelled: number }>(
    page,
    (fixture, state) => {
      const snapshot = {
        ...structuredClone(fixture),
        mode: 'live',
        stale: false,
        connectivity: 'online',
        message: undefined,
      };
      return (cmd) => {
        if (cmd === 'snapshot' || cmd === 'refresh_snapshot')
          return structuredClone(snapshot);
        if (cmd === 'cancel_run') {
          state.cancelled++;
          return structuredClone(snapshot);
        }
        return null;
      };
    },
    { arg: fixture, state: { cancelled: 0 } },
  );
  await page.clock.install();
  await page.goto('/');
  const button = stop(page, 8401);
  await button.click();
  await confirm(page, button);
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Abbruch von #8401 angefordert.' }),
  ).toBeVisible();
  // Accepted is not cancelled: the run stays „wird abgebrochen“ until a
  // snapshot reports it closed.
  await expect(button).toHaveAccessibleName(`${RUN} wird abgebrochen`);
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  // A press while it is cancelling sends nothing more.
  await button.dispatchEvent('click');
  expect(await readCalls(page, 'cancel_run')).toEqual([
    { cmd: 'cancel_run', args: { repoId: 'demo-personal-kit', runId: 8401 } },
  ]);
});
