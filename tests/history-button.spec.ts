import { expect, test, type Page } from './support/test';
import type { HiddenRepo } from '../src/lib/types';
import fixture from '../fixtures/demo.json' with { type: 'json' };
import {
  backButton,
  chooseAccount,
  expectPage,
  historyButton,
  openPage,
} from './support/demo';
import { useMeasuredFont } from './support/font';
import { installTauriMock } from './support/tauriMock';

type Status = 'in_progress' | 'waiting' | 'queued';
type HistoryMock = {
  /** The open runs, one status each. */
  open: Status[];
  hidden: HiddenRepo[];
  /** Holds back the first snapshot. */
  held: boolean;
};
const many = (n: number, status: Status = 'in_progress') =>
  Array<Status>(n).fill(status);
const button = (page: Page) => page.locator('.history-button');
const badge = (page: Page) => page.locator('.history-badge');
const title = (page: Page) => page.locator('.page-title');

/**
 * Native panel (labelled IPC mock) with these open runs of demo-dev's
 * launch-kit-demo, one finished and one failed run and a long account name.
 */
async function openNative(page: Page, open: Status[], { held = false } = {}) {
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  const mock = await installTauriMock<{ fixture: typeof fixture }, HistoryMock>(
    page,
    ({ fixture }, state) => {
      const answer = () => {
        const [run, , , failed, finished] = structuredClone(fixture.runs);
        return {
          ...structuredClone(fixture),
          mode: 'live',
          stale: false,
          connectivity: 'online',
          message: undefined,
          accounts: [
            {
              id: 'demo-personal',
              login: 'demo-dev',
              label: 'GitHub · Personal Access Token',
            },
          ],
          hiddenRepos: state.hidden,
          runs: [
            ...state.open.map((status, index) => ({
              ...run,
              id: 9000 + index,
              status,
              conclusion: null,
            })),
            failed,
            finished,
          ],
        };
      };
      return async (cmd) => {
        if (cmd !== 'snapshot' && cmd !== 'refresh_snapshot') return null;
        while (state.held)
          await new Promise((resolve) => setTimeout(resolve, 20));
        return answer();
      };
    },
    { arg: { fixture }, state: { open, hidden: [], held } },
  );
  await page.goto('/');
  if (!held) await expect(page.locator('.account-trigger')).toBeEnabled();
  return mock;
}

for (const [what, open, tone, shown, name, tooltip] of [
  ['no', [], null, null, 'Verlauf', 'Verlauf · Strg+2'],
  [
    'one',
    many(1),
    'run',
    '1',
    'Verlauf, 1 aktiver Run',
    'Verlauf · 1 aktiv · Strg+2',
  ],
  [
    'several',
    ['queued', 'waiting', 'in_progress', 'queued'],
    'run',
    '4',
    'Verlauf, 4 aktive Runs',
    'Verlauf · 4 aktiv · Strg+2',
  ],
  [
    'only waiting',
    many(2, 'waiting'),
    'wait',
    '2',
    'Verlauf, 2 aktive Runs',
    'Verlauf · 2 aktiv · Strg+2',
  ],
  [
    'only queued',
    many(2, 'queued'),
    'queue',
    '2',
    'Verlauf, 2 aktive Runs',
    'Verlauf · 2 aktiv · Strg+2',
  ],
  [
    '120',
    many(120),
    'run',
    '99+',
    'Verlauf, 120 aktive Runs',
    'Verlauf · 120 aktiv · Strg+2',
  ],
] as [string, Status[], string | null, string | null, string, string][])
  test(`${what} open runs: name, tooltip, badge and tone`, async ({ page }) => {
    await openNative(page, open);
    await expect(button(page)).toHaveAccessibleName(name);
    await expect(button(page)).toHaveAttribute('title', tooltip);
    await expect(button(page)).toHaveAttribute(
      'aria-keyshortcuts',
      'Control+2',
    );
    if (!tone || !shown) {
      await expect(badge(page)).toHaveCount(0);
      await expect(button(page)).not.toHaveAttribute('data-tone');
      return;
    }
    await expect(badge(page)).toHaveText(shown);
    await expect(button(page)).toHaveAttribute('data-tone', tone);
    // Glyph and badge share the tone, also under the pointer.
    const fill = await badge(page).evaluate(
      (node) => getComputedStyle(node).backgroundColor,
    );
    await button(page).hover();
    await expect(button(page)).toHaveCSS('color', fill);
  });

