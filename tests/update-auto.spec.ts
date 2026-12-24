import { expect, test, type Page } from './support/test';
import fixture from '../fixtures/demo.json' with { type: 'json' };
import {
  type TauriMock,
  installTauriMock,
  readCalls,
} from './support/tauriMock';

/**
 * Automatic updates (ADR-0011) against a labelled IPC mock: a release found by
 * a background check installs without a click once the app is idle; the
 * setting in Settings → Updates is on by default and staged.
 */
type AutoMock = {
  setting: { enabled: boolean; attempted: string | null };
  /** What `panel_shown` answers: whether the panel window is on screen. */
  shown: boolean;
  /** Holds `auto_update` for this many ms, like a refresh that owns the service. */
  readDelay: number;
  readError: boolean;
  /** The demo fixture's account and runs instead of an empty panel. */
  connected: boolean;
};
let mock: TauriMock<AutoMock>;

const VERSION = '2026.1101.905';
const dialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Einstellungen', exact: true });
const toggle = (page: Page) =>
  dialog(page).getByRole('checkbox', {
    name: 'Updates automatisch installieren',
  });
/** The knob's place in the drawn switch: left off, right on, between unread. */
const knob = (page: Page) =>
  dialog(page)
    .locator('.update-panel .switch')
    .evaluate((node) => parseFloat(getComputedStyle(node, '::after').left));
const installs = (page: Page) => readCalls(page, 'install_update');

async function start(page: Page, state: Partial<AutoMock>) {
  // The page reports no keyboard focus, like a panel hidden in the tray.
  await page.addInitScript(() => {
    Document.prototype.hasFocus = () => false;
  });
  mock = await installTauriMock<{ fixture: typeof fixture }, AutoMock>(
    page,
    ({ fixture }, state) => {
      const snapshot = {
        ...structuredClone(fixture),
        ...(!state.connected && {
          accounts: [],
          repos: [],
          workflows: [],
          runs: [],
          pins: [],
        }),
        mode: 'live',
        stale: false,
        connectivity: 'online',
      };
      return async (cmd, args) => {
        // An accepted cancel leaves its run open, as while GitHub stops it.
        if (['snapshot', 'refresh_snapshot', 'cancel_run'].includes(cmd))
          return structuredClone(snapshot);
        if (cmd === 'check_update')
          return {
            version: '2026.1101.905',
            notes: '* feat: synthetische Änderung',
            date: '2026-11-01T09:05:00Z',
          };
        if (cmd === 'auto_update') {
          await new Promise((resolve) => setTimeout(resolve, state.readDelay));
          if (state.readError) throw 'Dienst nicht verfügbar.';
          return state.setting;
        }
        if (cmd === 'set_auto_update') {
          state.setting = { ...state.setting, enabled: !!args?.enabled };
          return state.setting;
        }
        if (cmd === 'panel_shown') return state.shown;
        // The real shell starts the installer here and exits the app.
        if (cmd === 'install_update') return true;
        return null;
      };
    },
    {
      arg: { fixture },
      state: {
        setting: { enabled: true, attempted: null },
        shown: false,
        readDelay: 0,
        readError: false,
        connected: false,
        ...state,
      },
    },
  );
  await page.goto('/');
}

