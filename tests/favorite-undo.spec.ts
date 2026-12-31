import { expect, test, type Page } from './support/test';
import {
  maximizeButton,
  openDemoActivity,
  openLaunch,
  openPage,
  templateCard,
} from './support/demo';

test.beforeEach(async ({ page }) => {
  await openDemoActivity(page);
});

const removed = (label: string) =>
  ({ hasText: `Favorit „${label}“ entfernt.` }) as const;

test('„Rückgängig“ restores a removed favorite with its label, inputs and mode', async ({
  page,
}) => {
  await openPage(page, 'favorites');
  const card = templateCard(page, 'Windows build');
  await card
    .getByRole('button', {
      name: 'launch-kit-demo · Windows build aus Favoriten entfernen',
    })
    .click();
  await expect(card).toHaveCount(0);
  const notice = page.getByRole('status').filter(removed('Windows build'));
  await notice.getByRole('button', { name: 'Rückgängig', exact: true }).click();
  await expect(
    page.getByRole('status').filter({
      hasText: 'Favorit „Windows build“ wiederhergestellt.',
    }),
  ).toBeVisible();
  await expect(notice).toHaveCount(0);
  // The restored favorite keeps its stored configuration.
  await card.locator('.pin-open').click();
  const dialog = page.getByRole('dialog', { name: 'Workflow starten' });
  await expect(dialog.getByLabel('Version')).toHaveValue('0.1.0');
  await expect(dialog.getByLabel('Branch oder Tag')).toHaveValue('main');
  await expect(dialog.getByLabel('Name des Favoriten')).toHaveValue(
    'Windows build',
  );
  // The same favorite again, not a copy: saving updates it.
  await expect(
    dialog.getByRole('button', {
      name: 'Favorit aktualisieren',
      includeHidden: true,
    }),
  ).toBeAttached();
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await page.reload();
  await openPage(page, 'favorites');
  await expect(card).toBeVisible();
});

test('the heart removes a renamed favorite with undo, and the removal is final after the timeout', async ({
  page,
}) => {
  await page.clock.install();
  await openPage(page, 'overview');
  const kit = page.getByRole('region', {
    name: 'demo-dev/launch-kit-demo',
    exact: true,
  });
  await kit.locator('.repository-toggle').click();
  const heart = kit.getByRole('button', {
    name: 'Desktop build aus Favoriten entfernen',
  });
  // The matching favorite carries another label than the workflow.
  await expect(heart).toHaveAttribute(
    'title',
    'Favorit „Windows build“ entfernen',
  );
  await heart.click();
  const notice = page.getByRole('status').filter(removed('Windows build'));
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'Rückgängig', exact: true }).click();
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  const pinned = page.getByRole('region', { name: 'Favoriten', exact: true });
  await expect(pinned).toContainText('Windows build');

  await heart.click();
  await expect(notice).toBeVisible();
  // Hovering holds the offer open.
  await notice.hover();
  await page.clock.runFor(9000);
  await expect(notice).toBeVisible();
  await page.getByRole('heading', { name: /^RepoWatch/ }).hover();
  await page.clock.runFor(8100);
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(pinned).toContainText('Noch keine Favoriten.');
  await expect(pinned.locator('.pin-row')).toHaveCount(0);
});

/** A favorite of its account's least recently pushed repository, outside the 10 shown. */
async function openKeptByFavorite(page: Page) {
  await page.addInitScript(() => {
    const pin = {
      id: 'extra',
      label: 'Sandbox check',
      accountId: 'demo-work',
      repoId: 'demo-extra',
      workflowId: 401,
      ref: 'main',
      inputs: {},
      quickStart: false,
    };
    localStorage.setItem(
      'repowatch.demo.preferences.v1',
      JSON.stringify({ pins: [pin] }),
    );
  });
  await page.reload();
  await openPage(page, 'repos');
  const row = page.locator('[data-repo-id="demo-extra"]');
  const heart = row.getByRole('button', {
    name: 'Sandbox check aus Favoriten entfernen',
  });
  return { row, heart };
}

test('a repository only its favorite kept leaves with it and comes back with „Rückgängig“', async ({
  page,
}) => {
  const { row, heart } = await openKeptByFavorite(page);
  await row.locator('.repository-toggle').click();
  await heart.focus();
  await page.keyboard.press('Enter');
  await expect(row).toHaveCount(0);
  // Focus goes on to the next row, never to <body>.
  await expect(page.locator('.repository-toggle:focus')).toHaveCount(1);
  const notice = page.getByRole('status').filter(removed('Sandbox check'));
  await notice.getByRole('button', { name: 'Rückgängig', exact: true }).click();
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
});

