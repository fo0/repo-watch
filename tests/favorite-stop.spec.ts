import fixture from '../fixtures/demo.json' with { type: 'json' };
import { expect, test, type Page } from './support/test';
import { openPage } from './support/demo';
import { useMeasuredFont } from './support/font';
import { installTauriMock, pushSnapshot, readCalls } from './support/tauriMock';

/**
 * A favorite's round button: it starts, or stops the own open run in the same
 * place. Labelled native IPC mock, synthetic runs only; the clock is paused.
 */
const NOW = Date.parse('2026-11-01T12:00:00Z');
const KIT = 'demo-personal-kit';
const RUN = 'demo-dev/launch-kit-demo · Desktop build';
const START = 'launch-kit-demo · Windows build jetzt starten';
/** How long a press does not count after the button changed its meaning. */
const GUARD = 1500;

const run = (id: number, patch: object = {}) => ({
  ...fixture.runs[0]!,
  id,
  status: 'in_progress',
  conclusion: null as string | null,
  createdAt: new Date(NOW - 6 * 60_000).toISOString(),
  updatedAt: new Date(NOW - 5 * 60_000).toISOString(),
  ...patch,
});
const ended = (id: number) =>
  run(id, { status: 'completed', conclusion: 'success' });

type State = { runs: object[]; patch: object; permission: string };
async function openPanel(
  page: Page,
  runs: object[],
  { patch = {}, permission = 'write', width = 480 } = {},
) {
  await page.setViewportSize({ width, height: 640 });
  await page.clock.install({ time: NOW - 1000 });
  await page.clock.pauseAt(NOW);
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  const mock = await installTauriMock<{ fixture: typeof fixture }, State>(
    page,
    ({ fixture }, state) =>
      (cmd) => {
        if (cmd === 'dispatch_workflow')
          return { state: 'accepted', runId: 9100, message: 'Mock-Run #9100.' };
        if (!['snapshot', 'refresh_snapshot', 'cancel_run'].includes(cmd))
          return null;
        return structuredClone({
          ...fixture,
          mode: 'live',
          stale: false,
          connectivity: 'online',
          message: undefined,
          repos: fixture.repos.map((repo) => ({
            ...repo,
            permission: state.permission,
          })),
          runs: state.runs,
          ...state.patch,
        });
      },
    { arg: { fixture }, state: { runs, patch, permission } },
  );
  await page.goto('/');
  await expect(row(page).first()).toBeVisible();
  // Past the guard of whatever the first snapshots brought.
  await page.clock.runFor(GUARD);
  return {
    /** What a refresh does, at any moment: the panel takes these runs. */
    async refresh(runs: object[], patch?: object) {
      await mock.configure({ runs, ...(patch && { patch }) });
      await pushSnapshot(page);
    },
  };
}
const row = (page: Page) => page.locator('.pin-row');
/** The one button at the end of the row, whatever it means. */
const button = (page: Page) => row(page).locator('.run-stop-slot > button');
/** A click on the button while it is off, which Playwright else waits out. */
const pressOff = async (page: Page) => {
  await expect(button(page)).toHaveAttribute('aria-disabled', 'true');
  await button(page).click({ force: true });
};
const starts = async (page: Page) =>
  (await readCalls(page, 'dispatch_workflow')).length;
const cancels = async (page: Page) =>
  (await readCalls(page, 'cancel_run')).map(({ args }) => args);
const expectStart = (page: Page) =>
  expect(button(page)).toHaveAccessibleName(START);
const expectStop = (page: Page, id: number) =>
  expect(button(page)).toHaveAccessibleName(`${RUN} #${id} abbrechen`);
const expectArmed = (page: Page, id: number) =>
  expect(button(page)).toHaveAccessibleName(
    `${RUN} #${id} wirklich abbrechen?`,
  );

