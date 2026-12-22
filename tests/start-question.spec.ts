import { expect, test, type Page } from './support/test';
import fixture from '../fixtures/demo.json' with { type: 'json' };
import { openPage, templateCard } from './support/demo';
import {
  installTauriMock,
  pushSnapshot,
  readCalls,
  type TauriMock,
} from './support/tauriMock';

type State = {
  /** Inputs `develop` does not declare; the service asks before it drops them. */
  missing: string[];
  /** Holds every answer back while set. */
  hold: boolean;
  offline: boolean;
};

/**
 * Labelled IPC mock of the native shell on the Favoriten page: the favorite
 * „Windows build“ starts on `develop`, whose workflow file is older.
 */
async function openFavorites(page: Page): Promise<TauriMock<State>> {
  const mock = await installTauriMock<{ fixture: typeof fixture }, State>(
    page,
    ({ fixture }, state) => {
      const snapshot = () => ({
        ...structuredClone(fixture),
        mode: 'live',
        stale: false,
        connectivity: state.offline ? 'offline' : 'online',
        message: undefined,
        pins: fixture.pins.map((pin) => ({ ...pin, ref: 'develop' })),
      });
      return async (cmd, args) => {
        if (cmd === 'snapshot' || cmd === 'refresh_snapshot') return snapshot();
        if (cmd !== 'dispatch_workflow') return null;
        while (state.hold) await new Promise((done) => setTimeout(done, 20));
        const { leaveOut } = args!.request as { leaveOut?: string[] };
        if (state.missing.every((name) => leaveOut?.includes(name)))
          return { state: 'accepted', runId: 9001, message: 'Mock-Run #9001.' };
        const names = state.missing.join(', ');
        return {
          state: 'rejected',
          message: `„develop“ kennt nicht: ${names}. Es wurde nichts gestartet.`,
          leftOut: state.missing,
        };
      };
    },
    {
      arg: { fixture },
      state: { missing: ['dry_run'], hold: false, offline: false },
    },
  );
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  await page.goto('/');
  await openPage(page, 'favorites');
  return mock;
}
async function openDialog(page: Page) {
  await templateCard(page, 'Windows build').locator('.pin-open').click();
  return page.getByRole('dialog', { name: 'Workflow starten' });
}
type Request = { ref: string; inputs: object; leaveOut?: string[] };
const requests = async (page: Page) =>
  (await readCalls(page, 'dispatch_workflow')).map(
    ({ args }) => args!.request as Request,
  );
const WITHOUT = 'Ohne diese Eingabe starten';

test('the dialog asks and starts the form as it is now without the input', async ({
  page,
}) => {
  const mock = await openFavorites(page);
  const dialog = await openDialog(page);
  const start = dialog.getByRole('button', { name: 'Workflow starten' });
  await start.click();
  const outcome = dialog.locator('.outcome');
  await expect(outcome).toBeFocused();
  await expect(outcome).toContainText('Noch nicht gestartet');
  await expect(outcome).toContainText(
    '„develop“ kennt nicht: dry_run. Es wurde nichts gestartet.',
  );
  const without = outcome.getByRole('button', { name: WITHOUT });
  await dialog.getByLabel('Version', { exact: true }).fill('2.0.0');

  // Off for the same reason as the start button.
  await mock.configure({ offline: true });
  await pushSnapshot(page);
  await expect(without).toBeDisabled();
  await expect(without).toHaveAccessibleDescription(
    'Offline – Starts sind deaktiviert',
  );
  await without.click({ force: true });
  await mock.configure({ offline: false, hold: true });
  await pushSnapshot(page);

  // A held Enter is one press: the start button takes focus and is off.
  await without.focus();
  for (let press = 0; press < 4; press++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(without).toHaveCount(0);
  await expect(dialog.locator('.primary-button')).toBeFocused();
  await expect(dialog.locator('.primary-button')).toBeDisabled();
  await mock.configure({ hold: false });
  await expect(outcome).toContainText('Mock-Run #9001.');
  await expect(outcome).toBeFocused();
  expect(await requests(page)).toMatchObject([
    { ref: 'develop', inputs: { version: '0.1.0', dry_run: true } },
    {
      ref: 'develop',
      inputs: { version: '2.0.0', dry_run: true },
      leaveOut: ['dry_run'],
    },
  ]);
  expect((await requests(page))[0]).not.toHaveProperty('leaveOut');
});

test('another target or closing drops the question', async ({ page }) => {
  await openFavorites(page);
  const dialog = await openDialog(page);
  await dialog.getByRole('button', { name: 'Workflow starten' }).click();
  const without = page.getByRole('button', { name: WITHOUT });
  await expect(without).toBeVisible();
  await dialog.getByLabel('Branch oder Tag').selectOption('main');
  await expect(without).toHaveCount(0);

  await dialog.getByLabel('Branch oder Tag').selectOption('develop');
  await dialog.getByRole('button', { name: 'Workflow starten' }).click();
  await expect(without).toBeVisible();
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(without).toHaveCount(0);
  // Nothing started: the dialog preselects no ref for the workflow.
  expect(
    await page.evaluate(() => localStorage.getItem('repowatch.lastRefs.v1')),
  ).toBeNull();
});

test('a dialog closed before the answer leaves the question to the banner', async ({
  page,
}) => {
  const mock = await openFavorites(page);
  await mock.configure({ hold: true });
  const dialog = await openDialog(page);
  await dialog.getByRole('button', { name: 'Workflow starten' }).click();
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await mock.configure({ hold: false });
  const notice = page.locator('.notice-banner.warning');
  await expect(notice).toHaveText(/Desktop build: „develop“ kennt nicht/);
  await notice.getByRole('button', { name: WITHOUT }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Desktop build: Mock-Run' }),
  ).toBeVisible();
  expect(await requests(page)).toHaveLength(2);
});

test('the direct start of a favorite asks in the banner; one press sends once', async ({
  page,
}) => {
  const mock = await openFavorites(page);
  await templateCard(page, 'Windows build').locator('.pin-start').click();
  const question = page
    .getByRole('status')
    .filter({ hasText: /Windows build: „develop“ kennt nicht: dry_run/ });
  const without = question.getByRole('button', { name: WITHOUT });
  await expect(without).toBeVisible();
  expect(await requests(page)).toHaveLength(1);

  await mock.configure({ offline: true });
  await pushSnapshot(page);
  await expect(without).toBeDisabled();
  await expect(without).toHaveAccessibleDescription(
    'Offline – Starts sind deaktiviert',
  );
  await mock.configure({ offline: false });
  await pushSnapshot(page);
  await expect(without).toBeEnabled();

  // A held Enter is one press, also when the service asks once more.
  await mock.configure({ missing: ['dry_run', 'version'] });
  await without.focus();
  for (let press = 0; press < 4; press++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  const again = page.getByRole('button', {
    name: 'Ohne diese Eingaben starten',
  });
  await expect(again).toBeVisible();
  // Focus is not dropped to the page with the button.
  await expect(page.locator('[data-focus-landing]')).toBeFocused();
  expect(await requests(page)).toHaveLength(2);
  await again.dblclick();
  await expect(
    page.getByRole('status').filter({ hasText: 'Windows build: Mock-Run' }),
  ).toBeVisible();
  await expect(question).toHaveCount(0);
  expect((await requests(page)).map((request) => request.leaveOut)).toEqual([
    undefined,
    ['dry_run'],
    ['dry_run', 'version'],
  ]);
});
