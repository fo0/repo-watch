import { expect, test, type Page } from './support/test';
import fixture from '../fixtures/demo.json' with { type: 'json' };
import { installTauriMock } from './support/tauriMock';
import { openPage, templateCard } from './support/demo';

/**
 * Labelled IPC mock of the native shell: a favorite change answers after
 * 350 ms, like a real IPC round trip, so the heart stays busy meanwhile.
 * While `refuse` is set, no favorite can be saved.
 */
async function nativePins(page: Page) {
  const mock = await installTauriMock<
    { fixture: typeof fixture },
    { refuse: boolean }
  >(
    page,
    ({ fixture }, state) => {
      const snapshot = {
        ...structuredClone(fixture),
        mode: 'live',
        stale: false,
        connectivity: 'online',
        message: undefined,
        uncertainStarts: [],
      };
      const later = () => new Promise((resolve) => setTimeout(resolve, 350));
      return async (cmd, args) => {
        if (cmd === 'snapshot' || cmd === 'refresh_snapshot')
          return structuredClone(snapshot);
        if (cmd === 'save_pin') {
          await later();
          if (state.refuse) throw 'Mock: gesperrt';
          const pin = args?.pin as (typeof snapshot.pins)[number];
          snapshot.pins = [
            ...snapshot.pins.filter((p) => p.id !== pin.id),
            pin,
          ];
          return structuredClone(snapshot);
        }
        if (cmd === 'delete_pin') {
          await later();
          snapshot.pins = snapshot.pins.filter((p) => p.id !== args?.pinId);
          return structuredClone(snapshot);
        }
        return null;
      };
    },
    { arg: { fixture }, state: { refuse: false } },
  );
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  await page.goto('/');
  return mock;
}

test('a workflow heart keeps focus while its favorite change runs', async ({
  page,
}) => {
  await nativePins(page);
  await openPage(page, 'overview');
  const kit = page.getByRole('region', {
    name: 'demo-dev/launch-kit-demo',
    exact: true,
  });
  await kit.locator('.repository-toggle').click();
  const heart = kit.getByRole('button', { name: /^Desktop build (aus|als)/ });
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await heart.focus();
  await page.keyboard.press('Enter');
  await expect(heart).toHaveAttribute('aria-disabled', 'true');
  await expect(heart).toBeFocused();
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  await expect(heart).not.toHaveAttribute('aria-disabled');
  await expect(heart).toBeFocused();
  // A press while the change runs changes nothing.
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
});

test('a favorite row heart keeps focus while the removal runs, then hands it on', async ({
  page,
}) => {
  await nativePins(page);
  await openPage(page, 'favorites');
  const heart = templateCard(page, 'Windows build').getByRole('button', {
    name: 'launch-kit-demo · Windows build aus Favoriten entfernen',
    exact: true,
  });
  await heart.focus();
  await page.keyboard.press('Enter');
  await expect(heart).toHaveAttribute('aria-disabled', 'true');
  await expect(heart).toBeFocused();
  await expect(heart).toHaveCount(0);
  // No row is left: focus lands on the page's title, never on <body>.
  await expect
    .poll(() => page.evaluate(() => document.activeElement !== document.body))
    .toBe(true);
});

test('a refused „Rückgängig“ gets focus back, a successful one hands it to the favorite', async ({
  page,
}) => {
  const mock = await nativePins(page);
  await openPage(page, 'favorites');
  const card = templateCard(page, 'Windows build');
  await card
    .getByRole('button', {
      name: 'launch-kit-demo · Windows build aus Favoriten entfernen',
      exact: true,
    })
    .click();
  await mock.configure({ refuse: true });
  const undo = page.getByRole('button', { name: 'Rückgängig', exact: true });
  await undo.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('Mock: gesperrt');
  await expect(undo).toBeFocused();
  // The same key tries again.
  await mock.configure({ refuse: false });
  await page.keyboard.press('Enter');
  await expect(card.locator('.pin-open')).toBeFocused();
  await expect(undo).toHaveCount(0);
});
