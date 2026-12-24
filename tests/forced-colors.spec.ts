import { expect, test, type Page } from './support/test';
import {
  historyButton,
  openLaunch,
  openPage,
  startableFavorite,
} from './support/demo';

/** Resolves a CSS system color in the page, e.g. `Canvas`. */
const systemColor = (page: Page, color: string) =>
  page.evaluate((color) => {
    const probe = document.createElement('span');
    probe.style.forcedColorAdjust = 'none';
    probe.style.color = color;
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, color);

test('run strip cells stay apart in forced colors', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  const cell = (repo: string, tone: string) =>
    page
      .getByRole('region', { name: repo, exact: true })
      .locator(`.strip-cell[data-tone="${tone}"]`)
      .first();
  const paint = (locator: ReturnType<typeof cell>) =>
    locator.evaluate((node) => {
      const computed = getComputedStyle(node);
      return {
        background: computed.backgroundColor,
        border: computed.borderTopColor,
        borderWidth: computed.borderTopWidth,
      };
    });
  const ok = await paint(cell('demo-dev/launch-kit-demo', 'ok'));
  const fail = await paint(cell('demo-dev/website-demo', 'fail'));
  // Its usual time is unknown, so its fill covers the whole cell.
  const running = await paint(
    cell('demo-dev/launch-kit-demo', 'run').locator('.run-progress'),
  );
  const queued = await paint(cell('demo-dev/launch-kit-demo', 'queue'));
  const none = await paint(cell('demo-dev/website-demo', 'none'));
  // Success solid text colour, failure Mark, running Highlight; other runs a
  // text-coloured ring and empty cells a grey one on the canvas.
  expect(ok.background).toBe(await systemColor(page, 'CanvasText'));
  expect(fail.background).toBe(await systemColor(page, 'Mark'));
  expect(running.background).toBe(await systemColor(page, 'Highlight'));
  expect(queued.background).toBe(await systemColor(page, 'Canvas'));
  expect(queued.border).toBe(await systemColor(page, 'CanvasText'));
  expect(none.background).toBe(await systemColor(page, 'Canvas'));
  expect(none.border).toBe(await systemColor(page, 'GrayText'));
  expect(none.borderWidth).toBe('1px');
  const fills = [ok, fail, running, queued].map((cell) => cell.background);
  expect(new Set(fills).size).toBe(4);
  expect(none.border).not.toBe(queued.border);
});

test('the live dot of „Läuft gerade“ stays visible in forced colors', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  const dot = page.locator('.live-dot');
  await expect(dot).toHaveCSS(
    'background-color',
    await systemColor(page, 'Highlight'),
  );
  await expect(dot).toHaveCSS('box-shadow', 'none');
});

test('the Verlauf button keeps badge and pressed state in forced colors', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  const button = historyButton(page);
  const badge = button.locator('.history-badge');
  const highlight = await systemColor(page, 'Highlight');
  await expect(badge).toHaveCSS('background-color', highlight);
  await expect(button).not.toHaveCSS('background-color', highlight);
  await button.click();
  await expect(button).toHaveCSS('background-color', highlight);
  await expect(badge).toHaveCSS(
    'background-color',
    await systemColor(page, 'Canvas'),
  );
  await expect(badge).toHaveCSS('color', await systemColor(page, 'CanvasText'));
});

test('a stop button whose cancel is on its way is grey in forced colors', async ({
  page,
}) => {
  // The demo answers after 300 ms; a paused clock holds the cancel in flight.
  await page.clock.install();
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  await page.clock.pauseAt(Date.now() + 2000);
  const grey = await systemColor(page, 'GrayText');
  const stop = page.locator('.live-row [data-cancel-run="8401"]');
  await stop.click();
  await page.clock.runFor(500);
  await stop.click();
  await expect(stop).toHaveAttribute('aria-disabled', 'true');
  await expect(stop).toHaveCSS('color', grey);
  await openPage(page, 'runs');
  const run = page.locator('article.run').filter({ hasText: '#8401' });
  await run.locator('.run-button').click();
  const cancel = run.locator('.run-cancel');
  await expect(cancel).toHaveAttribute('aria-disabled', 'true');
  await expect(cancel).toHaveCSS('color', grey);
});