for (const where of ['overview', 'favorites'] as const)
  test(`the start turns into the stop of the own run and back: one element, focus kept (${where})`, async ({
    page,
  }) => {
    const panel = await openPanel(page, []);
    await openPage(page, where);
    const element = await button(page).elementHandle();
    const same = () =>
      button(page).evaluate((node, first) => node === first, element);
    await button(page).focus();
    await expectStart(page);
    await expect(button(page)).toHaveAttribute('title', 'Starten');

    await panel.refresh([run(9001)]);
    await expectStop(page, 9001);
    await expect(button(page)).toHaveAttribute('title', 'Run abbrechen');
    await expect(button(page)).toBeFocused();
    expect(await same()).toBe(true);

    await panel.refresh([ended(9001)]);
    await expectStart(page);
    await expect(button(page)).toBeFocused();
    expect(await same()).toBe(true);
  });

test('two clicks cancel the run exactly once; focus stays while it is on its way', async ({
  page,
}) => {
  const panel = await openPanel(page, [run(9001)]);
  await button(page).click();
  await expectArmed(page, 9001);
  await expect(button(page)).toHaveText('Abbrechen?');
  await page.clock.runFor(500);
  await button(page).click();
  // Accepted is not ended: the run is still open.
  await expect(button(page)).toHaveAccessibleName(
    `${RUN} #9001 wird abgebrochen`,
  );
  await expect(button(page)).toHaveAttribute('aria-disabled', 'true');
  // The spinner says that something happens; a dimmed one would say „off“.
  await expect(button(page)).toHaveCSS('opacity', '1');
  await expect(button(page)).toBeFocused();
  await page.clock.runFor(1000);
  await button(page).click({ force: true });
  await page.keyboard.press('Enter');
  expect(await cancels(page)).toEqual([{ repoId: KIT, runId: 9001 }]);

  // It ends right under the next impatient press.
  await panel.refresh([ended(9001)]);
  await expectStart(page);
  await pressOff(page);
  await page.keyboard.press('Enter');
  expect(await starts(page)).toBe(0);
  await expect(button(page)).toBeFocused();
});

test('a double-click, a slow one and a held Enter only arm the stop', async ({
  page,
}) => {
  await openPanel(page, [run(9001)]);
  await button(page).dblclick();
  await expectArmed(page, 9001);
  // Windows can be set to a double-click time above the 500 ms.
  await page.clock.runFor(800);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await expectArmed(page, 9001);
  await page.clock.runFor(4000);
  await expectStop(page, 9001);

  await button(page).focus();
  await page.keyboard.down('Enter');
  for (let repeat = 0; repeat < 5; repeat++) {
    await page.clock.runFor(500);
    await page.keyboard.down('Enter');
  }
  await page.keyboard.up('Enter');
  await expectArmed(page, 9001);
  expect(await cancels(page)).toEqual([]);
  await page.keyboard.press('Enter');
  await expect.poll(() => cancels(page)).toHaveLength(1);
});

