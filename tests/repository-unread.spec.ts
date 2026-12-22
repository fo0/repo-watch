import { expect, test, type Page } from './support/test';
import fixture from '../fixtures/demo.json' with { type: 'json' };
import { repoRow } from './support/nativeRepos';
import { installTauriMock } from './support/tauriMock';

/** demo-dev's repository with workflows and runs in the fixture. */
const REPO = 'demo-dev/launch-kit-demo';
const row = (page: Page) => repoRow(page, REPO);
const meta = (page: Page) => row(page).locator('.repository-meta');
const body = (page: Page) => row(page).locator('.repository-actions');

/**
 * Native panel (labelled IPC mock) on the demo fixture with demo-dev active:
 * its repository was selected, but GitHub gave only a part of it so far.
 */
async function openUnread(
  page: Page,
  given: {
    workflows?: boolean;
    runs?: boolean;
    revoked?: boolean;
    denied?: boolean;
    /** As a cache of an earlier version has it. */
    unmarked?: boolean;
  },
) {
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  await installTauriMock(
    page,
    ({ fixture, given }) => {
      const id = 'demo-personal-kit';
      const connectivity = given.revoked
        ? 'forbidden'
        : given.denied
          ? 'online'
          : 'offline';
      const permission = given.denied ? 'denied' : 'write';
      const snapshot = {
        ...fixture,
        mode: 'live',
        stale: true,
        connectivity,
        message: 'Letzter Stand · Mock.',
        repos: fixture.repos.map((repo) =>
          repo.id === id
            ? { ...repo, unread: !given.unmarked, permission }
            : repo,
        ),
        workflows: fixture.workflows.filter(
          (workflow) => workflow.repoId !== id || given.workflows,
        ),
        runs: fixture.runs.filter((run) => run.repoId !== id || given.runs),
        accountStates: [
          { accountId: 'demo-personal', stale: true, connectivity },
        ],
      };
      return (cmd) =>
        cmd === 'snapshot' || cmd === 'refresh_snapshot'
          ? structuredClone(snapshot)
          : null;
    },
    { arg: { fixture, given }, state: {} },
  );
  await page.goto('/');
  await row(page).locator('.repository-toggle').click();
}

test('runs without the workflows show their status, not that there are no workflows', async ({
  page,
}) => {
  await openUnread(page, { runs: true });
  await expect(meta(page).locator('.repository-status')).toHaveText('2 aktiv');
  await expect(meta(page).locator('.repository-last')).toBeVisible();
  await expect(meta(page)).not.toContainText('Workflows');
  await expect(row(page).locator('.run-strip')).toHaveCount(1);
  await expect(body(page).locator('.repository-no-actions')).toHaveText(
    'Wird geladen …',
  );
});

test('workflows without the runs say the row loads, not that nothing ran', async ({
  page,
}) => {
  await openUnread(page, { workflows: true });
  await expect(meta(page)).toHaveText('Wird geladen …');
  await expect(row(page).locator('.run-strip')).toHaveCount(0);
  await expect(
    body(page).getByRole('button', { name: 'Desktop build · main' }),
  ).toBeVisible();
});

test('an account to reconnect loads nothing, so its repository does not say it does', async ({
  page,
}) => {
  await openUnread(page, { revoked: true });
  // As before it was opened: its last push, and nothing about workflows.
  await expect(meta(page)).toHaveText(/^Push /);
  await expect(row(page).locator('.run-strip')).toHaveCount(0);
  await expect(body(page).locator('.repository-info')).toBeVisible();
  await expect(body(page).locator('.repository-no-actions')).toHaveCount(0);
  await expect(row(page)).not.toContainText('Wird geladen …');
});

for (const unmarked of [false, true])
  test(`a repository without access that was never read claims nothing about it (${unmarked ? 'older cache' : 'marked'})`, async ({
    page,
  }) => {
    await openUnread(page, { denied: true, unmarked });
    // Neither „0 Workflows“ nor „Noch keine Runs“: nobody could read them.
    await expect(meta(page)).toHaveText(/^Push [\d.]+\s*Kein Zugriff$/);
    await expect(row(page).locator('.run-strip')).toHaveCount(0);
    await expect(body(page).locator('.repository-info')).toBeVisible();
    await expect(body(page).locator('.repository-no-actions')).toHaveCount(0);
    await expect(row(page)).not.toContainText('Wird geladen …');
  });

test('runs known from a repository without access stay, its workflows are not claimed', async ({
  page,
}) => {
  await openUnread(page, { denied: true, runs: true });
  await expect(meta(page).locator('.repository-tag')).toHaveText(
    'Kein Zugriff',
  );
  await expect(meta(page).locator('.repository-last')).toBeVisible();
  await expect(meta(page)).not.toContainText('Workflows');
  await expect(body(page).locator('.repository-no-actions')).toHaveCount(0);
});
