import { expect, test, type Page } from './support/test';
import {
  PAGE_TITLES,
  SECTION_TITLES,
  expectPage,
  maximizeButton,
  openPage,
} from './support/demo';
import {
  installTauriMock,
  pushSnapshot,
  type TauriMock,
} from './support/tauriMock';

/**
 * More favorites and repositories than the overview shows, and open runs
 * beyond the caps: a labelled native IPC mock with synthetic data only.
 */
type SectionName = keyof typeof SECTION_TITLES;

const section = (page: Page, name: SectionName) =>
  page.getByRole('region', { name: SECTION_TITLES[name], exact: true });
const pageTitle = (page: Page, name: SectionName) =>
  page.getByRole('heading', { level: 2, name: PAGE_TITLES[name], exact: true });
const more = (page: Page, name: SectionName) =>
  section(page, name).getByRole('button', { name: /weitere/ });
/** The numbers of the shown favorites and repositories, in page order. */
const numbers = (page: Page, row: string) =>
  page
    .locator(row)
    .evaluateAll((rows) => rows.map((row) => Number(row.textContent)));
const pins = (page: Page) => numbers(page, '.pin-label');
const repositories = (page: Page) => numbers(page, '.repository-short');
const upTo = (n: number) => Array.from({ length: n }, (_, index) => index + 1);

const NOW = Date.parse('2026-11-01T09:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
// Named by their number, the newest push first.
const repos = upTo(14).map((n) => ({
  id: `cap-repo-${n}`,
  accountId: 'github-4242',
  owner: 'cap-org',
  name: String(n),
  defaultBranch: 'main',
  pushedAt: ago(60 + n),
  selected: true,
  permission: 'write',
}));
const snapshot = {
  accounts: [{ id: 'github-4242', login: 'cap-user', label: 'Personal' }],
  repos,
  workflows: upTo(14).map((n) => ({
    id: 100 + n,
    repoId: `cap-repo-${n}`,
    name: `Build ${n}`,
    path: `.github/workflows/build-${n}.yml`,
    dispatch: true,
    inputs: [],
    refs: ['main'],
  })),
  pins: upTo(9).map((n) => ({
    id: `cap-pin-${n}`,
    label: String(n),
    accountId: 'github-4242',
    repoId: `cap-repo-${n}`,
    workflowId: 100 + n,
    ref: 'main',
    inputs: {},
    quickStart: false,
  })),
  mode: 'live',
  connectivity: 'online',
  updatedAt: ago(0),
  stale: false,
};
/**
 * A run of repository `n` that has been open since before its push, so the
 * repository keeps its place in the order by latest activity.
 */
const run = (n: number, patch: object = {}) => ({
  id: 7000 + n,
  repoId: `cap-repo-${n}`,
  workflowId: 100 + n,
  name: `Build ${n}`,
  branch: 'main',
  status: 'in_progress',
  conclusion: null as string | null,
  createdAt: ago(600),
  updatedAt: ago(599),
  htmlUrl: '',
  ...patch,
});
const ended = { status: 'completed', conclusion: 'success' };

let mock: TauriMock<{ runs: object[] }>;
/** The service reports these runs; the app bar counts the open ones. */
async function report(page: Page, runs: ReturnType<typeof run>[]) {
  await mock.configure({ runs });
  await pushSnapshot(page);
  const open = runs.filter((run) => run.status !== 'completed').length;
  await expect(page.locator('.history-badge')).toHaveText(
    open ? [String(open)] : [],
  );
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('github-4242'),
    ),
  );
  mock = await installTauriMock<
    { snapshot: typeof snapshot },
    { runs: object[] }
  >(
    page,
    ({ snapshot }, state) =>
      (cmd) =>
        cmd === 'snapshot' || cmd === 'refresh_snapshot'
          ? structuredClone({ ...snapshot, runs: state.runs })
          : null,
    { arg: { snapshot }, state: { runs: [] } },
  );
  await page.goto('/');
  await expect(maximizeButton(page, 'favorites')).toBeVisible();
});

test('caps each section and „+N weitere“ opens the full page', async ({
  page,
}) => {
  expect(await pins(page)).toEqual(upTo(6));
  expect(await repositories(page)).toEqual(upTo(10));
  // The header counts everything, not only the rows shown.
  await expect(section(page, 'favorites')).toContainText('9 Favoriten');
  await expect(section(page, 'repos')).toContainText('14 Repositories');
  // The tray picks its repositories itself: no way to add one by hand.
  await expect(page.getByRole('button', { name: /Hinzufügen/ })).toHaveCount(0);

  for (const [name, label, text, count, rows] of [
    [
      'favorites',
      '+3 weitere Favoriten anzeigen',
      '+3 weitere',
      9,
      '.pin-label',
    ],
    [
      'repos',
      '+4 weitere Repositories anzeigen',
      '+4 weitere',
      14,
      '.repository-short',
    ],
  ] as const) {
    const button = section(page, name).getByRole('button', {
      name: label,
      exact: true,
    });
    await expect(button).toHaveText(text);
    await button.click();
    await expectPage(page, name);
    await expect(pageTitle(page, name)).toBeFocused();
    expect(await numbers(page, rows)).toEqual(upTo(count));
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
  }
});