test('Escape disarms and keeps focus; Tab disarms and reaches what the question covered', async ({
  page,
}) => {
  await openPanel(page, [run(9001)]);
  await button(page).click();
  await expectArmed(page, 9001);
  await page.keyboard.press('Escape');
  await expectStop(page, 9001);
  await expect(button(page)).toBeFocused();

  await button(page).click();
  await expectArmed(page, 9001);
  await page.keyboard.press('Shift+Tab');
  await expectStop(page, 9001);
  await expect(row(page).locator('.pin-heart')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(row(page).locator('.pin-edit')).toBeFocused();
  expect(await cancels(page)).toEqual([]);
});

for (const by of ['mouse', 'Enter', 'Space'] as const) {
  const press = (page: Page) =>
    by === 'mouse' ? button(page).click() : page.keyboard.press(by);
  const pressEarly = (page: Page) =>
    by === 'mouse' ? pressOff(page) : page.keyboard.press(by);

  test(`a press meant for the stop never starts: refused for 1.5 s after the run ended (${by})`, async ({
    page,
  }) => {
    const panel = await openPanel(page, [run(9001)]);
    await button(page).focus();
    await press(page);
    await expectArmed(page, 9001);
    await page.clock.runFor(600);
    // The run ends between the decision to confirm and the press.
    await panel.refresh([ended(9001)]);
    await expectStart(page);
    await pressEarly(page);
    await page.clock.runFor(GUARD - 100);
    await pressEarly(page);
    expect(await starts(page)).toBe(0);
    await page.clock.runFor(100);
    await press(page);
    await expect.poll(() => starts(page)).toBe(1);
    expect(await cancels(page)).toEqual([]);
  });

  test(`a press meant for the start neither arms nor cancels: refused for 1.5 s after a run appeared (${by})`, async ({
    page,
  }) => {
    const panel = await openPanel(page, []);
    await button(page).focus();
    await panel.refresh([run(9001)]);
    await expectStop(page, 9001);
    await pressEarly(page);
    await page.clock.runFor(GUARD - 100);
    await pressEarly(page);
    await expectStop(page, 9001);
    await page.clock.runFor(100);
    await press(page);
    await expectArmed(page, 9001);
    expect(await starts(page)).toBe(0);
    expect(await cancels(page)).toEqual([]);
  });
}

for (const by of ['mouse', 'Space'] as const)
  test(`a press held while the meaning changes does nothing when it is let go (${by})`, async ({
    page,
  }) => {
    const panel = await openPanel(page, [run(9001)]);
    const box = (await button(page).boundingBox())!;
    // Beside the icon: a press on one that goes would be no click anyway.
    await page.mouse.move(box.x + 4, box.y + box.height / 2);
    await button(page).focus();
    const [down, up] =
      by === 'mouse'
        ? [() => page.mouse.down(), () => page.mouse.up()]
        : [() => page.keyboard.down(by), () => page.keyboard.up(by)];
    await down();
    await panel.refresh([ended(9001)]);
    await expectStart(page);
    await page.clock.runFor(GUARD * 2);
    await up();
    expect(await starts(page)).toBe(0);

    await down();
    await panel.refresh([run(9002)]);
    await expectStop(page, 9002);
    await page.clock.runFor(GUARD * 2);
    await up();
    await expectStop(page, 9002);

    // One that began after the change counts.
    await down();
    await up();
    await expectArmed(page, 9002);
  });

test('an Enter held from the stop on never starts when the run ends under it', async ({
  page,
}) => {
  const panel = await openPanel(page, [run(9001)]);
  await button(page).focus();
  await page.keyboard.down('Enter');
  await expectArmed(page, 9001);
  await panel.refresh([ended(9001)]);
  await expectStart(page);
  for (let repeat = 0; repeat < 6; repeat++) {
    await page.clock.runFor(500);
    await page.keyboard.down('Enter');
  }
  await page.keyboard.up('Enter');
  expect(await starts(page)).toBe(0);
  await expect(button(page)).toBeFocused();
});

test.describe('by touch', () => {
  test.use({ hasTouch: true });

  const pin = (id: string, ref: string) => ({
    ...fixture.pins[0]!,
    id,
    label: id,
    ref,
  });
  const PINS = [pin('A', 'release'), pin('B', 'develop'), pin('C', 'main')];
  const refs = async (page: Page) =>
    (await readCalls(page, 'dispatch_workflow')).map(
      ({ args }) => (args as { request: { ref: string } }).request.ref,
    );

  test('a tap starts the favorite it began on', async ({ page }) => {
    await openPanel(page, [], { patch: { pins: PINS } });
    await button(page).nth(1).tap();
    await expect.poll(() => refs(page)).toEqual(['develop']);
  });

  test('a finger that went down on one favorite never starts the one that moves under it', async ({
    page,
  }) => {
    const panel = await openPanel(page, [], { patch: { pins: PINS } });
    // One that let go of C earlier without a click leaves nothing behind.
    await button(page).nth(2).dispatchEvent('pointerdown', { pointerId: 1 });
    const clicked = page.evaluate(
      () =>
        new Promise((resolve) =>
          addEventListener(
            'click',
            ({ target }) =>
              resolve((target as Element).closest('button')?.ariaLabel),
            { capture: true, once: true },
          ),
        ),
    );
    const { x, y, width, height } = (await button(page).nth(1).boundingBox())!;
    const input = await page.context().newCDPSession(page);
    await input.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: x + width / 2, y: y + height / 2 }],
    });
    await panel.refresh([], { pins: PINS.slice(1) });
    await expect(row(page)).toHaveCount(2);
    await input.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    // The browser hands the click to the button that is there now.
    expect(await clicked).toBe('launch-kit-demo · C jetzt starten');
    expect(await refs(page)).toEqual([]);
  });
});

