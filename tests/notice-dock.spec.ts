import fixture from '../fixtures/demo.json' with { type: 'json' };
import { expect, test, type Page } from './support/test';
import { openPage } from './support/demo';
import {
  installTauriMock,
  pushSnapshot,
  readCalls,
  type TauriMock,
} from './support/tauriMock';

/** Notices stand between the list and the footer, so none moves a row. */
type DockMock = {
  message: string | null;
  /** The release the update check found; it is out until there is one. */
  update: string | null;
  /** A refresh fails. */
  offline: boolean;
  /** A start waits for its answer. */
  held: boolean;
};

const WARNING = 'Synthetische Warnung: Daten sind nicht aktuell.';
const UPDATE = '2026.1101.905';
const OFFLINE = 'Synthetischer Fehler: GitHub ist nicht erreichbar.';

/**
 * Labelled IPC mock with enough favorites and repositories to scroll.
 */
async function open(page: Page) {
  const mock = await installTauriMock<
    { fixture: typeof fixture; error: string },
    DockMock
  >(
    page,
    ({ fixture, error }, state) => {
      const snapshot = () => ({
        ...structuredClone(fixture),
        mode: 'live',
        stale: false,
        connectivity: 'online',
        message: state.message ?? undefined,
        repos: [
          ...fixture.repos,
          ...Array.from({ length: 14 }, (_, index) => ({
            ...fixture.repos[0]!,
            id: `bulk-${index}`,
            name: `bulk-${String(index).padStart(2, '0')}-demo`,
            pushedAt: '2026-10-01T08:00:00Z',
          })),
        ],
        // No open run: a start is what the round button offers.
        runs: fixture.runs
          .filter((run) => run.status === 'completed')
          .flatMap((run) =>
            Array.from({ length: 4 }, (_, index) => ({
              ...run,
              id: run.id - index * 1000,
            })),
          ),
        pins: Array.from({ length: 18 }, (_, index) => ({
          ...fixture.pins[0]!,
          id: `pin-${index}`,
          label: `Favorit ${index}`,
          ref: ['develop', 'main', 'v0.1.0'][index % 3]!,
        })),
      });
      return async (cmd) => {
        if (cmd === 'refresh_snapshot' && state.offline) throw error;
        if (cmd === 'snapshot' || cmd === 'refresh_snapshot') return snapshot();
        if (cmd === 'check_update') {
          while (!state.update)
            await new Promise((done) => setTimeout(done, 500));
          return { version: state.update, notes: '', date: null };
        }
        if (cmd === 'dispatch_workflow') {
          while (state.held) await new Promise((done) => setTimeout(done, 100));
          return { state: 'accepted', runId: 9001, message: 'Mock-Run #9001.' };
        }
        return null;
      };
    },
    {
      arg: { fixture, error: OFFLINE },
      state: { message: null, update: null, offline: false, held: false },
    },
  );
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  await page.clock.install();
  await page.goto('/');
  await expect(page.locator('.pin-row').first()).toBeVisible();
  await page.clock.pauseAt(Date.now() + 60_000);
  return mock;
}

const content = (page: Page) => page.locator('.content');
const banner = (page: Page, text: string | RegExp) =>
  page.locator('.tray .alert').filter({ hasText: text });
const REFRESHED = 'GitHub-Status aktualisiert.';
/** F5 reports in a plain notice, which closes after 3 s. */
async function refresh(page: Page) {
  await page.keyboard.press('F5');
  await expect(banner(page, REFRESHED)).toBeVisible();
}
async function showUpdate(page: Page, mock: TauriMock<DockMock>) {
  await mock.configure({ update: UPDATE });
  await page.clock.runFor(500);
  const update = banner(page, `Update ${UPDATE} verfügbar`);
  await expect(update).toBeVisible();
  return update;
}
const closeRefreshed = async (page: Page) => {
  await page.clock.runFor(3100);
  await expect(banner(page, REFRESHED)).toHaveCount(0);
};

/** Where every favorite and repository row stands, and the list's place. */
const places = (page: Page) =>
  content(page).evaluate((node) => ({
    scrollTop: node.scrollTop,
    rows: [...node.querySelectorAll('.pin-row, .repository-card')].map(
      (row) => row.getBoundingClientRect().top,
    ),
  }));
const scrollTo = (page: Page, top: number) =>
  content(page).evaluate((node, top) => (node.scrollTop = top), top);
/**
 * Two real frames, so scroll events and layout have settled: the paused page
 * clock holds `requestAnimationFrame`, an observer reports all the same.
 */
const settled = (page: Page) =>
  page.evaluate(async () => {
    for (let frame = 0; frame < 2; frame++)
      await new Promise<void>((done) => {
        const observer = new IntersectionObserver(() => {
          observer.disconnect();
          done();
        });
        observer.observe(document.body);
      });
  });
