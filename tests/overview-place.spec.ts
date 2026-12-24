import { expect, test, type Page } from './support/test';
import {
  backButton,
  chooseAccount,
  historyButton,
  maximizeButton,
  openPage,
} from './support/demo';
import {
  begun,
  card,
  center,
  open,
  report,
  row,
  run,
  scrollTop,
  upTo,
} from './support/steadyRows';

/**
 * The overview keeps its scroll position while another page shows (labelled
 * IPC mock).
 */
const scrollTo = (page: Page, top: number) =>
  page.locator('.content').evaluate((node, top) => (node.scrollTop = top), top);

test('the place in the overview is kept across a page, however the user goes back', async ({
  page,
}) => {
  await open(page, {}, 560);
  // The first way back returns focus to what the user scrolled away from.
  await page.locator('.search-field input').focus();
  await scrollTo(page, 200);
  for (const [there, back] of [
    [
      () => page.keyboard.press('Control+2'),
      () => page.keyboard.press('Escape'),
    ],
    [() => historyButton(page).click(), () => historyButton(page).click()],
    [
      () => page.keyboard.press('Control+1'),
      () => backButton(page, 'repos').click(),
    ],
    [
      () => page.keyboard.press('Control+3'),
      () => page.getByRole('button', { name: /RepoWatch/ }).click(),
    ],
  ] as const) {
    await there();
    await expect(maximizeButton(page, 'repos')).toHaveCount(0);
    // Another page starts at its top, also after one that was scrolled.
    expect(await scrollTop(page)).toBe(0);
    await scrollTo(page, 80);
    await back();
    await expect(maximizeButton(page, 'repos')).toBeVisible();
    expect(await scrollTop(page)).toBe(200);
  }
});

test('the place in the overview brings a run state back where it was, with focus', async ({
  page,
}) => {
  await open(page, { runs: [run(4)] }, 560);
  await scrollTo(page, 60);
  const mark = row(page, 4).locator('.run-state-mark');
  const at = await center(mark);
  await mark.click();
  await expect(page.locator('.tray')).toHaveAttribute('data-page', 'runs');
  await page.keyboard.press('Escape');
  await expect(mark).toBeFocused();
  expect(await center(mark)).toEqual(at);
});

test('the place in the overview gives way to a row that moved out of sight meanwhile', async ({
  page,
}) => {
  await open(page, { runs: [run(1)] }, 560);
  await card(page, 1).locator('.repository-toggle').click();
  const mark = card(page, 1).locator('.run-state-mark');
  await mark.click();
  await expect(page.locator('.tray')).toHaveAttribute('data-page', 'runs');
  // Nine repositories and three favorites more stand above it by then.
  await report(page, run(1), ...upTo(10).slice(1).map(begun));
  await page.keyboard.press('Escape');
  await expect(mark).toBeFocused();
  await expect(mark).toBeInViewport({ ratio: 1 });
});

for (const [where, top] of [
  ['the middle', 200],
  ['the end', 10_000],
] as const)
  test(`the place in the overview is left alone by a notice that closes meanwhile (${where})`, async ({
    page,
  }) => {
    await open(page, {}, 560);
    /** The furthest the list can scroll without a notice below it. */
    const end = await page
      .locator('.content')
      .evaluate((node) => node.scrollHeight - node.clientHeight);
    await page.keyboard.press('F5');
    await expect(page.locator('.notice-banner')).toBeVisible();
    await scrollTo(page, top);
    await historyButton(page).click();
    await page.clock.runFor(3100);
    await expect(page.locator('.notice-banner')).toHaveCount(0);
    await historyButton(page).click();
    await expect(maximizeButton(page, 'repos')).toBeVisible();
    expect(await scrollTop(page)).toBe(Math.min(top, end));
  });

test('the place in the overview is the top for another account or search', async ({
  page,
}) => {
  await open(page, {}, 560);
  await scrollTo(page, 200);
  await openPage(page, 'runs');
  await page.locator('.search-field input').fill('steady');
  await openPage(page, 'overview');
  await expect(row(page, 9)).toBeVisible();
  expect(await scrollTop(page)).toBe(0);

  await page.locator('.search-field input').fill('');
  await scrollTo(page, 200);
  await openPage(page, 'runs');
  await chooseAccount(page, 'other-user · Other');
  await openPage(page, 'overview');
  await expect(page.locator('.repository-card')).toHaveCount(10);
  expect(await scrollTop(page)).toBe(0);
});

test('text for assistive technology scrolls with the list, not with the panel around it', async ({
  page,
}) => {
  await open(page, {}, 560);
  await card(page, 9).locator('.repository-toggle').click();
  await scrollTo(page, 0);
  const text = card(page, 9).getByText('Standardbranch');
  expect((await text.boundingBox())!.y).toBeGreaterThan(560);
  // As a screen reader brings it into view.
  await text.evaluate((node) => node.scrollIntoView({ block: 'center' }));
  expect((await text.boundingBox())!.y).toBeLessThan(560);
  expect((await page.locator('.app-bar').boundingBox())!.y).toBe(0);
  expect(await scrollTop(page)).toBeGreaterThan(0);
});