test('a press that was let go elsewhere swallows no click of assistive technology', async ({
  page,
}) => {
  const panel = await openPanel(page, []);
  await button(page).hover();
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await button(page).focus();
  await page.keyboard.down('Space');
  await row(page).locator('.pin-heart').focus();
  await page.keyboard.up('Space');
  await panel.refresh([run(9001)]);
  await expectStop(page, 9001);
  await page.clock.runFor(GUARD);
  // Comes without a pointer or a key.
  await button(page).evaluate((node) => (node as HTMLElement).click());
  await expectArmed(page, 9001);
  expect(await starts(page)).toBe(0);
});

test('a newer run in place of the armed one disarms; the confirming press cancels neither', async ({
  page,
}) => {
  const panel = await openPanel(page, [run(9001)]);
  await button(page).click();
  await page.clock.runFor(600);
  await panel.refresh([
    ended(9001),
    run(9002, { createdAt: new Date(NOW).toISOString() }),
  ]);
  await expectStop(page, 9002);
  await pressOff(page);
  await expectStop(page, 9002);
  await page.clock.runFor(GUARD);
  await button(page).click();
  await expectArmed(page, 9002);
  // Nor does the question come back with a run that is open again.
  await panel.refresh([ended(9002)]);
  await expectStart(page);
  await panel.refresh([run(9002)]);
  await expectStop(page, 9002);
  expect(await cancels(page)).toEqual([]);
});

test('no stop without write access, for a run on another branch or a finished one', async ({
  page,
}) => {
  const panel = await openPanel(page, [run(9001, { branch: 'develop' })]);
  await expectStart(page);
  await panel.refresh([ended(9001)]);
  await expectStart(page);
  await expect(row(page).locator('[data-cancel-run]')).toHaveCount(0);
  await button(page).click();
  await expect.poll(() => starts(page)).toBe(1);
});

test('without write access the start stays, off with its reason', async ({
  page,
}) => {
  await openPanel(page, [run(9001)], { permission: 'read' });
  await expect(row(page).locator('.run-state')).toHaveText('6 min');
  await expectStart(page);
  await expect(button(page)).toHaveAttribute('aria-disabled', 'true');
  await button(page).click({ force: true });
  expect(await starts(page)).toBe(0);
  expect(await cancels(page)).toEqual([]);
});

const LOCKED = {
  'an uncertain start': {
    uncertainStarts: [
      {
        accountId: 'demo-personal',
        repoId: KIT,
        workflowId: 101,
        ref: 'main',
        claimedAt: '2026-11-01T08:00:00Z',
      },
    ],
  },
  'an offline account': { connectivity: 'offline', stale: true },
};
for (const [cause, patch] of Object.entries(LOCKED))
  test(`the stop is there while ${cause} locks the start`, async ({ page }) => {
    const panel = await openPanel(page, [run(9001)], { patch });
    await expect(button(page)).not.toHaveAttribute('aria-disabled');
    await button(page).click();
    await expectArmed(page, 9001);
    await page.clock.runFor(500);
    await button(page).click();
    await expect.poll(() => cancels(page)).toHaveLength(1);
    await panel.refresh([ended(9001)]);
    await expectStart(page);
    await expect(button(page)).toHaveAttribute('aria-disabled', 'true');
    await page.clock.runFor(GUARD);
    await button(page).click({ force: true });
    expect(await starts(page)).toBe(0);
  });

