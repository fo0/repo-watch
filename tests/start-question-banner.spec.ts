import { expect, test, type Page } from './support/test';
import { templateCard } from './support/demo';
import { openFavorites, requests, WITHOUT } from './support/startQuestion';

/** The banner of a favorite's direct start that asks. */
const questions = (page: Page) =>
  page.locator('.notice-banner.warning').filter({ hasText: /kennt nicht/ });

test('a changed favorite ends its question; its next start sends the new values', async ({
  page,
}) => {
  await openFavorites(page);
  await page.clock.install();
  const card = templateCard(page, 'Windows build');
  await card.locator('.pin-start').click();
  const without = questions(page).getByRole('button', { name: WITHOUT });
  await expect(without).toBeVisible();

  await card.locator('.pin-edit').click();
  const dialog = page.getByRole('dialog', { name: 'Workflow starten' });
  await dialog.getByLabel('Version', { exact: true }).fill('2.0.0');
  await dialog.getByRole('button', { name: 'Favorit aktualisieren' }).click();
  await expect(
    dialog.getByText('„Windows build“ als Favorit gespeichert.'),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(questions(page)).toHaveCount(0);

  // Past the favorite's cooldown after its last start.
  await page.clock.runFor(2000);
  await card.locator('.pin-start').click();
  await without.click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Mock-Run #9001.' }),
  ).toBeVisible();
  expect(await requests(page)).toMatchObject([
    { inputs: { version: '0.1.0' } },
    { inputs: { version: '2.0.0' } },
    { inputs: { version: '2.0.0' }, leaveOut: ['dry_run'] },
  ]);
});