test('a row with an open run beyond the cap is shown in its place, on top of the cap', async ({
  page,
}) => {
  await report(page, [run(8), run(12, { status: 'waiting' })]);
  expect(await pins(page)).toEqual([...upTo(6), 8]);
  await expect(more(page, 'favorites')).toHaveText('+2 weitere');
  expect(await repositories(page)).toEqual([...upTo(10), 12]);
  await expect(more(page, 'repos')).toHaveText('+3 weitere');

  // One within the cap takes no other row's place.
  await report(page, [run(2), run(8), run(12, { status: 'queued' })]);
  expect(await pins(page)).toEqual([...upTo(6), 8]);
  expect(await repositories(page)).toEqual([...upTo(10), 12]);

  // A run on another branch is not the favorite's; the repository shows it.
  await report(page, [run(8, { branch: 'develop' }), run(12, ended)]);
  expect(await pins(page)).toEqual(upTo(6));
  await expect(more(page, 'favorites')).toHaveText('+3 weitere');
  expect(await repositories(page)).toEqual(upTo(10));
  await expect(more(page, 'repos')).toHaveText('+4 weitere');

  // Number 8 alone would be left over: „+1 weitere“ takes no less room.
  await report(page, [run(7), run(9)]);
  expect(await pins(page)).toEqual(upTo(9));
  await expect(more(page, 'favorites')).toHaveCount(0);
});

test('running gives no row another place; the favorites stay where they are', async ({
  page,
}) => {
  const places = () =>
    page.locator('.pin-row').evaluateAll((rows) =>
      rows
        .slice(0, 6)
        .map((row) => row.getBoundingClientRect())
        .map(({ y, height }) => [y, height]),
    );
  const before = await places();
  for (const runs of [
    [run(4)],
    [run(4), run(1, { status: 'queued' }), run(6, { status: 'waiting' })],
    [run(4, ended), run(8)],
    [],
  ]) {
    await report(page, runs);
    expect((await pins(page)).slice(0, 6)).toEqual(upTo(6));
    expect(await places()).toEqual(before);
    expect(await repositories(page)).toEqual(upTo(10));
  }
  // Repositories go by their latest activity, whether the run is over or not.
  for (const patch of [{}, ended]) {
    await report(page, [
      run(4),
      run(5, { createdAt: ago(3), updatedAt: ago(2), ...patch }),
    ]);
    expect(await repositories(page)).toEqual([5, 1, 2, 3, 4, 6, 7, 8, 9, 10]);
  }
});

test('a favorite that leaves with its run hands focus to the nearest one', async ({
  page,
}) => {
  const row = (n: number) => page.locator(`[data-pin-id="cap-pin-${n}"]`);
  for (const [control, shown, nearest] of [
    ['.pin-heart', [8], 6],
    ['.run-stop', [8], 6],
    ['.run-state-mark', [7, 9], 9],
  ] as const) {
    await report(
      page,
      shown.map((n) => run(n)),
    );
    await row(shown[0]).locator(control).focus();
    await report(
      page,
      shown.slice(1).map((n) => run(n)),
    );
    await expect(row(shown[0])).toHaveCount(0);
    await expect(row(nearest).locator('.pin-open')).toBeFocused();
  }
});

test('„+N weitere“ that goes leaves focus on the maximize button', async ({
  page,
}) => {
  await more(page, 'favorites').focus();
  await report(
    page,
    [7, 8, 9].map((n) => run(n)),
  );
  expect(await pins(page)).toEqual(upTo(9));
  await expect(more(page, 'favorites')).toHaveCount(0);
  await expect(maximizeButton(page, 'favorites')).toBeFocused();
});

test('the failed chip counts the runs its list shows: 50 at most, only matches in a search', async ({
  page,
}) => {
  await report(
    page,
    Array.from({ length: 60 }, (_, index) =>
      run(1 + (index % 2), {
        id: 8000 + index,
        status: 'completed',
        conclusion: 'failure',
        createdAt: ago(10 + index),
      }),
    ),
  );
  await openPage(page, 'runs');
  const chip = page.getByRole('button', { name: /^Fehlgeschlagen, / });
  await chip.click();
  await expect(page.locator('article.run')).toHaveCount(50);
  await expect(chip.locator('b')).toHaveText('50');
  await page.getByLabel('Verlauf durchsuchen').fill('cap-org/1');
  await expect(page.locator('article.run')).toHaveCount(30);
  await expect(chip.locator('b')).toHaveText('30');
});

test('a search lifts the caps', async ({ page }) => {
  await page.getByLabel('Übersicht durchsuchen').fill('cap');
  await expect(page.locator('.pin-row')).toHaveCount(9);
  await expect(page.locator('.repository-card')).toHaveCount(14);
  await expect(page.locator('.more-button')).toHaveCount(0);
  await page.getByLabel('Übersicht durchsuchen').fill('');
  await expect(page.locator('.more-button')).toHaveCount(2);
});