for (const locale of ['de-DE', 'en-US'])
  test.describe(locale, () => {
    test.use({ locale });

    for (const width of [480, 360])
      test(`the question covers gear, heart and start, not the branch; nothing moves (${width}px)`, async ({
        page,
      }) => {
        const panel = await openPanel(page, [], { width });
        await useMeasuredFont(page);
        // From the row's corner: sections and notices above it come and go.
        const box = (selector: string) =>
          row(page).evaluate((item, selector) => {
            const from = item.getBoundingClientRect();
            const node = selector ? item.querySelector(selector)! : item;
            const { x, y, width, height } = node.getBoundingClientRect();
            return { x: x - from.x, y: y - from.y, width, height };
          }, selector);
        const layout = async () => ({
          row: await box(''),
          chip: await box('.branch-chip'),
          gear: await box('.pin-edit'),
          heart: await box('.pin-heart'),
          slot: await box('.run-stop-slot'),
        });
        const first = await layout();
        expect(first.row.height).toBe(34);
        expect(await box('.pin-start')).toEqual(first.slot);

        await panel.refresh([run(9001)]);
        await expect(button(page)).toHaveClass(/run-stop/);
        expect(await layout()).toEqual(first);
        expect(await box('.run-stop')).toEqual(first.slot);
        await page.clock.runFor(GUARD);
        await button(page).click();
        await expect(button(page)).toHaveClass(/armed/);
        expect(await layout()).toEqual(first);
        const pill = await box('.run-stop');
        expect(pill.width).toBe(width === 480 ? 96 : 84);
        expect(pill.x).toBe(first.gear.x);
        expect(pill.x).toBeGreaterThan(first.chip.x + first.chip.width);
        expect(pill.x + pill.width).toBe(first.slot.x + first.slot.width);
        const text = await button(page).evaluate((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return range.getBoundingClientRect().width;
        });
        expect(text).toBeLessThan(pill.width - 8);
        // Opaque over the hovered row, and what lies under it takes no press,
        // not even at the edges of the taller gear and heart.
        await expect(button(page)).toHaveCSS(
          'background-color',
          'rgb(24, 24, 28)',
        );
        for (const { x, y, width, height } of [first.gear, first.heart])
          for (const top of [y + 0.5, y + height / 2, y + height - 0.5])
            expect(
              await row(page).evaluate(
                (item, [x, y]) => {
                  const from = item.getBoundingClientRect();
                  return document
                    .elementFromPoint(from.x + x!, from.y + y!)
                    ?.closest('button')?.className;
                },
                [x + width / 2, top],
              ),
            ).toMatch(/run-stop/);

        await page.clock.runFor(500);
        await button(page).click();
        await expect(button(page)).toHaveAttribute('aria-disabled', 'true');
        expect(await layout()).toEqual(first);
      });
  });

test('start, stop and question stay apart in forced colors', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  const panel = await openPanel(page, []);
  const shape = () => button(page).locator('svg').innerHTML();
  const start = await shape();
  await panel.refresh([run(9001)]);
  await expectStop(page, 9001);
  expect(await shape()).not.toBe(start);
  const border = () =>
    button(page).evaluate((node) => {
      const { borderTopColor, borderTopStyle, backgroundColor } =
        getComputedStyle(node);
      return { borderTopColor, borderTopStyle, backgroundColor };
    });
  await page.clock.runFor(GUARD);
  await button(page).click();
  await expect(button(page)).toHaveText('Abbrechen?');
  const armed = await border();
  expect(armed.borderTopStyle).toBe('solid');
  expect(armed.borderTopColor).not.toBe(armed.backgroundColor);
});
