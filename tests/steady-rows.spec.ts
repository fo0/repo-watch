import { expect, test, type Page } from './support/test';
import { leaveList, openPage } from './support/demo';
import {
  GUARD,
  MINUTE,
  begun,
  card,
  center,
  ended,
  favorite,
  open,
  report,
  row,
  run,
  scrollTop,
  upTo,
} from './support/steadyRows';
import { readCalls } from './support/tauriMock';

/** Rows keep their places while the pointer is at work (labelled IPC mock). */

/** How long rows hold still after the pointer last did something. */
const STEADY = 5000;
/** The round button of a favorite, whatever it means. */
const button = (page: Page, n: number) =>
  row(page, n).locator('.run-stop-slot > button');
const texts = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluateAll((all) =>
      all.map(({ textContent }) => Number(textContent!.match(/\d+/)![0])),
    );
const pins = (page: Page) => texts(page, '.pin-label');
const repos = (page: Page) => texts(page, '.repository-short');
const starts = async (page: Page) =>
  (await readCalls(page, 'dispatch_workflow')).length;
const cancels = async (page: Page) =>
  (await readCalls(page, 'cancel_run')).map(({ args }) => args);

test('the confirming click cancels the run it was aimed at while another favorite begins to run', async ({
  page,
}) => {
  await open(page, { runs: [run(9)] });
  expect(await pins(page)).toEqual([...upTo(6), 9]);
  const at = await center(button(page, 9));
  await page.mouse.click(...at);
  await expect(button(page, 9)).toHaveText('Abbrechen?');
  // As long as the question waits, the row stays under the resting pointer.
  await page.clock.runFor(3900);
  await report(page, run(8), run(9));
  expect(await pins(page)).toEqual([...upTo(6), 9]);
  await page.mouse.click(...at);
  await expect
    .poll(() => cancels(page))
    .toEqual([{ repoId: 'repo-9', runId: 7009 }]);
  expect(await starts(page)).toBe(0);
});

for (const how of ['the mouse leaves', '5 s without the pointer'] as const)
  test(`rows change what they say, not their places, until ${how}`, async ({
    page,
  }) => {
    await open(page, {}, 560);
    await row(page, 3).hover();
    await report(page, begun(8), begun(12), begun(5));
    await expect(card(page, 5).locator('.repository-open')).toContainText(
      '1 min',
    );
    expect(await pins(page)).toEqual(upTo(6));
    expect(await repos(page)).toEqual(upTo(10));
    await page.clock.runFor(STEADY - 100);
    await page.mouse.wheel(0, 30);
    await expect.poll(() => scrollTop(page)).toBeGreaterThan(0);
    await page.clock.runFor(STEADY - 100);
    expect(await repos(page)).toEqual(upTo(10));

    if (how === 'the mouse leaves') await leaveList(page);
    else await page.clock.runFor(100);
    await expect(row(page, 8)).toBeVisible();
    expect(await pins(page)).toEqual([...upTo(6), 8]);
    expect(await repos(page)).toEqual([12, 5, 8, 1, 2, 3, 4, 6, 7, 9]);
  });

test('a press right after a favorite came does nothing, one 1.5 s later starts', async ({
  page,
}) => {
  await open(page, { runs: [run(9)] });
  // Number 7 will stand here once 8 runs too.
  const at = await center(button(page, 9));
  await page.mouse.move(...at);
  await page.clock.runFor(STEADY);
  await report(page, run(8), run(9));
  await expect(row(page, 7)).toBeVisible();
  expect(await center(button(page, 7))).toEqual(at);
  // Nothing to see: the button beside it is as it was.
  await expect(button(page, 7)).not.toHaveAttribute('aria-disabled');
  await page.mouse.click(...at);
  await page.clock.runFor(GUARD - 100);
  await page.mouse.click(...at);
  expect(await starts(page)).toBe(0);
  await page.clock.runFor(100);
  await page.mouse.click(...at);
  await expect.poll(() => starts(page)).toBe(1);
});

test('a favorite that kept its place starts right after another one came', async ({
  page,
}) => {
  await open(page);
  await report(page, run(8));
  await expect(row(page, 8)).toBeVisible();
  await button(page, 6).click();
  await expect.poll(() => starts(page)).toBe(1);
});