const box = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluate((node) => node.getBoundingClientRect().toJSON() as DOMRect);
const END = 100_000;

for (const name of ['overview', 'favorites'] as const)
  for (const [place, top] of [
    ['at the top', 0],
    ['scrolled', 60],
    ['at the end', END],
  ] as const)
    test(`a notice, a warning and the update banner move no row: ${name}, ${place}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 480, height: 560 });
      const mock = await open(page);
      await openPage(page, name);
      await scrollTo(page, top);
      await settled(page);
      const before = await places(page);
      expect(before.rows.length).toBeGreaterThan(12);
      if (top) expect(before.scrollTop).toBeGreaterThan(0);

      await refresh(page);
      expect(await places(page)).toEqual(before);
      await closeRefreshed(page);
      await settled(page);
      expect(await places(page)).toEqual(before);

      await mock.configure({ message: WARNING });
      await pushSnapshot(page);
      await expect(banner(page, WARNING)).toBeVisible();
      expect(await places(page)).toEqual(before);
      await mock.configure({ message: null });
      await pushSnapshot(page);
      await expect(banner(page, WARNING)).toHaveCount(0);
      await settled(page);
      expect(await places(page)).toEqual(before);

      const update = await showUpdate(page, mock);
      expect(await places(page)).toEqual(before);
      await update.getByRole('button', { name: 'Hinweis schließen' }).click();
      await expect(update).toHaveCount(0);
      await settled(page);
      expect(await places(page)).toEqual(before);
    });

test('a list scrolled to its end beside a notice stays there when the notice goes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 560 });
  await open(page);
  await openPage(page, 'favorites');
  const end = async () => {
    await scrollTo(page, END);
    await settled(page);
    return places(page);
  };
  const plain = await end();
  await refresh(page);
  const beside = await end();
  // The last row is reached beside the notice, too.
  const last = await box(page, '.pin-row:last-child');
  expect(last.bottom).toBeLessThanOrEqual((await box(page, '.content')).bottom);
  expect(beside.scrollTop).toBeGreaterThan(plain.scrollTop);

  await closeRefreshed(page);
  await settled(page);
  expect(await places(page)).toEqual(beside);
  // The space below the last row is gone once the user scrolled up.
  await scrollTo(page, 0);
  await settled(page);
  expect(await end()).toEqual(plain);
});

test('a page opened from a scrolled list beside a notice starts at its top', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 560 });
  await open(page);
  await openPage(page, 'favorites');
  await page.locator('.pin-row .pin-start').first().click();
  const started = banner(page, 'Mock-Run #9001.');
  await expect(started).toBeVisible();
  await scrollTo(page, END);
  await settled(page);
  // Opens the Verlauf and takes the notice along in one step.
  await started.getByRole('button', { name: 'Im Verlauf anzeigen' }).click();
  await expect(page.locator('.tray')).toHaveAttribute('data-page', 'runs');
  await expect(started).toHaveCount(0);
  await settled(page);
  expect(
    await content(page).evaluate((node) => [
      node.scrollTop,
      node.scrollHeight > node.clientHeight,
    ]),
  ).toEqual([0, true]);
});

test('a notice shows with the list scrolled to its end, and closing it leaves the list there', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 560 });
  await open(page);
  await scrollTo(page, END);
  await settled(page);
  const before = await places(page);
  await refresh(page);
  const notice = banner(page, REFRESHED);
  await expect(notice).toBeInViewport({ ratio: 1 });
  await notice.getByRole('button', { name: 'Meldung schließen' }).click();
  await expect(notice).toHaveCount(0);
  // Focus lands in the search field, which is scrolled away with the list.
  await expect(page.getByLabel('Übersicht durchsuchen')).toBeFocused();
  await settled(page);
  expect(await places(page)).toEqual(before);
});

test('a notice does not close by itself under a pointer on its ×, where a start stands behind it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 560 });
  await open(page);
  await openPage(page, 'favorites');
  await refresh(page);
  const close = banner(page, REFRESHED).getByRole('button', {
    name: 'Meldung schließen',
  });
  await close.hover();
  await page.clock.runFor(10_000);
  await close.hover();
  await page.mouse.down();
  await page.mouse.up();
  await expect(banner(page, REFRESHED)).toHaveCount(0);
  // The pointer is over the list again: the same click would have hit a row.
  await expect(page.locator('.pin-row:hover')).toHaveCount(1);
  expect(await readCalls(page, 'dispatch_workflow')).toEqual([]);

  // Leaving the × lets the notice go as ever.
  await refresh(page);
  await close.hover();
  const { x, y } = (await close.boundingBox())!;
  await page.mouse.move(100, 200);
  await closeRefreshed(page);

  // A pointer that rested there before the notice came aims at nothing.
  await page.mouse.move(x + 5, y + 5);
  await refresh(page);
  await expect(page.locator('.notice-banner .icon-button:hover')).toHaveCount(
    1,
  );
  await closeRefreshed(page);
});

test('a double-click on × closes one notice, not the next one that moves under it', async ({
  page,
}) => {
  const mock = await open(page);
  const update = await showUpdate(page, mock);
  await refresh(page);
  const close = banner(page, REFRESHED).getByRole('button', {
    name: 'Meldung schließen',
  });
  await close.dblclick();
  await expect(banner(page, REFRESHED)).toHaveCount(0);
  await expect(update.locator('.icon-button:hover')).toHaveCount(1);
  await expect(update).toBeVisible();

  // Clicking on closes them all.
  await refresh(page);
  await close.click({ clickCount: 3 });
  await expect(page.locator('.notice-dock')).toBeHidden();
});

test('in the smallest window list, notices and footer share the height', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 560 });
  const mock = await open(page);
  await showUpdate(page, mock);
  for (const name of ['overview', 'favorites'] as const) {
    await openPage(page, name);
    await scrollTo(page, 0);
    await page.locator('.pin-row .pin-start').first().click();
    // Its action wraps below the text at this width.
    await expect(banner(page, 'Mock-Run #9001.')).toBeInViewport({ ratio: 1 });
    const list = await box(page, '.content');
    const dock = await box(page, '.notice-dock');
    const footer = await box(page, '.app-footer');
    expect(list.height).toBeGreaterThanOrEqual(200);
    expect(dock.top).toBeCloseTo(list.bottom, 1);
    expect(footer.top).toBeCloseTo(dock.bottom, 1);
    expect(footer.bottom).toBeCloseTo(560, 1);
    // As wide as the search field and the rows above.
    const field = await box(page, '.search-field');
    const shown = await box(page, '.notice-dock > .alert:first-child');
    expect([shown.left, shown.right]).toEqual([field.left, field.right]);
    await page.clock.runFor(3100);
    await expect(banner(page, 'Mock-Run #9001.')).toHaveCount(0);
  }

  // More than fit: the notices scroll in themselves, the newest in view.
  await mock.configure({ message: `${WARNING} `.repeat(4).trim() });
  await pushSnapshot(page);
  await page.locator('.pin-row .pin-start').first().click();
  await expect(banner(page, 'Mock-Run #9001.')).toBeInViewport({ ratio: 1 });
  const dock = await box(page, '.notice-dock');
  expect(dock.height).toBeLessThanOrEqual(560 * 0.4 + 1);
  expect(
    await page
      .locator('.notice-dock')
      .evaluate((node) => node.scrollHeight > node.clientHeight),
  ).toBe(true);
});

test('in a full dock whatever came last is in view, an error like a notice', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 560 });
  const mock = await open(page);
  await mock.configure({ message: WARNING });
  await pushSnapshot(page);
  const started = banner(page, 'Mock-Run #9001.');
  for (const n of [1, 2]) {
    await page.locator('.pin-row .pin-start').nth(n).click();
    await expect(started).toHaveCount(n);
  }
  await mock.configure({ held: true, offline: true });
  await page.locator('.pin-row .pin-start').first().click();
  await page.keyboard.press('F5');
  await expect(banner(page, OFFLINE)).toBeInViewport({ ratio: 1 });
  // The third start answers later; the error stands below its notice.
  await mock.configure({ held: false });
  await page.clock.runFor(100);
  await expect(started).toHaveCount(3);
  await expect(started.last()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('F5');
  await expect(banner(page, OFFLINE)).toBeInViewport({ ratio: 1 });
});

test('without a notice nothing stands between the list and the footer', async ({
  page,
}) => {
  await open(page);
  await expect(page.locator('.notice-dock')).toBeHidden();
  expect((await box(page, '.app-footer')).top).toBeCloseTo(
    (await box(page, '.content')).bottom,
    1,
  );
});

test('Tab leads from the last row through a notice to the footer, and focus holds an action', async ({
  page,
}) => {
  await open(page);
  await openPage(page, 'favorites');
  await page.locator('.pin-row .pin-start').last().click();
  const started = banner(page, 'Mock-Run #9001.');
  const show = started.getByRole('button', { name: 'Im Verlauf anzeigen' });
  await expect(show).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(show).toBeFocused();
  await page.clock.runFor(20_000);
  await expect(show).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(
    started.getByRole('button', { name: 'Meldung schließen' }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('.app-footer > button')).toBeFocused();
});
