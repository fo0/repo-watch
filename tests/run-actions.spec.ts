import fixture from '../fixtures/demo.json' with { type: 'json' };
import { expect, test, type Page } from './support/test';
import { openPage } from './support/demo';
import {
  NOW,
  openMeasuredActivity,
  openNativeActivity,
  row,
  RUN_URL,
} from './support/nativeActivity';
import { readCalls } from './support/tauriMock';

// Rows render local times; a fixed zone keeps them stable.
test.use({ timezoneId: 'UTC' });

/** Replaces the clipboard with a recorder; `fail` makes writes reject. */
async function recordClipboard(page: Page, fail = false) {
  await page.addInitScript((fail) => {
    const copied: string[] = [];
    Object.assign(window, { __copied: copied });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (fail) throw new DOMException('denied', 'NotAllowedError');
          copied.push(text);
        },
      },
    });
  }, fail);
}
const copied = (page: Page) =>
  page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
const notice = (page: Page, text: string) =>
  page.getByRole('status').filter({ hasText: text });

test('a collapsed row has no actions; the expanded one opens through the shell and copies its link', async ({
  page,
}) => {
  await recordClipboard(page);
  const mock = await openNativeActivity(page);
  const running = row(page, 8401);
  const toggle = running.locator('.run-button');
  const open = running.getByRole('link', {
    name: 'Auf GitHub öffnen',
    exact: true,
  });
  const copy = running.getByRole('button', {
    name: 'Link kopieren',
    exact: true,
  });
  // Collapsed, every row is one toggle and nothing else.
  for (const id of [8401, 8405]) {
    await expect(row(page, id).getByRole('button')).toHaveCount(1);
    await expect(row(page, id).getByRole('link')).toHaveCount(0);
  }
  await expect(toggle).toHaveAccessibleName(
    /^demo-dev\/launch-kit-demo · Desktop build #8401 · /,
  );
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  // Only the expanded row has the actions, as real buttons with text.
  await expect(row(page, 8405).getByRole('link')).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(open).toBeFocused();
  await expect(open).toHaveAttribute('href', RUN_URL);
  await page.keyboard.press('Enter');
  await expect
    .poll(() => readCalls(page, 'open_run'))
    .toEqual([{ cmd: 'open_run', args: { url: RUN_URL } }]);
  await page.keyboard.press('Tab');
  await expect(copy).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notice(page, 'Link kopiert.')).toBeVisible();
  expect(await copied(page)).toEqual([RUN_URL]);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(page.context().pages()).toHaveLength(1);
  // A middle click takes the same way instead of a webview window.
  await open.click({ button: 'middle' });
  await expect
    .poll(async () => (await readCalls(page, 'open_run')).length)
    .toBe(2);
  expect(page.context().pages()).toHaveLength(1);

  await mock.configure({
    openError: 'Browser konnte nicht geöffnet werden.',
  });
  await open.click();
  await expect(
    notice(page, 'Browser konnte nicht geöffnet werden.'),
  ).toBeVisible();

  // Collapsing hides the actions again.
  await toggle.click();
  await expect(open).toHaveCount(0);
  await expect(copy).toHaveCount(0);
});

test('a refused clipboard explains that the link was not copied', async ({
  page,
}) => {
  await recordClipboard(page, true);
  await openNativeActivity(page);
  const finished = row(page, 8405);
  await finished.locator('.run-button').click();
  await finished
    .getByRole('button', { name: 'Link kopieren', exact: true })
    .click();
  await expect(notice(page, 'Link konnte nicht kopiert werden.')).toBeVisible();
  await expect(notice(page, 'Link kopiert.')).toHaveCount(0);
});

test('demo runs offer both actions disabled with the demo hint', async ({
  page,
}) => {
  await page.goto('/');
  await openPage(page, 'runs');
  const running = row(page, 8401);
  await expect(running.getByRole('button')).toHaveCount(1);
  await running.locator('.run-button').click();
  for (const name of ['Auf GitHub öffnen', 'Link kopieren']) {
    const action = running.getByRole('button', { name, exact: true });
    await expect(action).toBeDisabled();
    await expect(action).toHaveAttribute(
      'title',
      'Demo-Runs haben keinen GitHub-Link',
    );
  }
  await expect(
    running.getByText('Demo-Runs haben keinen GitHub-Link.', { exact: true }),
  ).toBeVisible();
});