test.describe('English', () => {
  test.use({ locale: 'en-US' });
  for (const [open, name, tooltip] of [
    [[], 'History', 'History · Ctrl+2'],
    [many(1), 'History, 1 active run', 'History · 1 active · Ctrl+2'],
    [many(4), 'History, 4 active runs', 'History · 4 active · Ctrl+2'],
  ] as [Status[], string, string][])
    test(`${open.length} open runs read in English`, async ({ page }) => {
      await openNative(page, open);
      await expect(button(page)).toHaveAccessibleName(name);
      await expect(button(page)).toHaveAttribute('title', tooltip);
      await button(page).click();
      await expect(button(page)).toHaveAccessibleName(name);
      await expect(button(page)).toHaveAttribute('title', 'Back · Esc');
    });
});

test('counts the open runs of the account, not those of the search', async ({
  page,
}) => {
  await page.goto('/');
  await expect(historyButton(page)).toHaveAccessibleName(
    'Verlauf, 3 aktive Runs',
  );
  await page.getByLabel('Übersicht durchsuchen').fill('unmatched-query');
  await expect(page.locator('.repository-card')).toHaveCount(0);
  await expect(badge(page)).toHaveText('3');
  await chooseAccount(page, 'team-demo');
  await expect(historyButton(page)).toHaveAccessibleName(
    'Verlauf, 1 aktiver Run',
  );
  await expect(button(page)).toHaveAttribute('data-tone', 'wait');
});

test('the count follows a refresh and leaves out hidden repositories', async ({
  page,
}) => {
  const mock = await openNative(page, many(1));
  const before = await button(page).boundingBox();
  await mock.configure({ open: many(12) });
  await page.keyboard.press('F5');
  await expect(badge(page)).toHaveText('12');
  await mock.configure({
    hidden: [
      {
        accountId: 'demo-personal',
        repoId: 'demo-personal-kit',
        owner: 'demo-dev',
        name: 'launch-kit-demo',
      },
    ],
  });
  await page.keyboard.press('F5');
  await expect(badge(page)).toHaveCount(0);
  await expect(button(page)).toHaveAccessibleName('Verlauf');
  expect(await button(page).boundingBox()).toEqual(before);
});

test('the mouse opens and closes the Verlauf from every page', async ({
  page,
}) => {
  await openNative(page, many(2));
  for (const from of ['overview', 'favorites', 'repos'] as const) {
    await openPage(page, from);
    await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
    await button(page).click();
    await expectPage(page, 'runs');
    await expect(title(page)).toBeFocused();
    await expect(button(page)).toHaveAttribute('aria-pressed', 'true');
    // The name stays; the tooltip says where the press leads.
    await expect(button(page)).toHaveAccessibleName('Verlauf, 2 aktive Runs');
    await expect(button(page)).toHaveAttribute('title', 'Zurück · Esc');
    await button(page).click();
    await expectPage(page, 'overview');
    await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(button(page)).toBeFocused();
  }
});

test('the keyboard opens it; every way back returns to the button', async ({
  page,
}) => {
  await openNative(page, many(2));
  for (const back of [
    () => button(page).press('Space'),
    () => page.keyboard.press('Escape'),
    () => page.keyboard.press('Control+2'),
    () => backButton(page, 'runs').press('Enter'),
  ]) {
    await button(page).focus();
    await page.keyboard.press('Enter');
    await expectPage(page, 'runs');
    await expect(title(page)).toBeFocused();
    await back();
    await expectPage(page, 'overview');
    await expect(button(page)).toBeFocused();
  }
});