test('a background find installs silently while the panel is out of sight', async ({
  page,
}) => {
  await start(page, {});
  await expect.poll(async () => (await installs(page)).length).toBe(1);
  expect((await installs(page))[0]?.args).toMatchObject({ automatic: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('it waits while the panel is on screen and installs once it hides', async ({
  page,
}) => {
  await start(page, { shown: true });
  await expect(page.getByText(`Update ${VERSION} verfügbar`)).toBeVisible();
  await expect
    .poll(async () => (await readCalls(page, 'panel_shown')).length)
    .toBeGreaterThan(0);
  expect(await installs(page)).toHaveLength(0);
  await mock.configure({ shown: false });
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect.poll(async () => (await installs(page)).length).toBe(1);
});

test('an accepted cancel whose run stays open does not hold it back', async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  await page.clock.install();
  await start(page, { shown: true, connected: true });
  await expect(page.getByText(`Update ${VERSION} verfügbar`)).toBeVisible();
  const stop = page.locator('.live-row [data-cancel-run="8401"]');
  await stop.click();
  // The confirming click counts from 500 ms on.
  await page.clock.runFor(500);
  await stop.click();
  await expect(stop).toHaveAccessibleName(/wird abgebrochen$/);
  await expect(page.getByText('Abbruch von #8401 angefordert.')).toBeVisible();
  await mock.configure({ shown: false });
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect.poll(async () => (await installs(page)).length).toBe(1);
  await expect(stop).toHaveAccessibleName(/wird abgebrochen$/);
});

test('a version tried before falls back to the banner and „Installieren“', async ({
  page,
}) => {
  await start(page, { setting: { enabled: true, attempted: VERSION } });
  await expect(page.getByText(`Update ${VERSION} verfügbar`)).toBeVisible();
  await expect
    .poll(async () => (await readCalls(page, 'auto_update')).length)
    .toBeGreaterThan(0);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  expect(await installs(page)).toHaveLength(0);
  await page.getByRole('button', { name: 'Ansehen', exact: true }).click();
  await page
    .getByRole('region', { name: 'App-Update' })
    .getByRole('button', { name: 'Installieren', exact: true })
    .click();
  await expect.poll(async () => (await installs(page)).length).toBe(1);
  expect((await installs(page))[0]?.args).toMatchObject({ automatic: false });
});

test('the setting is on by default and applies only with „Speichern“', async ({
  page,
}) => {
  await start(page, { shown: true });
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await dialog(page)
    .getByRole('tab', { name: /^Updates/ })
    .click();
  await expect(toggle(page)).toBeChecked();
  const save = dialog(page).getByRole('button', {
    name: 'Speichern',
    exact: true,
  });
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await toggle(page).uncheck();
  await expect(save).not.toHaveAttribute('aria-disabled');
  expect(await readCalls(page, 'set_auto_update')).toHaveLength(0);
  await save.click();
  await expect(dialog(page)).toHaveCount(0);
  const saved = await readCalls(page, 'set_auto_update');
  expect(saved.map((call) => call.args)).toEqual([{ enabled: false }]);
  // Off: hiding the panel installs nothing; the banner stays the way in.
  await mock.configure({ shown: false });
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.getByText(`Update ${VERSION} verfügbar`)).toBeVisible();
  expect(await installs(page)).toHaveLength(0);
});

async function openUpdates(page: Page) {
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await dialog(page)
    .getByRole('tab', { name: /^Updates/ })
    .click();
}

test('the switch shows and takes nothing before the stored setting is read', async ({
  page,
}) => {
  await start(page, {
    shown: true,
    setting: { enabled: false, attempted: null },
  });
  await mock.configure({ readDelay: 400 });
  await openUpdates(page);
  await expect(toggle(page)).toBeDisabled();
  await expect(toggle(page)).toBeChecked({ indeterminate: true });
  const drawn = dialog(page).locator('.update-panel .switch');
  const neutral = await drawn.evaluate(
    (node) => getComputedStyle(node).backgroundColor,
  );
  await expect(drawn).toHaveCSS('opacity', '0.42');
  expect(await knob(page)).toBe(8.5);
  await toggle(page).click({ force: true });
  await expect(toggle(page)).toBeEnabled();
  await expect(toggle(page)).toBeChecked({ checked: false });
  await expect(drawn).toHaveCSS('opacity', '1');
  await expect(drawn).toHaveCSS('background-color', neutral);
  await expect.poll(() => knob(page)).toBe(2);
  // The stored value is the baseline: switching it on is a change.
  await toggle(page).check();
  await expect(drawn).not.toHaveCSS('background-color', neutral);
  await expect.poll(() => knob(page)).toBe(15);
  await dialog(page)
    .getByRole('button', { name: 'Speichern', exact: true })
    .click();
  await expect(dialog(page)).toHaveCount(0);
  const saved = await readCalls(page, 'set_auto_update');
  expect(saved.map((call) => call.args)).toEqual([{ enabled: true }]);
});

test('a setting that cannot be read says so and is read again on the next visit', async ({
  page,
}) => {
  await start(page, { shown: true, readError: true });
  await openUpdates(page);
  await expect(dialog(page).getByRole('alert')).toHaveText(
    'Dienst nicht verfügbar.',
  );
  await expect(toggle(page)).toBeDisabled();
  await expect(toggle(page)).toBeChecked({ indeterminate: true });
  await mock.configure({ readError: false });
  await dialog(page).getByRole('tab', { name: 'App', exact: true }).click();
  await dialog(page)
    .getByRole('tab', { name: /^Updates/ })
    .click();
  await expect(toggle(page)).toBeChecked();
  await expect(toggle(page)).toBeEnabled();
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
});

test('the browser demo keeps the setting in its own storage', async ({
  page,
}) => {
  await page.goto('/');
  const open = async () => {
    await page
      .getByRole('button', { name: 'Einstellungen', exact: true })
      .click();
    await dialog(page)
      .getByRole('tab', { name: /^Updates/ })
      .click();
  };
  await open();
  await expect(toggle(page)).toBeChecked();
  // The tooltip's detail reaches screen readers as the switch's description.
  await expect(toggle(page)).toHaveAccessibleDescription(
    'Installiert gefundene Updates still, sobald RepoWatch nicht benutzt wird, und startet im Tray neu.',
  );
  await toggle(page).uncheck();
  await dialog(page)
    .getByRole('button', { name: 'Abbrechen', exact: true })
    .click();
  await open();
  await expect(toggle(page)).toBeChecked();
  await toggle(page).uncheck();
  await dialog(page)
    .getByRole('button', { name: 'Speichern', exact: true })
    .click();
  await expect(dialog(page)).toHaveCount(0);
  await page.reload();
  await open();
  await expect(toggle(page)).not.toBeChecked();
});
