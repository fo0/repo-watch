import { expect, test, type Page } from './support/test';
import { openPage } from './support/demo';
import {
  GUARD,
  STEADY,
  begun,
  button,
  cancels,
  card,
  center,
  favorite,
  lose,
  open,
  report,
  row,
  run,
  starts,
} from './support/steadyRows';

/**
 * A press on start or stop counts only where the user aimed it, not where a
 * refresh put another button under the pointer (labelled IPC mock).
 */

const stop = (page: Page, n: number) => card(page, n).locator('.run-stop');
/** Without the move that `mouse.click` begins with. */
const press = async (page: Page, button: 'left' | 'right' = 'left') => {
  await page.mouse.down({ button });
  await page.mouse.up({ button });
};
/** Both workflow rows show their stop. */
async function twoStops(page: Page, height?: number) {
  await open(page, { runs: [run(1), run(2)] }, height);
  await openPage(page, 'repos');
  for (const n of [1, 2])
    await card(page, n).locator('.repository-toggle').click();
}
/** The mouse rests on the stop of repository 1, where now that of 2 stands. */
async function swapped(page: Page) {
  await twoStops(page);
  const at = await center(stop(page, 1));
  await page.mouse.move(...at);
  // Too long ago to have brought the other stop there.
  await stop(page, 1).dispatchEvent('wheel');
  await page.clock.runFor(STEADY);
  await report(page, run(1), begun(2));
  await expect.poll(() => center(stop(page, 2))).toEqual(at);
  // Also long after: only a move of the mouse shows what it is aimed at.
  await page.clock.runFor(GUARD);
  return at;
}

for (const [how, by] of [
  ['at rest', null],
  ['that only reports its place', 0],
  ['that a pressing hand moves by 1 px', 1],
  ['that a pressing hand moves by 3 px', 3],
] as const)
  test(`no press counts on a stop that came to stand under a mouse ${how}, and it shows`, async ({
    page,
  }) => {
    const [x, y] = await swapped(page);
    if (by !== null) await page.mouse.move(x + by, y);
    await press(page);
    await expect(stop(page, 2)).toHaveAttribute('aria-disabled', 'true');
    await page.clock.runFor(600);
    if (by !== null) await page.mouse.move(x, y);
    await press(page);
    await page.clock.runFor(GUARD - 700);
    await expect(stop(page, 2)).toHaveAttribute('aria-disabled', 'true');
    await page.clock.runFor(100);
    await expect(stop(page, 2)).not.toHaveAttribute('aria-disabled');
    await expect(stop(page, 2)).toHaveText('');
    // Whoever presses again means it.
    await press(page);
    await expect(stop(page, 2)).toHaveText('Abbrechen?');
    expect(await cancels(page)).toEqual([]);
  });

for (const [what, place] of [
  ['another stop', (page) => center(stop(page, 2))],
  [
    'no button',
    async (page) => {
      const [x] = await center(stop(page, 2));
      const [, y] = await center(card(page, 2).locator('.repository-head'));
      return [x, y];
    },
  ],
] satisfies [string, (page: Page) => Promise<readonly [number, number]>][])
  test(`no press counts on a stop that came to stand 3 px beside a mouse at rest on ${what}`, async ({
    page,
  }) => {
    await twoStops(page);
    const [x, y] = await place(page);
    await page.mouse.move(x, y);
    // What stands above grew by another height than the rows have.
    const { y: top } = (await stop(page, 1).boundingBox())!;
    await page
      .locator('.page-body')
      .evaluate(
        (body, top) => Object.assign(body.style, { position: 'relative', top }),
        `${y + 2 - top}px`,
      );
    expect((await stop(page, 1).boundingBox())!.y).toBe(y + 2);
    await page.mouse.move(x, y + 3);
    await press(page);
    await expect(stop(page, 1)).toHaveAttribute('aria-disabled', 'true');
    expect(await cancels(page)).toEqual([]);
  });

test('a press counts once the mouse moved on that button', async ({ page }) => {
  const [x, y] = await swapped(page);
  await page.mouse.move(x + 2, y);
  await page.mouse.move(x + 4, y);
  await press(page);
  await expect(stop(page, 2)).toHaveText('Abbrechen?');
});

test('a press counts where the wheel brought the button under the mouse', async ({
  page,
}) => {
  await twoStops(page, 560);
  const [x, y] = await center(stop(page, 1));
  const [, next] = await center(stop(page, 2));
  await page.mouse.move(x, y);
  await page.clock.runFor(STEADY);
  await page.mouse.wheel(0, next - y);
  await expect.poll(() => center(stop(page, 2))).toEqual([x, y]);
  await press(page);
  await expect(stop(page, 2)).toHaveText('Abbrechen?');
});

test('a press counts where a slow mouse stops right behind the edge', async ({
  page,
}) => {
  await open(page);
  const { x, y, width } = (await button(page, 3).boundingBox())!;
  // Less than the clear move that counts by itself.
  for (const step of [-2, -1, 0, 1])
    await page.mouse.move(x + width / 2, y + step);
  await press(page);
  await expect.poll(() => starts(page)).toEqual(['repo-3']);
});

test('a right click aims at nothing', async ({ page }) => {
  await open(page, { runs: [run(9)] });
  const at = await center(button(page, 9));
  await page.mouse.move(...at);
  await page.clock.runFor(STEADY);
  // Number 7 is the only one left over once 8 runs too.
  await report(page, run(8), run(9));
  await expect.poll(() => center(button(page, 7))).toEqual(at);
  await page.clock.runFor(GUARD);
  await press(page, 'right');
  await press(page);
  await expect(button(page, 7)).toHaveAttribute('aria-disabled', 'true');
  expect(await starts(page)).toEqual([]);
});

test('a press counts again after a dialog covered the button', async ({
  page,
}) => {
  // Its branch is gone, so the start opens the dialog.
  await open(page, { pins: [favorite(1), { ...favorite(2), ref: 'gone' }] });
  await page.mouse.move(...(await center(button(page, 2))));
  await press(page);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await press(page);
  await expect(page.getByRole('dialog')).toBeVisible();
});

test.describe('by touch', () => {
  test.use({ hasTouch: true });

  test('a tap right after a repository left starts no other favorite', async ({
    page,
  }) => {
    await open(page);
    const at = await center(button(page, 4));
    await lose(page, 2);
    await expect(row(page, 2)).toHaveCount(0);
    expect(await center(button(page, 5))).toEqual(at);
    await page.touchscreen.tap(...at);
    await expect(button(page, 5)).toHaveAttribute('aria-disabled', 'true');
    await page.clock.runFor(GUARD);
    await expect(button(page, 5)).not.toHaveAttribute('aria-disabled');
    expect(await starts(page)).toEqual([]);
  });
});