for (const width of [360, 480]) {
  test(`rows fit status, time and actions without overflow at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 760 });
    await openNativeActivity(page);
    await row(page, 8405).locator('.run-button').click();
    await expect(
      row(page, 8405).getByRole('button', { name: 'Link kopieren' }),
    ).toBeVisible();
    const layout = await page.evaluate(() =>
      [...document.querySelectorAll('article.run')].map((run) => {
        const box = (selector: string) =>
          run.querySelector(selector)!.getBoundingClientRect();
        const button = box('.run-button');
        const body = box('.run-body');
        const side = box('.run-side');
        const meta = box('.run-meta');
        const targets = [...run.querySelectorAll('.run-links > *')].map(
          (action) => action.getBoundingClientRect(),
        );
        return {
          rowHeight: button.height,
          sideInside:
            side.right <= button.right && side.bottom <= button.bottom,
          besideText: side.left >= body.right,
          // One meta line: as tall as its branch chip.
          metaLines: meta.height,
          actionsInside: targets.every(
            (target) =>
              target.right <= run.getBoundingClientRect().right &&
              target.bottom <= run.getBoundingClientRect().bottom,
          ),
          minTarget: Math.min(
            Infinity,
            ...targets.flatMap((target) => [target.width, target.height]),
          ),
          actions: targets.length,
        };
      }),
    );
    expect(layout.map((item) => item.actions)).toEqual([0, 2]);
    for (const item of layout) {
      expect(item.rowHeight).toBeLessThanOrEqual(79);
      expect(item.sideInside).toBe(true);
      expect(item.besideText).toBe(true);
      expect(item.metaLines).toBeLessThanOrEqual(22);
      expect(item.actionsInside).toBe(true);
      expect(item.minTarget).toBeGreaterThanOrEqual(24);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
    ).toBe(false);
    await page.screenshot({
      path: testInfo.outputPath(`activity-rows-${width}.png`),
    });
  });
}

for (const { locale, open, copy, states } of [
  {
    locale: 'de-DE',
    open: 'Auf GitHub öffnen',
    copy: 'Link kopieren',
    states: ['Run abbrechen', 'Wirklich abbrechen?', 'Wird abgebrochen …'],
  },
  {
    locale: 'en-US',
    open: 'Open on GitHub',
    copy: 'Copy link',
    states: ['Cancel run', 'Really cancel?', 'Cancelling…'],
  },
])
  test.describe(`actions of an open run (${locale})`, () => {
    test.use({ locale });
    for (const width of [360, 401, 470, 471, 480])
      for (const link of [true, false])
        test(`stay in one row at ${width}px ${link ? 'with' : 'without'} a link, whatever the cancel button says`, async ({
          page,
        }) => {
          await page.setViewportSize({ width, height: 760 });
          await openMeasuredActivity(page, [
            { ...fixture.runs[0], htmlUrl: link ? RUN_URL : '' },
          ]);
          const run = row(page, 8401);
          await run.locator('.run-button').click();

          const github = run.getByRole(link ? 'link' : 'button', {
            name: open,
            exact: true,
          });
          await expect(github).toHaveText('GitHub');
          const copyLink = run.getByRole('button', { name: copy, exact: true });
          if (link) {
            await expect(github).toHaveAttribute('title', open);
            await expect(copyLink).toHaveAttribute('title', copy);
          }
          // Below the default width only the icon is left of „Link kopieren“.
          await expect(copyLink.getByText(copy)).toBeVisible({
            visible: width > 470,
          });

          const cancel = run.locator('.run-cancel');
          for (const [index, text] of states.entries()) {
            if (index === 2) await page.clock.runFor(500);
            if (index) await cancel.click();
            await expect(cancel).toHaveText(text);
            const layout = await run.evaluate((node) => {
              const box = (element: Element) => element.getBoundingClientRect();
              const links = node.querySelector('.run-links')!;
              const actions = [...links.children];
              return {
                boxes: actions.map((action) => {
                  const { left, right, top, width, height } = box(action);
                  return { left, right, top, width, height };
                }),
                cut: actions.some(
                  (action) => action.scrollWidth > action.clientWidth,
                ),
                left: box(links).left,
                right: box(links).right,
                card: box(node).right,
              };
            });
            const { boxes } = layout;
            expect(boxes).toHaveLength(3);
            expect(new Set(boxes.map((item) => item.top)).size).toBe(1);
            expect(layout.cut).toBe(false);
            expect(boxes[0]!.left).toBeCloseTo(layout.left, 0);
            expect(boxes[1]!.left).toBeGreaterThan(boxes[0]!.right);
            expect(boxes[2]!.left).toBeGreaterThan(boxes[1]!.right);
            // „Run abbrechen“ sits at the right end, inside the card.
            expect(boxes[2]!.right).toBeCloseTo(layout.right, 0);
            expect(layout.right).toBeLessThan(layout.card);
            for (const item of boxes) {
              expect(item.width).toBeGreaterThanOrEqual(24);
              expect(item.height).toBeGreaterThanOrEqual(24);
            }
          }
        });
  });

test('a row drops its run number at 360px and keeps it in its name', async ({
  page,
}) => {
  await openNativeActivity(page);
  const run = row(page, 8401);
  await expect(run.locator('.run-number')).toBeVisible();
  await page.setViewportSize({ width: 360, height: 560 });
  await expect(run.locator('.run-number')).toBeHidden();
  await expect(run.locator('.run-button')).toHaveAccessibleName(/ #8401 · /);
});

test('the details show when the run started beside its last update', async ({
  page,
}) => {
  await openNativeActivity(page);
  const finished = row(page, 8405);
  await finished.locator('.run-button').click();
  const facts = finished.locator('.run-fact');
  // Started 125 min and finished 120 min before 09:00 UTC, the same day.
  await expect(facts).toHaveText([
    /^Konto\s*\S/,
    /^Gestartet\s*06:55$/,
    /^Aktualisiert\s*07:00$/,
  ]);
});

test('a re-run reads from its own start, not from the first attempt days ago', async ({
  page,
}) => {
  const ago = (minutes: number) =>
    new Date(NOW - minutes * 60_000).toISOString();
  await openNativeActivity(page, {
    createdAt: ago(3 * 24 * 60),
    startedAt: ago(4),
  });
  const running = row(page, 8401);
  await expect(running.locator('.run-time')).toHaveText('seit 4 min');
  await running.locator('.run-button').click();
  await expect(
    running.locator('.run-fact').filter({ hasText: 'Gestartet' }),
  ).toContainText('08:56');
  // The overview counts from the same start.
  await page.keyboard.press('Control+2');
  await expect(page.locator('.pin-row .run-state')).toHaveText('4 min');
  await expect(page.locator('.repository-open').first()).toHaveText(/4 min$/);
});
