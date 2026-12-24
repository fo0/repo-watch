import { openConnection, openLaunch } from './support/demo';
import { expect, test, type Page } from './support/test';

test('settings tabs support keyboard navigation and keep updates reachable at narrow widths', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  const accounts = page.getByRole('tab', { name: 'Konten', exact: true });
  await accounts.focus();
  await accounts.press('End');
  const updates = page.getByRole('tab', { name: 'Updates', exact: true });
  await expect(updates).toBeFocused();
  await expect(updates).toHaveAttribute('aria-selected', 'true');
  await expect(
    page.getByText('In der Demo nicht verfügbar.', { exact: true }),
  ).toBeVisible();
  // The demo never offers checking or installing an update.
  await expect(
    page.getByRole('button', { name: /Nach Updates suchen|Installieren/ }),
  ).toHaveCount(0);
  await expect(page.getByLabel('Repositories filtern')).toHaveCount(0);
  const dialog = page.getByRole('dialog');
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await updates.press('Home');
  await expect(accounts).toBeFocused();
  await expect(
    page.getByRole('button', { name: 'Konto hinzufügen' }),
  ).toBeVisible();
});

test('the settings dialog traps Tab and Shift+Tab and closes with Escape', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: 'Einstellungen',
    exact: true,
  });
  const first = dialog.getByRole('button', { name: 'Dialog schließen' });
  await expect(first).toBeFocused();
  // „Speichern“ waits for a change (aria-disabled) but stays focusable.
  const save = dialog.getByRole('button', { name: 'Speichern', exact: true });
  await page.keyboard.press('Shift+Tab');
  await expect(save).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  // The loop holds on every tab: „Speichern“ stays the last element.
  await dialog.getByRole('tab', { name: 'Updates', exact: true }).click();
  await save.focus();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(save).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('closing settings with Escape returns focus to the settings button', async ({
  page,
}) => {
  await page.goto('/');
  const opener = page.getByRole('button', {
    name: 'Einstellungen',
    exact: true,
  });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', {
    name: 'Einstellungen',
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused({ timeout: 1000 });
});

test('a chained dialog returns focus to the opener of the first dialog', async ({
  page,
}) => {
  await page.goto('/');
  const opener = page.getByRole('button', {
    name: 'Einstellungen',
    exact: true,
  });
  await opener.focus();
  await page.keyboard.press('Enter');
  await page
    .getByRole('button', { name: 'Konto hinzufügen', exact: true })
    .click();
  const connect = page.getByRole('dialog', {
    name: 'GitHub verbinden',
    exact: true,
  });
  await expect(connect).toBeVisible();
  await connect.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(opener).toBeFocused({ timeout: 1000 });
});

test('every settings tab ends in the same footer: Abbrechen and Speichern', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: 'Einstellungen',
    exact: true,
  });
  await expect(dialog.getByRole('tab')).toHaveText([
    'Konten',
    'App',
    'Updates',
  ]);
  for (const name of ['Konten', 'App', 'Updates']) {
    await dialog.getByRole('tab', { name, exact: true }).click();
    const actions = dialog.locator('.modal-actions').getByRole('button');
    await expect(actions).toHaveText(['Abbrechen', 'Speichern']);
    // Nothing staged yet: „Speichern“ says why it is off.
    await expect(actions.last()).toBeDisabled();
    await expect(actions.last()).toHaveAttribute('title', 'Keine Änderungen');
    await expect(
      dialog.getByRole('button', { name: 'Schließen', exact: true }),
    ).toHaveCount(0);
    await expect(dialog.getByLabel('Repositories filtern')).toHaveCount(0);
  }
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('every dialog has a one-line title on the same edges as its body and actions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 760 });
  await page.goto('/');
  const check = async (title: string) => {
    const dialog = page.getByRole('dialog', { name: title, exact: true });
    const heading = dialog.locator('.modal-heading');
    await expect(heading).toHaveText(title);
    const box = (await heading.boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(56);
    const text = (await heading.getByRole('heading').boundingBox())!;
    const close = (await heading.getByRole('button').boundingBox())!;
    expect(
      Math.abs(text.y + text.height / 2 - close.y - close.height / 2),
    ).toBeLessThan(1);
    const cancel = await dialog
      .getByRole('button', { name: 'Abbrechen', exact: true })
      .boundingBox();
    expect(cancel!.x).toBe(text.x);
    return dialog;
  };
  await openLaunch(page);
  await check('Workflow starten');
  await page.keyboard.press('Escape');
  await openConnection(page);
  await check('GitHub verbinden');
  await page.keyboard.press('Escape');
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  const settings = await check('Einstellungen');
  const strip = (await settings.getByRole('tablist').boundingBox())!;
  const title = (await settings.getByRole('heading').first().boundingBox())!;
  const save = (await settings
    .getByRole('button', { name: 'Speichern', exact: true })
    .boundingBox())!;
  expect(strip.x).toBe(title.x);
  expect(strip.x + strip.width).toBeCloseTo(save.x + save.width, 1);
});

