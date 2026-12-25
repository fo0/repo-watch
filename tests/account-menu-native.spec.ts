import { expect, test, type Page } from './support/test';
import fixture from '../fixtures/demo.json' with { type: 'json' };
import { accountMenuButton, chooseAccount } from './support/demo';
import {
  accountNames,
  action,
  menu,
  radio,
  status,
} from './support/accountMenu';
import { installTauriMock, readCommands } from './support/tauriMock';

/**
 * Native panel (labelled IPC mock) with two entries of the same login, or
 * only the first `connected` of them.
 */
async function native(
  page: Page,
  saved: string | null = null,
  connected = 2,
  login = 'fixture-user',
) {
  if (saved)
    await page.addInitScript(
      (saved) =>
        localStorage.setItem(
          'repowatch.activeAccount.v1',
          JSON.stringify(saved),
        ),
      saved,
    );
  await installTauriMock<
    { fixture: typeof fixture; connected: number; login: string },
    Record<string, never>
  >(
    page,
    ({ fixture, connected, login }) => {
      const accounts = [
        { id: 'github-42', login, label: 'GitHub · Token' },
        {
          id: 'github-device-42',
          login,
          label: 'GitHub · Browser',
        },
      ].slice(0, connected);
      const snapshot = {
        ...structuredClone(fixture),
        mode: 'live',
        stale: false,
        connectivity: 'online',
        accounts,
        repos: accounts.map((account, index) => ({
          ...fixture.repos[0],
          id: `${account.id}:repo`,
          accountId: account.id,
          name: index ? 'browser-repo' : 'token-repo',
          selected: true,
        })),
        workflows: accounts.map((account, index) => ({
          ...fixture.workflows[0],
          id: 100 + index,
          repoId: `${account.id}:repo`,
          name: index ? 'Browser Workflow' : 'Token Workflow',
        })),
        runs: [],
        pins: [],
      };
      return (cmd) => {
        if (cmd === 'snapshot' || cmd === 'refresh_snapshot')
          return structuredClone(snapshot);
        if (cmd === 'browser_auth_config') return { configured: true };
        if (cmd === 'discover_local_auth') return { accounts: [], notices: [] };
        return null;
      };
    },
    { arg: { fixture, connected, login }, state: {} },
  );
  await page.goto('/');
  await expect(accountMenuButton(page)).toBeEnabled();
}

test.describe('native', () => {
  test('a long account name shortens at 441px, the brand stays whole', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 441, height: 760 });
    await native(page, 'github-device-42');
    const cut = (selector: string) =>
      page
        .locator(selector)
        .evaluate((node) => node.scrollWidth > node.clientWidth);
    expect(await cut('.account-name')).toBe(true);
    // Every box inside the bar ends before the next one starts.
    const [brand, name, account, settings, bar] = [
      (await page.locator('.brand-home').boundingBox())!,
      (await page.locator('.brand-name').boundingBox())!,
      (await page.locator('.account-trigger').boundingBox())!,
      (await page
        .getByRole('button', { name: 'Einstellungen', exact: true })
        .boundingBox())!,
      (await page.locator('.app-bar').boundingBox())!,
    ];
    expect(name.x + name.width).toBeLessThanOrEqual(brand.x + brand.width);
    expect(brand.x + brand.width).toBeLessThanOrEqual(account.x);
    expect(settings.x + settings.width).toBeLessThanOrEqual(bar.x + bar.width);
  });

  for (const width of [360, 480])
    test(`a menu with long account names stays inside the panel at ${width}px`, async ({
      page,
    }) => {
      const login = 'fixture-user-with-a-long-login-name-39c';
      await page.setViewportSize({ width, height: 760 });
      await native(page, 'github-42', 2, login);
      const trigger = accountMenuButton(page);
      await trigger.click();
      const [box, button, first] = [
        (await menu(page).boundingBox())!,
        (await trigger.boundingBox())!,
        (await page.locator('.account-list .avatar').first().boundingBox())!,
      ];
      expect(box.x).toBeGreaterThanOrEqual(8);
      expect(box.x + box.width).toBeLessThanOrEqual(width - 8);
      expect(box.y).toBeGreaterThanOrEqual(button.y + button.height);
      expect(first.x).toBeGreaterThan(box.x);
      // Two sources of one login differ at the end, which the row cuts off.
      for (const source of ['Token', 'Browser'])
        await expect(
          radio(page, `${login} · ${source}`).locator('.menu-item-label'),
        ).toHaveAttribute('title', `${login} · ${source}`);
    });

  test('without a chosen account nothing is checked and no aggregate is offered', async ({
    page,
  }) => {
    await native(page);
    const trigger = accountMenuButton(page);
    await expect(trigger).toHaveAccessibleName(
      'Kein aktives Konto – Konto wechseln',
    );
    await expect(status(page)).toContainText('Kein aktives Konto');
    await trigger.click();
    await expect(accountNames(page)).toHaveText([
      'fixture-user · Token',
      'fixture-user · Browser',
    ]);
    await expect(radio(page, 'Alle Konten')).toHaveCount(0);
    for (const item of await page.getByRole('menuitemradio').all())
      await expect(item).toHaveAttribute('aria-checked', 'false');
    // Opening and moving through the menu never picks an account.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(status(page)).toContainText('Kein aktives Konto');
    expect(
      await page.evaluate(() =>
        localStorage.getItem('repowatch.activeAccount.v1'),
      ),
    ).toBeNull();
  });

  test('without a connected account the menu offers only the account actions', async ({
    page,
  }) => {
    await native(page, null, 0);
    await accountMenuButton(page).click();
    await expect(page.getByRole('menuitemradio')).toHaveCount(0);
    await expect(menu(page).getByText('Konto', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('menuitem')).toHaveText([
      'Konto verbinden …',
      'Konten verwalten …',
    ]);
    await expect(action(page, 'Konto verbinden …')).toBeFocused();
  });

  test('choosing an entry activates exactly that source and is remembered', async ({
    page,
  }) => {
    await native(page, 'github-42');
    await expect(status(page)).toContainText('fixture-user · Token');
    await expect(
      page.getByText('demo-dev/token-repo', { exact: true }).first(),
    ).toBeVisible();
    await chooseAccount(page, 'fixture-user · Browser');
    await expect(status(page)).toContainText('fixture-user · Browser');
    await expect(
      page.getByText('demo-dev/browser-repo', { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText('demo-dev/token-repo', { exact: true }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        JSON.parse(
          localStorage.getItem('repowatch.activeAccount.v1') ?? 'null',
        ),
      ),
    ).toBe('github-device-42');
    await accountMenuButton(page).click();
    await expect(radio(page, 'fixture-user · Browser')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(radio(page, 'fixture-user · Token')).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await page.keyboard.press('Escape');
    expect(await readCommands(page)).not.toContain('dispatch_workflow');
  });

  test('„Konto verbinden …“ opens the native connection dialog', async ({
    page,
  }) => {
    await native(page, 'github-42');
    await accountMenuButton(page).click();
    await action(page, 'Konto verbinden …').click();
    const dialog = page.getByRole('dialog', { name: 'GitHub verbinden' });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole('heading', { name: 'Anmeldeart wählen' }),
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(accountMenuButton(page)).toBeFocused();
  });
});
