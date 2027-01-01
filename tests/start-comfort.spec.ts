import { expect, test } from './support/test';
import { expectPage, openDemoActivity, openLaunch } from './support/demo';
import { openNative } from './support/nativeRepos';
import { pushSnapshot } from './support/tauriMock';

test.beforeEach(async ({ page }) => {
  await openDemoActivity(page);
});

test('the start dialog names an open run of the chosen workflow and ref', async ({
  page,
}) => {
  const dialog = await openLaunch(page);
  const ref = dialog.getByLabel('Branch oder Tag');
  await expect(ref).toHaveValue('main');
  const running = dialog.getByRole('status').filter({
    hasText: 'Läuft bereits',
  });
  await expect(running).toHaveText(/Läuft bereits · #8401/);
  // The demo's open run 8402 belongs to another workflow.
  await ref.selectOption('develop');
  await expect(running).toHaveCount(0);
  await ref.selectOption('main');
  await expect(running).toHaveText(/Läuft bereits · #8401/);
  await running
    .getByRole('button', { name: 'Im Verlauf anzeigen', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectPage(page, 'runs');
  await expect(
    page.locator('[data-run="demo-personal-kit:8401"] .run-button'),
  ).toHaveAttribute('aria-expanded', 'true');
});

test('the start dialog preselects the ref of the last start of a workflow', async ({
  page,
}) => {
  let dialog = await openLaunch(page);
  await dialog.getByLabel('Branch oder Tag').selectOption('v0.1.0');
  await dialog.getByRole('button', { name: 'Start simulieren' }).click();
  await expect(
    dialog.getByText('Simulierter Start angenommen', { exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  dialog = await openLaunch(page);
  await expect(dialog.getByLabel('Workflow', { exact: true })).toHaveValue(
    '101',
  );
  await expect(dialog.getByLabel('Branch oder Tag')).toHaveValue('v0.1.0');
  // Another workflow keeps its default branch; going back restores the ref.
  const workflow = dialog.getByLabel('Workflow', { exact: true });
  await workflow.selectOption('102');
  await expect(dialog.getByLabel('Branch oder Tag')).toHaveValue('main');
  await workflow.selectOption('101');
  await expect(dialog.getByLabel('Branch oder Tag')).toHaveValue('v0.1.0');
});

test('focus stays in the start dialog when the run its hint names ends', async ({
  page,
}) => {
  const mock = await openNative(page);
  const dialog = await openLaunch(page);
  const running = dialog.getByRole('status').filter({
    hasText: 'Läuft bereits',
  });
  const show = running.getByRole('button', { name: 'Im Verlauf anzeigen' });
  await show.focus();
  // A refresh that changes nothing leaves the button and its focus alone.
  await pushSnapshot(page);
  await expect(show).toBeFocused();
  await mock.configure({ completed: 8401 });
  await pushSnapshot(page);
  await expect(running).toHaveCount(0);
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(
    dialog.getByRole('button', { name: 'Dialog schließen' }),
  ).toBeFocused();
});