test('a press where another stop came to stand under the resting mouse does nothing, and shows it', async ({
  page,
}) => {
  await open(page, { runs: [run(1), run(2)] });
  await openPage(page, 'repos');
  for (const n of [1, 2])
    await card(page, n).locator('.repository-toggle').click();
  const stop = (n: number) => card(page, n).locator('.run-stop');
  const at = await center(stop(1));
  await page.mouse.move(...at);
  await page.clock.runFor(STEADY);
  await report(page, run(1), begun(2));
  await expect.poll(() => center(stop(2))).toEqual(at);
  // Also long after: only a move of the mouse shows what it is aimed at.
  await page.clock.runFor(GUARD);
  const press = async () => {
    await page.mouse.down();
    await page.mouse.up();
  };
  await press();
  await expect(stop(2)).toHaveAttribute('aria-disabled', 'true');
  await page.clock.runFor(600);
  await press();
  await page.clock.runFor(GUARD - 700);
  await expect(stop(2)).toHaveAttribute('aria-disabled', 'true');
  await page.clock.runFor(100);
  await expect(stop(2)).not.toHaveAttribute('aria-disabled');
  await expect(stop(2)).toHaveText('');
  // Whoever presses again means it.
  await press();
  await expect(stop(2)).toHaveText('Abbrechen?');
  expect(await cancels(page)).toEqual([]);
});

test('a press counts where the wheel brought the button under the mouse', async ({
  page,
}) => {
  await open(page, { runs: [run(1), run(2)] }, 560);
  await openPage(page, 'repos');
  for (const n of [1, 2])
    await card(page, n).locator('.repository-toggle').click();
  const stop = (n: number) => card(page, n).locator('.run-stop');
  const [x, y] = await center(stop(1));
  const [, next] = await center(stop(2));
  await page.mouse.move(x, y);
  await page.clock.runFor(STEADY);
  await page.mouse.wheel(0, next - y);
  await expect.poll(() => center(stop(2))).toEqual([x, y]);
  await page.mouse.down();
  await page.mouse.up();
  await expect(stop(2)).toHaveText('Abbrechen?');
});

test('a double-click on a heart removes one favorite, not the next one too', async ({
  page,
}) => {
  await open(page);
  const heart = row(page, 2).locator('.pin-heart');
  const at = await center(heart);
  await page.mouse.dblclick(...at);
  await expect(row(page, 2)).toHaveCount(0);
  expect(await pins(page)).toEqual([1, 3, 4, 5, 6, 7]);
  expect(await readCalls(page, 'delete_pin')).toHaveLength(1);
});

test('a run that begins in view, a search and a removal block no press', async ({
  page,
}) => {
  await open(page);
  await report(page, run(2));
  await expect(button(page, 2)).toHaveClass(/run-stop/);
  await button(page, 1).click();
  await expect.poll(() => starts(page)).toBe(1);
  await page.clock.runFor(4000);

  await page.locator('.search-field input').fill('steady');
  await expect(row(page, 9)).toBeVisible();
  await page.locator('.search-field input').fill('');
  await expect(row(page, 9)).toHaveCount(0);
  await button(page, 3).click();
  await expect.poll(() => starts(page)).toBe(2);
  await page.clock.runFor(4000);

  await row(page, 4).locator('.pin-heart').click();
  await expect(row(page, 4)).toHaveCount(0);
  await page.clock.runFor(500);
  await button(page, 5).click();
  await expect.poll(() => starts(page)).toBe(3);
});

test('a favorite removed, brought back or added shows at once while rows hold still', async ({
  page,
}) => {
  await open(page, { runs: [run(9), run(10)] });
  await row(page, 9).locator('.pin-heart').click();
  await expect(row(page, 9)).toHaveCount(0);
  expect(await pins(page)).toEqual(upTo(6));
  // By key, so the pointer stays in the list.
  await page.getByRole('button', { name: 'Rückgängig' }).press('Enter');
  await expect(row(page, 9)).toBeVisible();

  await card(page, 10).locator('.repository-toggle').click();
  await card(page, 10).locator('.favorite-button').click();
  await expect.poll(() => pins(page)).toEqual([...upTo(6), 9, 10]);
});

test('a favorite brought back or added shows beyond the sixth until the user leaves the overview', async ({
  page,
}) => {
  await open(page);
  await row(page, 2).locator('.pin-heart').click();
  await expect(row(page, 2)).toHaveCount(0);
  await page.getByRole('button', { name: 'Rückgängig' }).click();
  // The core puts it at the end of the list.
  await expect.poll(() => pins(page)).toEqual([1, 3, 4, 5, 6, 7, 2]);
  await card(page, 10).locator('.repository-toggle').click();
  await card(page, 10).locator('.favorite-button').click();
  await expect.poll(() => pins(page)).toEqual([1, 3, 4, 5, 6, 7, 2, 10]);
  await openPage(page, 'runs');
  await openPage(page, 'overview');
  await expect(row(page, 1)).toBeVisible();
  expect(await pins(page)).toEqual([1, 3, 4, 5, 6, 7]);
});

