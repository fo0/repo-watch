import fixture from '../fixtures/demo.json' with { type: 'json' };
import { expect, test, type Page } from './support/test';
import { openNative, repoRow } from './support/nativeRepos';
import {
  PAGE_TITLES,
  SECTION_TITLES,
  accountMenuButton,
  backButton,
  expectPage,
  historyButton,
  maximizeButton,
  openPage,
  scenario,
  templateCard,
} from './support/demo';

type SectionName = keyof typeof SECTION_TITLES;
type PageName = keyof typeof PAGE_TITLES;
const SECTIONS = ['favorites', 'repos'] as const;
/** What the header of each page counts in the demo. */
const COUNTS = {
  runs: '5 Runs',
  favorites: '1 Favorit',
  repos: '12 Repositories',
} as const;

const section = (page: Page, name: SectionName) =>
  page.getByRole('region', { name: SECTION_TITLES[name], exact: true });
const pageTitle = (page: Page, name: PageName) =>
  page.getByRole('heading', { level: 2, name: PAGE_TITLES[name], exact: true });
const more = (page: Page) => page.getByRole('button', { name: /weitere/ });
const menuOf = (page: Page, name: string) =>
  page.getByRole('button', { name: `Aktionen für ${name}`, exact: true });

test.describe('demo overview', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(maximizeButton(page, 'favorites')).toBeVisible();
  });

  test('the brand leads home: back to the overview, without a search', async ({
    page,
  }) => {
    const brand = page
      .getByRole('heading', { name: 'RepoWatch', exact: true })
      .getByRole('button', { name: 'RepoWatch', exact: true });
    await expect(brand).toHaveAttribute('title', 'Zur Übersicht');
    const search = page.getByRole('textbox', { name: 'Übersicht durchsuchen' });
    await maximizeButton(page, 'repos').click();
    await expectPage(page, 'repos');
    await page
      .getByRole('textbox', { name: 'Repositories durchsuchen' })
      .fill('kit');
    await brand.click();
    await expectPage(page, 'overview');
    await expect(search).toHaveValue('');
    // From the page, focus returns to the section it was opened from.
    await expect(maximizeButton(page, 'repos')).toBeFocused();
    // On the overview it clears the search and stays.
    await search.fill('kit');
    await brand.click();
    await expectPage(page, 'overview');
    await expect(search).toHaveValue('');
  });

  test('shows the favorites and the repositories, in that order', async ({
    page,
  }) => {
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.locator('.overview-section h2')).toHaveText([
      SECTION_TITLES.favorites,
      SECTION_TITLES.repos,
    ]);
    // Each section is a region named by its heading, with a spoken count.
    await expect(section(page, 'favorites')).toContainText('1 Favorit');
    await expect(section(page, 'repos')).toContainText('12 Repositories');
    // The demo polls every second: the rows are no live region.
    for (const name of SECTIONS) {
      await expect(section(page, name).locator('[aria-live]')).toHaveCount(0);
      await expect(section(page, name).getByRole('status')).toHaveCount(0);
    }
    // Only the repositories exceed their cap at the demo's sizes.
    await expect(more(page)).toHaveCount(1);
    await expect(
      section(page, 'repos').getByRole('button', { name: /weitere/ }),
    ).toHaveText('+2 weitere');
    for (const [name, key] of [
      ['favorites', 3],
      ['repos', 1],
    ] as const) {
      const button = maximizeButton(page, name);
      await expect(button).toHaveAttribute('data-maximize', name);
      await expect(button).toHaveAttribute('title', `Maximieren · Strg+${key}`);
      await expect(button).toHaveAttribute(
        'aria-keyshortcuts',
        `Control+${key}`,
      );
    }
  });

  for (const name of SECTIONS) {
    test(`maximizing ${name} focuses its page title; the back arrow and Esc return focus to the button`, async ({
      page,
    }) => {
      const maximize = await maximizeButton(page, name).boundingBox();
      await maximizeButton(page, name).click();
      await expectPage(page, name);
      await expect(pageTitle(page, name)).toBeFocused();
      await expect(
        page.getByRole('region', { name: PAGE_TITLES[name], exact: true }),
      ).toBeVisible();
      await expect(page.locator('.overview-section')).toHaveCount(0);
      // One toggle: the back arrow takes the maximize button's place and
      // size; no second back button on the left.
      const back = backButton(page, name);
      await expect(back).toHaveAttribute('title', 'Zurück · Esc');
      await expect(back).not.toHaveAttribute('data-maximize');
      expect(await back.boundingBox()).toEqual({
        ...maximize!,
        y: expect.any(Number),
      });
      await expect(page.locator('.page-back')).toHaveCount(0);
      // The page header reads like the section header, count included.
      await expect(
        page.locator('.page-header .section-count .sr-only'),
      ).toHaveText(COUNTS[name]);
      await back.click();
      await expectPage(page, 'overview');
      await expect(maximizeButton(page, name)).toBeFocused();

      await page.keyboard.press('Enter');
      await expect(pageTitle(page, name)).toBeFocused();
      await page.keyboard.press('Escape');
      await expectPage(page, 'overview');
      await expect(maximizeButton(page, name)).toBeFocused();
    });
  }

  test('Ctrl+1/2/3 open a page and the same key goes back to its button', async ({
    page,
  }) => {
    for (const [name, key] of [
      ['repos', 'Control+1'],
      ['runs', 'Control+2'],
      ['favorites', 'Control+3'],
    ] as const) {
      await page.keyboard.press(key);
      await expectPage(page, name);
      await expect(pageTitle(page, name)).toBeFocused();
      await expect(
        page.locator('.page-header .section-count .sr-only'),
      ).toHaveText(COUNTS[name]);
      await page.keyboard.press(key);
      await expectPage(page, 'overview');
      // Opened with nothing focused: focus goes to the button that opens it.
      await expect(
        name === 'runs' ? historyButton(page) : maximizeButton(page, name),
      ).toBeFocused();
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    }
  });

  test('switching pages by key focuses the new page title', async ({
    page,
  }) => {
    await page.keyboard.press('Control+2');
    await expect(pageTitle(page, 'runs')).toBeFocused();
    // A reused title would keep focus silently; assistive tech announces
    // only a focus move.
    await page.evaluate(() =>
      document.addEventListener('focusin', (event) => {
        document.body.dataset.focused = String(
          (event.target as HTMLElement).textContent?.trim(),
        );
      }),
    );
    await page.keyboard.press('Control+3');
    await expect(pageTitle(page, 'favorites')).toBeFocused();
    await expect(page.locator('body')).toHaveAttribute(
      'data-focused',
      PAGE_TITLES.favorites,
    );
  });

  test('Escape closes an open menu on a page and stays there', async ({
    page,
  }) => {
    await openPage(page, 'runs');
    const trigger = accountMenuButton(page);
    await trigger.click();
    const menu = page.getByRole('menu', { name: 'Konto wechseln' });
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expectPage(page, 'runs');
    // The next Escape belongs to the page.
    await page.keyboard.press('Escape');
    await expectPage(page, 'overview');
  });

  test('Escape clears the search, leaves it, then leaves the page', async ({
    page,
  }) => {
    await openPage(page, 'repos');
    const search = page.getByLabel('Repositories durchsuchen');
    await search.fill('kit');
    await expect(page.locator('.repository-card')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(search).not.toBeFocused();
    await expectPage(page, 'repos');
    await page.keyboard.press('Escape');
    await expectPage(page, 'overview');
    await expect(maximizeButton(page, 'repos')).toBeFocused();
  });

  test('a run opens in the unsearched, unfiltered Verlauf; back returns to its row', async ({
    page,
  }) => {
    await openPage(page, 'runs');
    await page.getByRole('button', { name: /^Fehlgeschlagen/ }).click();
    await openPage(page, 'overview');
    const state = templateCard(page, 'Windows build').locator(
      '.run-state-mark',
    );
    await page.getByLabel('Übersicht durchsuchen').fill('windows');
    await state.click();
    await expectPage(page, 'runs');
    // Unfiltered and unsearched, like „Im Verlauf anzeigen“ in a notice.
    await expect(page.getByLabel('Verlauf durchsuchen')).toHaveValue('');
    await expect(
      page.getByRole('button', { name: 'Alle', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    const run = page.locator('article.run').filter({ hasText: '#8401' });
    await expect(run.getByRole('button', { expanded: true })).toBeFocused();
    await expect(page.locator('article.run .run-details')).toHaveCount(1);
    await backButton(page, 'runs').click();
    await expect(state).toBeFocused();
  });

  test('the search shows only sections with a match and names a miss once', async ({
    page,
  }) => {
    const search = page.getByLabel('Übersicht durchsuchen');
    const sections = page.locator('.overview-section');
    /** Distance from the search field to the first section's title. */
    const gap = () =>
      page.evaluate(() => {
        const box = (selector: string) =>
          document.querySelector(selector)!.getBoundingClientRect();
        return box('.overview-section h2').top - box('.search-field').bottom;
      });
    const normal = await gap();
    await search.fill('website');
    await expect(sections).toHaveCount(1);
    await expect(
      section(page, 'repos').locator('.repository-card'),
    ).toHaveCount(1);
    expect(await gap()).toBe(normal);
    await search.fill('windows');
    await expect(sections).toHaveCount(1);
    await expect(section(page, 'favorites').locator('.pin-row')).toHaveCount(1);
    expect(await gap()).toBe(normal);
    // Nothing matches: one empty state for the whole overview.
    await search.fill('unmatched-query');
    await expect(sections).toHaveCount(0);
    await expect(page.locator('.empty-state')).toHaveCount(1);
    await expect(
      page.getByRole('heading', { name: 'Keine Treffer', exact: true }),
    ).toBeVisible();
    // Without a search every section is back.
    await search.fill('');
    await expect(sections).toHaveCount(2);
    await search.fill('unmatched-query');
    // The query stays with the panel when a page opens.
    await page.keyboard.press('Control+3');
    await expect(page.getByLabel('Favoriten durchsuchen')).toHaveValue(
      'unmatched-query',
    );
  });

  test('the tray picks its repositories: 10 on the overview, no way to add one', async ({
    page,
  }) => {
    const rows = page.locator('.repository-card');
    await expect(
      section(page, 'repos').locator('.repository-card'),
    ).toHaveCount(10);
    await expect(page.getByRole('button', { name: /Hinzufügen/ })).toHaveCount(
      0,
    );
    // Each account's oldest pushes stay out of the tray.
    for (const name of [
      'team-demo/sandbox-demo',
      'example-org/legacy-portal-demo',
    ])
      await expect(page.getByRole('region', { name, exact: true })).toHaveCount(
        0,
      );
    await openPage(page, 'repos');
    await expect(rows).toHaveCount(12);
    await expect(page.getByRole('button', { name: /Hinzufügen/ })).toHaveCount(
      0,
    );
    await menuOf(page, 'demo-dev/launch-kit-demo').click();
    await expect(page.getByRole('menuitem', { name: /Tray/ })).toHaveCount(0);
  });

  for (const width of [480, 360]) {
    test(`the panel body has even margins on every page at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 560 });
      for (const name of ['overview', 'runs', ...SECTIONS] as const) {
        await openPage(page, name);
        // The search field spans the body, whether or not it scrolls.
        const field = (await page.locator('.search-field').boundingBox())!;
        expect(field.x, name).toBeCloseTo(width - field.x - field.width, 0);
        expect(field.x, name).toBeGreaterThanOrEqual(8);
      }
    });
  }

  test('section titles start at the same place', async ({ page }) => {
    const starts = await page
      .locator('.section-header h2')
      .evaluateAll((titles) =>
        titles.map((title) => {
          const text = document.createRange();
          text.selectNodeContents(
            [...title.childNodes].find(
              (node) => node instanceof Text && node.data.trim(),
            )!,
          );
          return text.getBoundingClientRect().left;
        }),
      );
    expect(starts).toHaveLength(2);
    expect(Math.min(...starts)).toBeGreaterThan(0);
    expect(new Set(starts).size).toBe(1);
  });

  test('the status dot is neutral while nothing is connected', async ({
    page,
  }) => {
    const connection = page.getByRole('status', { name: 'Verbindungsstatus' });
    await expect(connection).toContainText('Nicht verbunden');
    const dot = connection.locator('.connection-dot');
    await expect(dot).toHaveCSS('background-color', 'rgb(141, 141, 153)');
    await scenario(page, 'offline');
    await expect(connection).toContainText('Offline');
    await expect(dot).toHaveCSS('background-color', 'rgb(251, 191, 36)');
  });
});

// A labelled native IPC mock: a refresh (F5) reports the only match's end.
test.describe('a section that vanishes during a search', () => {
  const kit = (page: Page) =>
    repoRow(page, 'demo-dev/launch-kit-demo').locator('.repository-toggle');
  /** Only the branch of its queued run matches the repository. */
  const search = async (page: Page, favoriteRef = 'main') => {
    const mock = await openNative(page);
    await mock.configure({
      patch: { pins: [{ ...fixture.pins[0]!, ref: favoriteRef }] },
    });
    await page.keyboard.press('F5');
    await expect(templateCard(page, 'Windows build')).toContainText(
      favoriteRef,
    );
    await page.getByLabel('Übersicht durchsuchen').fill('develop');
    await expect(kit(page)).toBeVisible();
    return mock;
  };

  test('hands its focus to the search field', async ({ page }) => {
    const mock = await search(page, 'develop');
    await kit(page).focus();
    await mock.configure({ completed: 8402 });
    await page.keyboard.press('F5');
    await expect(section(page, 'repos')).toHaveCount(0);
    await expect(section(page, 'favorites')).toBeVisible();
    await expect(page.getByLabel('Übersicht durchsuchen')).toBeFocused();
    await expect(page.getByLabel('Übersicht durchsuchen')).toHaveValue(
      'develop',
    );
  });

  test('hands it over for the last match of all, too', async ({ page }) => {
    const mock = await search(page);
    await expect(page.locator('.overview-section')).toHaveCount(1);
    await maximizeButton(page, 'repos').focus();
    await mock.configure({ completed: 8402 });
    await page.keyboard.press('F5');
    await expect(
      page.getByRole('heading', { name: 'Keine Treffer', exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel('Übersicht durchsuchen')).toBeFocused();
  });

  test('leaves focus in another section alone', async ({ page }) => {
    const mock = await search(page, 'develop');
    const name = templateCard(page, 'Windows build').locator('.pin-open');
    await name.focus();
    await mock.configure({ completed: 8402 });
    await page.keyboard.press('F5');
    await expect(section(page, 'repos')).toHaveCount(0);
    await expect(name).toBeFocused();
  });
});