test('a filter that hides the open runs gives way to „Alle“', async ({
  page,
}) => {
  const mock = await openNative(page, many(2));
  const chosen = page.locator('.filters > button[aria-pressed="true"]');
  const filter = (name: string) =>
    page.locator('.filters > button').filter({ hasText: name });
  for (const [name, after] of [
    ['Fehlgeschlagen', 'Alle'],
    ['Abgeschlossen', 'Alle'],
    ['Aktiv', 'Aktiv'],
  ] as const) {
    await openPage(page, 'runs');
    await filter(name).click();
    await button(page).click();
    await expectPage(page, 'overview');
    await button(page).click();
    await expect(chosen).toContainText(after);
    await expect(page.locator('article.run')).not.toHaveCount(0);
  }
  // Without open runs the badge promises nothing: the filter stays.
  await mock.configure({ open: [] });
  await page.keyboard.press('F5');
  await expect(badge(page)).toHaveCount(0);
  await filter('Fehlgeschlagen').click();
  await button(page).click();
  await button(page).click();
  await expect(chosen).toContainText('Fehlgeschlagen');
});

test('it is off until a snapshot is loaded', async ({ page }) => {
  const mock = await openNative(page, many(1), { held: true });
  await expect(button(page)).toBeDisabled();
  await expect(button(page)).toHaveAccessibleName('Verlauf');
  await expect(badge(page)).toHaveCount(0);
  await mock.configure({ held: false });
  await expect(button(page)).toBeEnabled();
  await expect(badge(page)).toHaveText('1');
});

for (const width of [360, 400, 401, 440, 441, 480])
  test(`the app bar keeps every control whole at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 560 });
    const mock = await openNative(page, []);
    await useMeasuredFont(page);
    const measure = () =>
      page.evaluate(() => {
        const box = (selector: string) => {
          const { left, right, top, bottom, width, height } = document
            .querySelector(selector)!
            .getBoundingClientRect();
          return { left, right, top, bottom, width, height };
        };
        const [history, refresh, settings] = [
          ...document.querySelectorAll('.app-bar .icon-button'),
        ].map((node) => node.getBoundingClientRect().toJSON());
        return {
          brand: box('.brand-home'),
          account: box('.account-trigger'),
          name: box('.account-name'),
          caret: box('.account-caret'),
          bar: box('.app-bar'),
          history,
          refresh,
          settings,
          badge: document.querySelector('.history-badge')
            ? box('.history-badge')
            : null,
        };
      });
    const idle = await measure();
    // Room for the login and the start of its source.
    expect(idle.name.width).toBeGreaterThanOrEqual(95);
    expect([idle.history.width, idle.history.height]).toEqual([34, 34]);
    const row = [
      idle.brand,
      idle.account,
      idle.history,
      idle.refresh,
      idle.settings,
      { left: idle.bar.right },
    ];
    row
      .slice(1)
      .forEach((next, index) =>
        expect(row[index].right).toBeLessThanOrEqual(next.left),
      );
    for (const count of [1, 12, 120]) {
      await mock.configure({ open: many(count) });
      await page.keyboard.press('F5');
      await expect(badge(page)).toHaveText(count > 99 ? '99+' : `${count}`);
      const { badge: corner, ...rest } = await measure();
      // The badge moves nothing and stays off the neighbours and the edge.
      expect({ ...rest, badge: null }).toEqual(idle);
      expect(corner!.left).toBeGreaterThanOrEqual(idle.account.right);
      expect(corner!.right).toBeLessThanOrEqual(idle.refresh.left);
      expect(corner!.top).toBeGreaterThanOrEqual(idle.bar.top);
      // Most of the glyph stays free under it.
      const glyph = (await button(page).locator('svg').boundingBox())!;
      expect(corner!.bottom - glyph.y).toBeLessThanOrEqual(glyph.height / 4);
      expect(
        await badge(page).evaluate(
          (node) => node.scrollWidth <= node.clientWidth,
        ),
      ).toBe(true);
    }
  });