test('a repository hidden and brought back is back in its place while rows hold still', async ({
  page,
}) => {
  await open(page);
  await openPage(page, 'repos');
  await card(page, 3).hover();
  // Without the hold 6 would be on top.
  await report(page, begun(6));
  await card(page, 3)
    .getByRole('button', { name: /^Aktionen für/ })
    .click();
  await page.getByRole('menuitem', { name: 'Ausblenden' }).click();
  await expect(card(page, 3)).toHaveCount(0);
  await page.getByRole('button', { name: 'Rückgängig' }).press('Enter');
  await expect(card(page, 3)).toBeVisible();
  expect(await repos(page)).toEqual(upTo(14));
  await leaveList(page);
  await expect
    .poll(() => repos(page))
    .toEqual([6, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14]);
});

for (const [where, by] of [
  ['overview', 'mouse'],
  ['repos', 'mouse'],
  ['overview', 'Enter'],
  ['repos', 'Space'],
] as const)
  test(`an armed stop stays where it is when a run starts elsewhere (${where}, ${by})`, async ({
    page,
  }) => {
    await open(page, { runs: [run(2)], pins: [favorite(1)] });
    await openPage(page, where);
    await card(page, 2).locator('.repository-toggle').click();
    const stop = card(page, 2).locator('.run-stop');
    const at = await center(stop);
    if (by !== 'mouse') await leaveList(page);
    await stop.focus();
    const press = () =>
      by === 'mouse' ? page.mouse.click(...at) : page.keyboard.press(by);
    await press();
    await expect(stop).toHaveText('Abbrechen?');
    await page.clock.runFor(600);
    await report(page, run(2), begun(7));
    await expect(card(page, 7).locator('.repository-open')).toBeVisible();
    expect((await repos(page)).slice(0, 3)).toEqual([1, 2, 3]);
    await press();
    await expect
      .poll(() => cancels(page))
      .toEqual([{ repoId: 'repo-2', runId: 7002 }]);
    await page.clock.runFor(STEADY);
    await expect
      .poll(async () => (await repos(page)).slice(0, 3))
      .toEqual([7, 1, 2]);
  });

test('the result of a favorite beyond the cap stays in view for 10 minutes', async ({
  page,
}) => {
  await open(page, { runs: [run(9)] });
  await report(page, ended(9, 0));
  await expect(row(page, 9).locator('.run-state')).toHaveAttribute(
    'data-tone',
    'fail',
  );
  expect(await pins(page)).toEqual([...upTo(6), 9]);
  await page.clock.runFor(9 * MINUTE);
  await expect(row(page, 9)).toBeVisible();
  await page.clock.runFor(MINUTE);
  await expect(row(page, 9)).toHaveCount(0);

  // One that is over for longer or got stuck is no fresh result.
  await report(page, ended(8, 0), run(9, { status: 'stuck' }));
  expect(await pins(page)).toEqual(upTo(6));
});

for (const [from, to, runs] of [
  ['start', 'stop', [[], [run(1)]]],
  ['stop', 'start', [[run(1)], [ended(1, 0)]]],
] as const)
  test(`the ${to} that was the ${from} looks off for 1.5 s and keeps focus`, async ({
    page,
  }) => {
    await open(page, { runs: [...runs[0]] });
    await button(page, 1).focus();
    await expect(button(page, 1)).not.toHaveAttribute('aria-disabled');
    await report(page, ...runs[1]);
    await expect(button(page, 1)).toHaveAttribute('aria-disabled', 'true');
    await expect(button(page, 1)).toHaveCSS('opacity', '0.42');
    await expect(button(page, 1)).toHaveAccessibleName(
      to === 'stop' ? /abbrechen$/ : /starten$/,
    );
    await page.clock.runFor(GUARD - 100);
    await expect(button(page, 1)).toHaveAttribute('aria-disabled', 'true');
    await page.clock.runFor(100);
    await expect(button(page, 1)).not.toHaveAttribute('aria-disabled');
    await expect(button(page, 1)).toBeFocused();
  });
