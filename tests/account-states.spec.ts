import { expect, test, type Page } from './support/test';
import fixture from '../fixtures/demo.json' with { type: 'json' };
import { accountMenuButton, openPage } from './support/demo';
import { installTauriMock } from './support/tauriMock';

const REASON = 'Letzter Stand · GitHub nicht erreichbar (team-demo).';
const dot = (page: Page) => accountMenuButton(page).locator('.presence');
/** The footer's refresh button shows when the shown data was read. */
const stamp = (page: Page) => page.locator('.app-footer > button');
const start = (page: Page, repo: string, workflow: string) =>
  page
    .getByRole('region', { name: repo, exact: true })
    .getByRole('button', { name: `${workflow} starten…`, exact: true });
async function expand(page: Page, repo: string) {
  await page
    .getByRole('region', { name: repo, exact: true })
    .locator('.repository-toggle')
    .click();
}

/**
 * Native panel (labelled IPC mock) on the demo fixture: demo-dev is current
 * (refreshed at :17) and its repository list was cut off; team-demo failed
 * every refresh so far, so it has no time, whatever the summary says (:45).
 * The summary (`stale`, `connectivity`, `message`) names the failing account.
 */
test.beforeEach(async ({ page }) => {
  // The day of the refresh: the footer shows its clock time.
  await page.clock.setFixedTime(new Date('2026-10-31T10:20:00Z'));
  await page.addInitScript(() => {
    if (!localStorage.getItem('repowatch.activeAccount.v1'))
      localStorage.setItem(
        'repowatch.activeAccount.v1',
        JSON.stringify('demo-personal'),
      );
  });
  await installTauriMock<{ fixture: typeof fixture; message: string }, object>(
    page,
    ({ fixture, message }) => {
      const snapshot = {
        ...structuredClone(fixture),
        mode: 'live',
        stale: true,
        connectivity: 'offline',
        message,
        accountStates: [
          {
            accountId: 'demo-personal',
            stale: false,
            connectivity: 'online',
            updatedAt: '2026-10-31T10:17:00Z',
            reposTruncated: true,
          },
          {
            accountId: 'demo-work',
            stale: true,
            connectivity: 'offline',
            reposTruncated: false,
          },
        ],
      };
      return (cmd) =>
        cmd === 'snapshot' || cmd === 'refresh_snapshot'
          ? structuredClone(snapshot)
          : null;
    },
    { arg: { fixture, message: REASON }, state: {} },
  );
  await page.goto('/');
  await expect(accountMenuButton(page)).toBeEnabled();
});

test('a failing account leaves the current one online and startable', async ({
  page,
}) => {
  // The healthy account: green dot, no stale mark, its starts stay on.
  await expect(dot(page)).toHaveClass(/\bok\b/);
  await expect(page.locator('.footer-stale')).toHaveCount(0);
  await expect(page.locator('.app-footer .connection')).toContainText(
    'Verbunden',
  );
  await expect(stamp(page)).toHaveText(/^Stand \d\d:17$/);
  // The banner still names the account that failed.
  await expect(page.locator('.alert.warning')).toHaveText(REASON);
  await expand(page, 'demo-dev/launch-kit-demo');
  await expect(
    start(page, 'demo-dev/launch-kit-demo', 'Desktop build'),
  ).toBeEnabled();

  // The failing account: its own dot, stale mark and refused starts.
  await accountMenuButton(page).click();
  await page.getByRole('menuitemradio', { name: /team-demo/ }).click();
  await expect(dot(page)).toHaveClass(/\bwait\b/);
  await expect(accountMenuButton(page)).toHaveAccessibleDescription(REASON);
  await expect(page.locator('.footer-stale')).toHaveText('Veralteter Stand');
  await expect(stamp(page)).toHaveText('Erneut laden');
  await expand(page, 'example-org/runner-tools-demo');
  const refused = start(page, 'example-org/runner-tools-demo', 'Runner health');
  await expect(refused).toBeDisabled();
  await expect(refused).toHaveAccessibleDescription(
    'Offline – Starts sind deaktiviert',
  );
});

test('a cut-off repository list is named on the Repositories page of its account only', async ({
  page,
}) => {
  await openPage(page, 'repos');
  const note = page.locator('.list-note');
  await expect(note).toHaveText('Repository-Liste unvollständig');
  await expect(note).toHaveAttribute(
    'title',
    'GitHub listet mehr Repositories, als RepoWatch einliest – die Suche findet nur die eingelesenen.',
  );
  // It stays while a search finds nothing: that is when it explains the most.
  await page.getByLabel('Repositories durchsuchen').fill('no-such-repository');
  await expect(page.getByText('Keine passenden Repositories')).toBeVisible();
  await expect(note).toBeVisible();

  await accountMenuButton(page).click();
  await page.getByRole('menuitemradio', { name: /team-demo/ }).click();
  await expect(dot(page)).toHaveClass(/\bwait\b/);
  await expect(note).toHaveCount(0);
});
