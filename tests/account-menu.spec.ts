import { expect, test } from './support/test';
import { accountMenuButton, chooseAccount } from './support/demo';
import {
  accountNames,
  action,
  menu,
  radio,
  status,
} from './support/accountMenu';

test.describe('browser demo', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(accountMenuButton(page)).toBeEnabled();
  });

  test('the menu lists all accounts, the aggregate and the account actions', async ({
    page,
  }) => {
    const trigger = accountMenuButton(page);
    await expect(trigger).toHaveAccessibleName(
      'Konto: Alle Konten – Konto wechseln',
    );
    await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(menu(page)).toHaveCount(0);
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(menu(page)).toBeVisible();
    await expect(accountNames(page)).toHaveText([
      'Alle Konten',
      'demo-dev',
      'team-demo',
    ]);
    await expect(radio(page, 'Alle Konten')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(radio(page, 'demo-dev')).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await expect(page.getByRole('menuitem')).toHaveText([
      'Konto verbinden …',
      'Konten verwalten …',
    ]);
    await expect(radio(page, 'Alle Konten')).toBeFocused();
    // A press on the label or separator inside keeps the menu open.
    await menu(page).getByText('Konto', { exact: true }).click();
    await page.locator('.menu-separator').click({ force: true });
    await expect(menu(page)).toBeVisible();
    // A click outside closes the menu and leaves the page as it was.
    await page
      .getByRole('heading', { name: 'Repositories', exact: true })
      .click();
    await expect(menu(page)).toHaveCount(0);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  test('a right or middle press on the button of the open menu closes it', async ({
    page,
  }) => {
    const trigger = accountMenuButton(page);
    for (const button of ['right', 'middle'] as const) {
      await trigger.click();
      await expect(menu(page)).toBeVisible();
      await trigger.click({ button });
      await expect(menu(page)).toHaveCount(0);
      await expect(trigger).toBeFocused();
    }
  });

  test('arrow keys, Home and End move through the items; Escape returns focus', async ({
    page,
  }) => {
    const trigger = accountMenuButton(page);
    // Records whether the panel's own Escape handling saw the key as handled.
    await page.evaluate(() =>
      window.addEventListener('keydown', (event) => {
        if (event.key === 'Escape')
          document.body.dataset.escapeHandled = String(event.defaultPrevented);
      }),
    );
    await trigger.focus();
    await page.keyboard.press('ArrowDown');
    await expect(radio(page, 'Alle Konten')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(radio(page, 'demo-dev')).toBeFocused();
    await page.keyboard.press('End');
    await expect(action(page, 'Konten verwalten …')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(radio(page, 'Alle Konten')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(action(page, 'Konten verwalten …')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(radio(page, 'Alle Konten')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    // The menu consumed Escape (preventDefault), so the panel skips it.
    await expect(page.locator('body')).toHaveAttribute(
      'data-escape-handled',
      'true',
    );

    // ArrowUp opens on the last item; Tab closes and moves on from the button.
    await page.keyboard.press('ArrowUp');
    await expect(action(page, 'Konten verwalten …')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(menu(page)).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Aktualisieren', exact: true }),
    ).toBeFocused();
  });

  test('switching the account with the keyboard changes the shown data', async ({
    page,
  }) => {
    await expect(
      page.getByText('demo-dev/launch-kit-demo', { exact: true }).first(),
    ).toBeVisible();
    const trigger = accountMenuButton(page);
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(radio(page, 'Alle Konten')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(radio(page, 'team-demo')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu(page)).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAccessibleName(
      'Konto: team-demo – Konto wechseln',
    );
    await expect(status(page)).toContainText('team-demo');
    await expect(
      page.getByText('example-org/runner-tools-demo', { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText('demo-dev/launch-kit-demo', { exact: true }),
    ).toHaveCount(0);
    await trigger.click();
    await expect(radio(page, 'team-demo')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(radio(page, 'Alle Konten')).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await page.keyboard.press('Escape');
    await chooseAccount(page, 'Alle Konten');
    await expect(
      page.getByText('demo-dev/launch-kit-demo', { exact: true }).first(),
    ).toBeVisible();
  });

  test('„Konto verbinden …“ opens the connection dialog and focus comes back', async ({
    page,
  }) => {
    await accountMenuButton(page).click();
    await action(page, 'Konto verbinden …').click();
    const dialog = page.getByRole('dialog', { name: 'GitHub verbinden' });
    await expect(dialog).toBeVisible();
    await expect(menu(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(accountMenuButton(page)).toBeFocused();
  });

  test('„Konten verwalten …“ opens settings on the accounts tab', async ({
    page,
  }) => {
    await accountMenuButton(page).click();
    await action(page, 'Konten verwalten …').click();
    const dialog = page.getByRole('dialog', {
      name: 'Einstellungen',
      exact: true,
    });
    await expect(
      dialog.getByRole('tab', { name: 'Konten', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(accountMenuButton(page)).toBeFocused();
  });

  test('the menu fits the 360px window and the brand keeps only its icon', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await expect(
      page.getByRole('heading', { name: 'RepoWatch' }),
    ).toBeAttached();
    await accountMenuButton(page).click();
    const box = await menu(page).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360);
    const bar = await page.locator('.app-bar').boundingBox();
    expect(bar!.height).toBeLessThanOrEqual(56);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
    ).toBe(false);
  });
});