test('Verlauf status tiles and dots stay apart in forced colors', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  await openPage(page, 'runs');
  const run = (id: number) =>
    page.locator('article.run').filter({ hasText: `#${id}` });
  const paint = (id: number) =>
    run(id).evaluate((node) => {
      const tile = getComputedStyle(node.querySelector('.status-tile')!);
      const dot = getComputedStyle(
        node.querySelector('.run-status')!,
        '::before',
      );
      return {
        tile: tile.backgroundColor,
        tileBorder: tile.borderTopColor,
        dot: dot.backgroundColor,
        dotBorder: dot.borderTopColor,
      };
    });
  const running = await paint(8401);
  const waiting = await paint(8403);
  const failed = await paint(8404);
  const succeeded = await paint(8405);
  // Tints vanish: running fills Highlight and failure Mark, the rest keep a
  // text-coloured outline; dots like the run strip, success solid.
  expect(running.tile).toBe(await systemColor(page, 'Highlight'));
  expect(failed.tile).toBe(await systemColor(page, 'Mark'));
  expect(succeeded.tileBorder).toBe(await systemColor(page, 'CanvasText'));
  expect(waiting.tileBorder).toBe(await systemColor(page, 'CanvasText'));
  expect(running.dot).toBe(await systemColor(page, 'Highlight'));
  expect(failed.dot).toBe(await systemColor(page, 'Mark'));
  expect(succeeded.dot).toBe(await systemColor(page, 'CanvasText'));
  expect(waiting.dot).toBe(await systemColor(page, 'Canvas'));
  expect(waiting.dotBorder).toBe(await systemColor(page, 'CanvasText'));
  expect(
    new Set([running, failed, succeeded, waiting].map((item) => item.dot)).size,
  ).toBe(4);
  // The open history note's button keeps a frame where its fill vanishes.
  const info = page.getByRole('button', {
    name: 'Hinweis zum Verlauf',
    exact: true,
  });
  await expect(info).toHaveCSS('outline-style', 'none');
  await info.click();
  await expect(info).toHaveCSS('outline-style', 'solid');
});

test('favorite rows keep their heart filled and their start outlined in forced colors', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  await startableFavorite(page);
  const row = page
    .getByRole('region', { name: 'Favoriten', exact: true })
    .locator('.pin-row')
    .first();
  const heart = await row
    .locator('.pin-heart svg')
    .evaluate((node) => getComputedStyle(node).fill);
  expect(heart).toBe(await systemColor(page, 'ButtonText'));
  await expect(row.locator('.pin-start')).toHaveCSS(
    'border-top-color',
    await systemColor(page, 'ButtonText'),
  );
});

test('the chosen „Darstellung“ and „Speichern“ without changes stay marked in forced colors on a light OS', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'light' });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Einstellungen' });
  await dialog.getByRole('tab', { name: 'App', exact: true }).click();
  const choice = (name: string) =>
    dialog.locator('.theme-option').filter({
      has: page.getByRole('radio', { name, exact: true }),
    });
  const save = dialog.getByRole('button', { name: 'Speichern', exact: true });
  const grey = await systemColor(page, 'GrayText');
  await expect(save).toHaveCSS('color', grey);
  await choice('Dunkel').getByRole('radio').check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const highlight = await systemColor(page, 'Highlight');
  await expect(choice('Dunkel')).toHaveCSS('border-top-color', highlight);
  await expect(choice('Hell')).not.toHaveCSS('border-top-color', highlight);
  // Its radio is invisible, so the segment is filled like the selected tab.
  await expect(choice('Dunkel')).toHaveCSS('background-color', highlight);
  await expect(choice('Dunkel')).toHaveCSS(
    'color',
    await systemColor(page, 'HighlightText'),
  );
  await expect(save).not.toHaveCSS('color', grey);
});

test('the switch of „Updates automatisch installieren“ tells on from off in forced colors', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await page.getByRole('tab', { name: 'Updates', exact: true }).click();
  const drawn = page.locator('.update-panel .switch');
  await expect(drawn).toHaveCSS(
    'background-color',
    await systemColor(page, 'Highlight'),
  );
  await page.getByRole('checkbox').uncheck();
  await expect(drawn).toHaveCSS(
    'background-color',
    await systemColor(page, 'Canvas'),
  );
});

test('the arrow of a select reads like its text in forced colors, on and off', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  const select = (await openLaunch(page)).getByLabel('Workflow', {
    exact: true,
  });
  const arrow = select.locator('xpath=following-sibling::*[1]');
  await expect(arrow).toHaveCSS(
    'stroke',
    await systemColor(page, 'CanvasText'),
  );
  // As while a start runs.
  await select.evaluate((node: HTMLSelectElement) => (node.disabled = true));
  const grey = await systemColor(page, 'GrayText');
  await expect(select).toHaveCSS('color', grey);
  await expect(arrow).toHaveCSS('stroke', grey);
});
