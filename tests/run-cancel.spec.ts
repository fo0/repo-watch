import fixture from '../fixtures/demo.json' with { type: 'json' };
import { expect, test, type Locator, type Page } from './support/test';
import { expectPage, openPage } from './support/demo';
import { repoRow } from './support/nativeRepos';
import { installTauriMock, readCalls } from './support/tauriMock';

/**
 * Cancelling a run where a row shows it: the demo's answer, and „Run
 * abbrechen“ in the details of a run in the Verlauf. The stop of a favorite
 * and of a workflow row: `favorite-stop.spec.ts`, `workflow-runs.spec.ts`.
 */
const RUN = 'demo-dev/launch-kit-demo · Desktop build #8401';
/** The confirming click counts from here on (`CONFIRM_GUARD_MS`). */
const GUARD = 500;

const run = (page: Page, id: number) =>
  page.locator('article.run').filter({ hasText: `#${id}` });
/** The Verlauf with the details of one run; its button changes its name. */
async function openDetails(page: Page, id: number) {
  await openPage(page, 'runs');
  await run(page, id).locator('.run-button').click();
  return run(page, id).locator('.run-cancel');
}
/** The confirming click, and time for the demo's answer. */
async function confirm(page: Page, button: Locator) {
  await page.clock.runFor(GUARD);
  await button.click();
  await page.clock.runFor(1000);
}
const requested = (page: Page, id: number) =>
  page
    .getByRole('status')
    .filter({ hasText: `Abbruch von #${id} angefordert.` });

test.describe('demo', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    await expect(
      page.getByRole('button', { name: 'Einstellungen', exact: true }),
    ).toBeEnabled();
    await page.clock.pauseAt(Date.now() + 60_000);
  });

  test('a workflow row cancels its run with two clicks; every list shows its end', async ({
    page,
  }) => {
    const kit = repoRow(page, 'demo-dev/launch-kit-demo');
    await kit.locator('.repository-toggle').click();
    // Every open demo run belongs to a repository with write access.
    await expect(kit.locator('.run-stop')).toHaveCount(2);
    const button = kit.locator('[data-cancel-run="8401"]');
    await expect(button).toHaveAccessibleName(`${RUN} abbrechen`);
    await expect(button).toHaveAttribute('title', 'Run abbrechen');
    await button.click();
    await expect(button).toHaveText('Abbrechen?');
    await expect(button).toHaveAccessibleName(`${RUN} wirklich abbrechen?`);
    await confirm(page, button);
    await expect(requested(page, 8401)).toBeVisible();
    // The favorite of the same run shows it, too, and can start again.
    await expect(page.locator('[data-cancel-run="8401"]')).toHaveCount(0);
    await expect(page.locator('.pin-row .pin-start')).toBeVisible();
    await openPage(page, 'runs');
    await expect(run(page, 8401)).toContainText('Abgebrochen');
  });

  test('a double-click, also a slow one, only arms „Run abbrechen“; the next click cancels', async ({
    page,
  }) => {
    const button = await openDetails(page, 8401);
    await button.dblclick();
    await expect(button).toHaveText('Wirklich abbrechen?');
    // Windows can be set to a double-click time above the guard's 500 ms.
    await page.clock.runFor(800);
    await button.dispatchEvent('click', { detail: 2 });
    // Past the demo's latency: nothing was cancelled.
    await page.clock.runFor(1000);
    await expect(button).toHaveText('Wirklich abbrechen?');
    // The ignored clicks left the 4 s of the first one running.
    await page.clock.runFor(2500);
    await expect(button).toHaveText('Run abbrechen');

    await button.click();
    await confirm(page, button);
    await expect(requested(page, 8401)).toBeVisible();
  });

  test('a held Enter only arms „Run abbrechen“; the next press cancels', async ({
    page,
  }) => {
    const button = await openDetails(page, 8403);
    await button.focus();
    await page.keyboard.down('Enter');
    for (let repeat = 0; repeat < 5; repeat++) {
      await page.clock.runFor(500);
      await page.keyboard.down('Enter');
    }
    await expect(button).toHaveText('Wirklich abbrechen?');
    await expect(requested(page, 8403)).toHaveCount(0);
    await page.keyboard.up('Enter');
    await page.keyboard.press('Enter');
    await page.clock.runFor(1000);
    await expect(requested(page, 8403)).toBeVisible();
  });

  test('leaving an armed „Run abbrechen“ disarms it', async ({ page }) => {
    const button = await openDetails(page, 8402);
    await button.click();
    await expect(button).toHaveText('Wirklich abbrechen?');
    await page.keyboard.press('Shift+Tab');
    await expect(button).toHaveText('Run abbrechen');
  });

  test('an open run’s details in the Verlauf offer „Run abbrechen“', async ({
    page,
  }) => {
    const cancel = await openDetails(page, 8403);
    const row = run(page, 8403);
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
    const cancel = await openDetails(page, 8403);
    await cancel.click();
    await expect(cancel).toHaveText('Wirklich abbrechen?');
    await page.keyboard.press('Escape');
    // The clock stands, so the timeout cannot be what disarms it.
    await expect(cancel).toHaveText('Run abbrechen');
    await expect(cancel).toBeFocused();
    // The key disarmed the button instead of leaving the page.
    await expectPage(page, 'runs');
    // Disarmed, the next click arms again instead of cancelling.
    await cancel.click();
    await expect(cancel).toHaveText('Wirklich abbrechen?');
  });
});

test('natively „Run abbrechen“ sends exactly one cancel_run for the run', async ({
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
  const button = await openDetails(page, 8401);
  await page.clock.pauseAt(Date.now() + 60_000);
  await button.click();
  await page.clock.runFor(GUARD);
  await button.click();
  await expect(requested(page, 8401)).toBeVisible();
  // Accepted is not cancelled: the run stays „wird abgebrochen“ until a
  // snapshot reports it closed.
  await expect(button).toHaveText('Wird abgebrochen …');
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  // A press while it is cancelling sends nothing more.
  await button.dispatchEvent('click');
  expect(await readCalls(page, 'cancel_run')).toEqual([
    { cmd: 'cancel_run', args: { repoId: 'demo-personal-kit', runId: 8401 } },
  ]);
});
