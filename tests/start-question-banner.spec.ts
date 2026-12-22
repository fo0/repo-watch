import { expect, test, type Page } from './support/test';
import { accountMenuButton, templateCard } from './support/demo';
import {
  favorite,
  openFavorites,
  requests,
  siteFavorite,
  WITHOUT,
} from './support/startQuestion';
import { pushSnapshot } from './support/tauriMock';

/** The banner of a favorite's direct start that asks. */
const questions = (page: Page) =>
  page.locator('.notice-banner.warning').filter({ hasText: /kennt nicht/ });

test('a changed favorite turns its question off; its next start sends the new values', async ({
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
  await expect(questions(page)).toContainText('Es wurde nichts gestartet.');
  await expect(without).toBeDisabled();
  await expect(without).toHaveAccessibleDescription(
    'Favoriten dieses Workflows haben sich inzwischen geändert.',
  );
  await without.click({ force: true });
  expect(await requests(page)).toHaveLength(1);

  // Past the favorite's cooldown after its last start.
  await page.clock.runFor(2000);
  await card.locator('.pin-start').click();
  await expect(without).toBeEnabled();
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

test('two favorites of the same name ask with their repository first', async ({
  page,
}) => {
  const mock = await openFavorites(page);
  const pins = [favorite, siteFavorite];
  await mock.configure({
    pins: pins.map((pin) => ({ ...pin, label: 'Release' })),
  });
  await pushSnapshot(page);
  const cards = templateCard(page, 'Release');
  await cards.nth(0).locator('.pin-start').click();
  await expect(questions(page)).toHaveCount(1);
  await cards.nth(1).locator('.pin-start').click();
  await expect(questions(page).locator('> span')).toHaveText([
    /^\s*launch-kit-demo · Release: „develop“ kennt nicht/,
    /^\s*website-demo · Release: „develop“ kennt nicht/,
  ]);
  await questions(page)
    .filter({ hasText: 'website-demo' })
    .getByRole('button', { name: WITHOUT })
    .click();
  await expect(questions(page)).toHaveCount(1);
  await expect(questions(page)).toContainText('launch-kit-demo');
  expect((await requests(page)).at(-1)).toMatchObject({
    repoId: 'demo-personal-site',
    leaveOut: ['dry_run'],
  });
});

test('a question offers its start only while its account is shown', async ({
  page,
}) => {
  await openFavorites(page);
  const choose = async (login: RegExp) => {
    await accountMenuButton(page).click();
    await page.getByRole('menuitemradio', { name: login }).click();
  };
  await templateCard(page, 'Windows build').locator('.pin-start').click();
  const without = questions(page).getByRole('button', { name: WITHOUT });
  await expect(without).toBeVisible();
  await choose(/team-demo/);
  await expect(without).toHaveCount(0);
  await expect(questions(page)).toBeVisible();
  await choose(/demo-dev/);
  await expect(without).toBeVisible();
  expect(await requests(page)).toHaveLength(1);
});

test('closing a notice by key never starts what the next one asks about', async ({
  page,
}) => {
  const mock = await openFavorites(page);
  await mock.configure({ pins: [favorite, siteFavorite] });
  await pushSnapshot(page);
  const starts = page.locator('.pin-row .pin-start');
  await starts.nth(0).click();
  await expect(questions(page)).toHaveCount(1);
  await starts.nth(1).click();
  await expect(questions(page)).toHaveCount(2);
  const close = questions(page).getByRole('button', {
    name: 'Meldung schließen',
  });

  // One held press closes one notice; focus moves to the next one's close.
  await close.first().focus();
  for (let press = 0; press < 4; press++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(questions(page)).toHaveCount(1);
  await expect(close).toBeFocused();
  // The next press closes that one, too.
  await page.keyboard.press('Enter');
  await expect(questions(page)).toHaveCount(0);
  expect(await requests(page)).toHaveLength(2);
});

test('a key held since before it reached a question starts nothing', async ({
  page,
}) => {
  await openFavorites(page);
  await templateCard(page, 'Windows build').locator('.pin-start').click();
  const without = questions(page).getByRole('button', { name: WITHOUT });
  await expect(without).toBeVisible();
  for (const key of ['Enter', 'Space']) {
    // Pressed on the page's title, then repeated on the button.
    await page.locator('[data-focus-landing]').focus();
    await page.keyboard.down(key);
    await without.focus();
    for (let repeat = 0; repeat < 3; repeat++) await page.keyboard.down(key);
    await page.keyboard.up(key);
    await expect(without).toBeFocused();
  }
  expect(await requests(page)).toHaveLength(1);
});