test('„Speichern“ carries the accent only while there is something to save', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await page.getByRole('tab', { name: 'App', exact: true }).click();
  const save = page.getByRole('button', { name: 'Speichern', exact: true });
  // --raised and --accent of the dark theme.
  await expect(save).toHaveCSS('background-color', 'rgb(24, 24, 28)');
  await expect(save).toHaveCSS('opacity', '1');
  await page.getByRole('radio', { name: 'Debug', exact: true }).check();
  await expect(save).toHaveCSS('background-color', 'rgb(181, 227, 122)');
  await page.getByRole('radio', { name: 'Info', exact: true }).check();
  await expect(save).toHaveCSS('background-color', 'rgb(24, 24, 28)');
});

/** Settings → App in the system language of the test. */
async function openAppTab(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto('/');
  await page
    .getByRole('button', { name: /^(Einstellungen|Settings)$/ })
    .click();
  await page.getByRole('tab', { name: 'App', exact: true }).click();
  return page.getByRole('tabpanel');
}
for (const locale of ['de-DE', 'en-US'])
  test.describe(`Settings → App rows (${locale})`, () => {
    test.use({ locale });

    test('every setting is one row and shows without scrolling at 480×760', async ({
      page,
    }) => {
      const panel = await openAppTab(page, 480, 760);
      expect(
        await panel.evaluate((node) => node.scrollHeight - node.clientHeight),
      ).toBe(0);
      const rows = await panel.locator('.setting').evaluateAll((nodes) =>
        nodes.map((node) => {
          const row = node.getBoundingClientRect();
          const label = node.querySelector('h3')!.getBoundingClientRect();
          const control = node.lastElementChild!.getBoundingClientRect();
          return {
            height: row.height,
            // Both centred on one line, the control at the right end.
            offset: Math.abs(
              label.top + label.bottom - control.top - control.bottom,
            ),
            left: label.left - row.left,
            right: row.right - control.right,
          };
        }),
      );
      expect(rows).toHaveLength(7);
      for (const row of rows) {
        expect(row.height).toBeGreaterThanOrEqual(44);
        expect(row.height).toBeLessThan(56);
        expect(row.offset).toBeLessThan(3);
        expect(row.left).toBeCloseTo(0, 1);
        expect(row.right).toBeCloseTo(0, 1);
      }
    });

    test('nothing overflows or is cut at 360×560', async ({ page }) => {
      const panel = await openAppTab(page, 360, 560);
      expect(
        await panel.evaluate((node) => {
          const edge = node.getBoundingClientRect().right;
          return [node, ...node.querySelectorAll('*')]
            .filter(
              (item) =>
                item.scrollWidth > item.clientWidth + 1 &&
                getComputedStyle(item).display !== 'inline' &&
                !(item instanceof SVGElement),
            )
            .concat(
              [...node.querySelectorAll('*')].filter(
                (item) => item.getBoundingClientRect().right > edge,
              ),
            )
            .map((item) => item.outerHTML);
        }),
      ).toEqual([]);
      // The demo's autostart note stays beside its label.
      const startup = await panel.locator('.startup-panel').boundingBox();
      expect(startup!.height).toBeLessThan(56);
    });
  });
