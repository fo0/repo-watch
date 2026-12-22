import { expect, test, type Page } from './support/test';
import { templateCard } from './support/demo';
import { openFavorites, requests, WITHOUT } from './support/startQuestion';
import { pushSnapshot } from './support/tauriMock';

async function openDialog(page: Page) {
  await templateCard(page, 'Windows build').locator('.pin-open').click();
  return page.getByRole('dialog', { name: 'Workflow starten' });
}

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
    '„develop“ kennt nicht: „Dry run“. Es wurde nichts gestartet.',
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

test('the second click of a double-click never answers the next question', async ({
  page,
}) => {
  const mock = await openFavorites(page);
  const dialog = await openDialog(page);
  await dialog.getByRole('button', { name: 'Workflow starten' }).click();
  const without = dialog.getByRole('button', { name: WITHOUT });
  await expect(without).toBeVisible();
  // The service asks once more before the second click arrives.
  await mock.configure({ missing: ['dry_run', 'version'] });
  await without.click();
  const again = dialog.getByRole('button', {
    name: 'Ohne diese Eingaben starten',
  });
  await again.hover();
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await expect(again).toBeVisible();
  expect(await requests(page)).toHaveLength(2);
  // A click of its own answers it.
  await again.click();
  await expect(dialog.locator('.outcome')).toContainText('Mock-Run #9001.');
  expect((await requests(page))[2]!.leaveOut).toEqual(['dry_run', 'version']);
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
    .filter({ hasText: /Windows build: „develop“ kennt nicht: „Dry run“/ });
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