test('a repository the search still lists keeps focus when its favorite goes', async ({
  page,
}) => {
  const { row, heart } = await openKeptByFavorite(page);
  await page.locator('.search-field input').fill('demo');
  await row.locator('.repository-toggle').click();
  await heart.focus();
  await page.keyboard.press('Enter');
  // Its workflows are no longer loaded: the row is a search result now, which
  // moves behind its neighbour.
  await expect(heart).toHaveCount(0);
  await expect(row.locator('.repository-toggle')).toBeFocused();
});

test('keyboard removal moves focus to the next favorite, „Rückgängig“ to the restored row', async ({
  page,
}) => {
  const dialog = await openLaunch(page);
  await dialog.getByText('Als Favorit speichern', { exact: true }).click();
  await dialog.getByLabel('Name des Favoriten').fill('Quick build');
  await dialog
    .getByRole('button', { name: 'Favorit speichern', exact: true })
    .click();
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  const first = templateCard(page, 'Windows build');
  const second = templateCard(page, 'Quick build');
  const remove = (label: string) =>
    page.getByRole('button', {
      name: `launch-kit-demo · ${label} aus Favoriten entfernen`,
    });

  await remove('Windows build').focus();
  await page.keyboard.press('Enter');
  await expect(first).toHaveCount(0);
  await expect(remove('Quick build')).toBeFocused();

  const notice = page.getByRole('status').filter(removed('Windows build'));
  await notice.getByRole('button', { name: 'Rückgängig', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(notice).toHaveCount(0);
  await expect(first.locator('.pin-open')).toBeFocused();

  // The last row left hands focus to the page title.
  await remove('Quick build').focus();
  await page.keyboard.press('Enter');
  await expect(second).toHaveCount(0);
  await expect(remove('Windows build')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(first).toHaveCount(0);
  await expect(
    page.getByRole('heading', { level: 2, name: 'Favoriten', exact: true }),
  ).toBeFocused();
});

test('removing the last favorite row with the keyboard focuses the section’s maximize button', async ({
  page,
}) => {
  await openPage(page, 'overview');
  const pinned = page.getByRole('region', { name: 'Favoriten', exact: true });
  await pinned
    .getByRole('button', {
      name: 'launch-kit-demo · Windows build aus Favoriten entfernen',
    })
    .focus();
  await page.keyboard.press('Enter');
  await expect(pinned.locator('.pin-row')).toHaveCount(0);
  await expect(maximizeButton(page, 'favorites')).toBeFocused();
  const notice = page.getByRole('status').filter(removed('Windows build'));
  await notice.getByRole('button', { name: 'Rückgängig', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(
    pinned.getByRole('button', {
      name: 'launch-kit-demo · Windows build starten…',
    }),
  ).toBeFocused();
});

test('Ctrl+Z takes the newest removal back, one per press, but not from a text field or behind a dialog', async ({
  page,
}) => {
  const dialog = await openLaunch(page);
  await dialog.getByText('Als Favorit speichern', { exact: true }).click();
  await dialog.getByLabel('Name des Favoriten').fill('Quick build');
  await dialog
    .getByRole('button', { name: 'Favorit speichern', exact: true })
    .click();
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await openPage(page, 'overview');
  const cards = page.locator('.pin-row');
  // An undo takes its offer away at once, before the favorite is back.
  const offers = page.getByRole('button', { name: 'Rückgängig', exact: true });
  for (const label of ['Windows build', 'Quick build']) {
    await page
      .getByRole('button', {
        name: `launch-kit-demo · ${label} aus Favoriten entfernen`,
      })
      .focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status').filter(removed(label))).toBeVisible();
  }
  await expect(cards).toHaveCount(0);

  const search = page.getByLabel('Übersicht durchsuchen');
  await search.focus();
  await page.keyboard.press('Control+z');
  await expect(offers).toHaveCount(2);
  await page.keyboard.press('Control+Comma');
  const settings = page.getByRole('dialog', { name: 'Einstellungen' });
  await expect(settings).toBeVisible();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(offers).toHaveCount(2);

  const maximize = maximizeButton(page, 'favorites');
  await maximize.focus();
  await page.keyboard.down('Control');
  await page.keyboard.down('z');
  await expect(cards).toHaveCount(1);
  await page.keyboard.down('z'); // held: a repeat
  await page.keyboard.up('z');
  await expect(offers).toHaveCount(1);
  await expect(templateCard(page, 'Quick build')).toBeVisible();
  await page.keyboard.press('z');
  await page.keyboard.up('Control');
  await expect(templateCard(page, 'Windows build')).toBeVisible();
  // The place in the panel stays the user's.
  await expect(maximize).toBeFocused();
});
