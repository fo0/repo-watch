import fixture from '../fixtures/demo.json' with { type: 'json' };
import { expect, test, type Page } from './support/test';
import { openPage } from './support/demo';
import { menuButton, openNative, repoRow } from './support/nativeRepos';
import { installTauriMock } from './support/tauriMock';

/**
 * Rows that change their place while the user is in the list: a refresh (F5)
 * reports a newer push or a completed run.
 */
const names = (page: Page) => page.locator('.repository-card .repository-name');
const scrollTop = (page: Page) =>
  page.locator('.content').evaluate((node) => node.scrollTop);
const scrollToEnd = (page: Page) =>
  page.locator('.content').evaluate((node) => {
    node.scrollTop = node.scrollHeight;
    return node.scrollTop;
  });

test('a focused repository row that moves out of sight does not scroll the list', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 500 });
  const mock = await openNative(page, { more: 14 });
  await openPage(page, 'repos');
  const toggle = repoRow(page, 'demo-dev/bulk-01-demo').locator(
    '.repository-toggle',
  );
  await toggle.focus();
  const before = await scrollToEnd(page);
  await expect(toggle).not.toBeInViewport();

  await mock.configure({ pushed: 'bulk-01-demo' });
  await page.keyboard.press('F5');
  await expect(names(page).first()).toHaveText('demo-dev/bulk-01-demo');
  await expect(toggle).toBeFocused();
  await expect(toggle).not.toBeInViewport();
  expect(await scrollTop(page)).toBeGreaterThanOrEqual(before);
});

test('a focused run that completes out of sight does not scroll the Verlauf', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 500 });
  const mock = await openNative(page, { history: 10 });
  await openPage(page, 'runs');
  const run = page.locator('article.run').filter({ hasText: '#8401' });
  await run.locator('.run-button').focus();
  const before = await scrollToEnd(page);
  await expect(run).not.toBeInViewport();

  await mock.configure({ completed: 8401 });
  await page.keyboard.press('F5');
  await expect(
    page.getByRole('group', { name: 'Abgeschlossen' }).locator(run),
  ).toHaveCount(1);
  await expect(run.locator('.run-button')).toBeFocused();
  await expect(run).not.toBeInViewport();
  expect(await scrollTop(page)).toBeGreaterThanOrEqual(before);
});

for (const [ends, stays] of [
  [8402, 8401],
  [8401, 8402],
])
  test(`focus on a running row that ends moves to the row ${ends === 8402 ? 'below' : 'above'} it, then to the search field`, async ({
    page,
  }) => {
    const mock = await openNative(page);
    const live = (id: number) =>
      page.locator('.live-row').filter({ hasText: `#${id}` });
    await expect(page.locator('.live-row')).toHaveCount(2);
    await live(ends!)
      .getByRole('button', { name: /abbrechen/ })
      .focus();
    await mock.configure({ completed: ends! });
    await page.keyboard.press('F5');
    await expect(live(ends!)).toHaveCount(0);
    await expect(live(stays!).locator('.live-run')).toBeFocused();
    // The only row ends: no neighbour is left.
    await mock.configure({ completed: stays! });
    await page.keyboard.press('F5');
    await expect(live(stays!)).toHaveCount(0);
    await expect(page.getByLabel('Übersicht durchsuchen')).toBeFocused();
  });

/** What the next refresh reports about the three open runs. */
type LiveState = { ended: number[]; restarted: number; readOnly: boolean };
/** Three open runs, 9001 on top (labelled native IPC mock). */
async function openLiveRuns(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  const mock = await installTauriMock<{ fixture: typeof fixture }, LiveState>(
    page,
    ({ fixture }, state) =>
      (cmd) =>
        cmd === 'snapshot' || cmd === 'refresh_snapshot'
          ? structuredClone({
              ...fixture,
              mode: 'live',
              stale: false,
              connectivity: 'online',
              repos: fixture.repos.map((repo) => ({
                ...repo,
                permission: state.readOnly ? 'read' : 'write',
              })),
              runs: [9001, 9002, 9003].map((id, index) => ({
                ...fixture.runs[0]!,
                id,
                createdAt: `2026-10-31T09:0${3 - index}:00Z`,
                ...(state.restarted === id
                  ? { startedAt: '2026-10-31T09:30:00Z' }
                  : {}),
                ...(state.ended.includes(id)
                  ? { status: 'completed', conclusion: 'success' }
                  : {}),
              })),
            })
          : null,
    {
      arg: { fixture },
      state: { ended: [], restarted: 0, readOnly: false },
    },
  );
  await page.goto('/');
  await expectLive(page, [9001, 9002, 9003]);
  return mock;
}
const liveRow = (page: Page, id: number) =>
  page.locator('.live-row').filter({ hasText: `#${id}` });
const expectLive = (page: Page, ids: number[]) =>
  expect(page.locator('.live-number')).toHaveText(ids.map((id) => `#${id}`));

for (const [what, control] of [
  ['row', '.live-run'],
  ['stop button', '.live-cancel'],
] as const)
  test(`the focused ${what} of a run that starts anew moves up with it`, async ({
    page,
  }) => {
    const mock = await openLiveRuns(page);
    await liveRow(page, 9003).locator(control).focus();
    await mock.configure({ restarted: 9003 });
    await page.keyboard.press('F5');
    await expectLive(page, [9003, 9001, 9002]);
    await expect(liveRow(page, 9003).locator(control)).toBeFocused();
  });

test('a focused stop button that goes with the write access leaves focus on its row', async ({
  page,
}) => {
  const mock = await openLiveRuns(page);
  await liveRow(page, 9001).locator('.live-cancel').focus();
  await mock.configure({ readOnly: true });
  await page.keyboard.press('F5');
  await expect(page.locator('.live-cancel')).toHaveCount(0);
  await expect(liveRow(page, 9001).locator('.live-run')).toBeFocused();
});

for (const [focused, stays] of [
  [9001, 9003],
  [9003, 9001],
] as const)
  test(`focus on #${focused} goes to #${stays} when its row and #9002 end at once`, async ({
    page,
  }) => {
    const mock = await openLiveRuns(page);
    await liveRow(page, focused).locator('.live-run').focus();
    await mock.configure({ ended: [focused, 9002] });
    await page.keyboard.press('F5');
    await expectLive(page, [stays]);
    await expect(liveRow(page, stays).locator('.live-run')).toBeFocused();
  });

test('in the Verlauf under „Aktiv“ the focus of an ended run goes to the nearest row, then to the title', async ({
  page,
}) => {
  const mock = await openLiveRuns(page);
  await openPage(page, 'runs');
  const chip = page.getByRole('button', { name: /^Aktiv/ });
  await chip.click();
  const run = (id: number) =>
    page.locator('article.run').filter({ hasText: `#${id}` });
  const end = async (ended: number[]) => {
    await mock.configure({ ended });
    await page.keyboard.press('F5');
    await expect(run(ended.at(-1)!)).toHaveCount(0);
  };
  // The next row; from a control in the details of the last one, the one before.
  await run(9001).locator('.run-button').focus();
  await end([9001]);
  await expect(run(9002).locator('.run-button')).toBeFocused();
  await run(9003).locator('.run-button').click();
  await run(9003).locator('.run-cancel').focus();
  await end([9001, 9003]);
  await expect(run(9002).locator('.run-button')).toBeFocused();
  await end([9001, 9003, 9002]);
  await expect(page.locator('.page-title')).toBeFocused();
});

for (const [where, last, before, change] of [
  // The overview lists ten: a newer push of another one takes the last place.
  ['overview', 'bulk-07-demo', 'bulk-06-demo', { pushed: 'bulk-13-demo' }],
  ['repos', 'bulk-13-demo', 'bulk-12-demo', { gone: 'demo-dev/bulk-13-demo' }],
] as const)
  test(`focus on a repository that leaves the list goes to the nearest row, then to the landing (${where})`, async ({
    page,
  }) => {
    const mock = await openNative(page, { more: 14 });
    await openPage(page, where);
    const toggle = (name: string) =>
      repoRow(page, `demo-dev/${name}`).locator('.repository-toggle');
    await toggle(last).focus();
    await mock.configure(change);
    await page.keyboard.press('F5');
    await expect(toggle(last)).toHaveCount(0);
    await expect(toggle(before)).toBeFocused();

    // In the middle of the list the next row takes it.
    await menuButton(page, 'demo-dev/bulk-03-demo').focus();
    await mock.configure({ gone: 'demo-dev/bulk-03-demo' });
    await page.keyboard.press('F5');
    await expect(toggle('bulk-03-demo')).toHaveCount(0);
    await expect(toggle('bulk-04-demo')).toBeFocused();

    await mock.configure({ gone: 'demo-dev/' });
    await page.keyboard.press('F5');
    await expect(names(page)).toHaveCount(0);
    await expect(page.locator('.repository-list')).toBeHidden();
    await expect(page.locator('[data-focus-landing]')).toBeFocused();
  });

const readOnly = {
  repos: fixture.repos.map((repo) => ({ ...repo, permission: 'read' })),
};
for (const where of ['overview', 'repos'] as const)
  test(`a focused control that a refresh switches off hands focus to its row (${where})`, async ({
    page,
  }) => {
    const mock = await openNative(page);
    await openPage(page, where);
    const kit = repoRow(page, 'demo-dev/launch-kit-demo');
    const toggle = kit.locator('.repository-toggle');
    await toggle.click();
    for (const [control, patch] of [
      ['.action-start', readOnly],
      ['.favorite-button', readOnly],
      ['.action-start', { connectivity: 'offline', stale: true }],
    ] as const) {
      const button = kit.locator(control).first();
      await expect(button).toBeEnabled();
      await button.focus();
      await mock.configure({ patch });
      await page.keyboard.press('F5');
      await expect(button).toBeDisabled();
      await expect(toggle).toBeFocused();
      await mock.configure({ patch: {} });
      await page.keyboard.press('F5');
    }
    // One that only moves with its row keeps it.
    const start = kit.locator('.action-start').first();
    await start.focus();
    await mock.configure({ pushed: 'website-demo' });
    await page.keyboard.press('F5');
    await expect(names(page).first()).toHaveText('demo-dev/website-demo');
    await expect(start).toBeFocused();
  });

test('focus in the Repositories page goes to its title when the account disappears', async ({
  page,
}) => {
  const mock = await openNative(page);
  await openPage(page, 'repos');
  await repoRow(page, 'demo-dev/website-demo')
    .locator('.repository-toggle')
    .focus();
  await mock.configure({
    patch: { accounts: [], repos: [], workflows: [], pins: [], runs: [] },
  });
  await page.keyboard.press('F5');
  await expect(page.locator('.empty-state')).toBeVisible();
  await expect(page.locator('.repository-list')).toBeHidden();
  await expect(page.locator('.section-empty')).toHaveCount(0);
  await expect(page.locator('.page-title')).toBeFocused();
});

/** Opens the „⋯“ menu of a repository row with the keyboard. */
async function openRowMenu(page: Page, name: string) {
  const trigger = menuButton(page, name);
  await trigger.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: `Aktionen für ${name}` });
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  return { trigger, menu };
}
type RowMenu = Awaited<ReturnType<typeof openRowMenu>>;
/** Distance from the button's lower edge to the menu's upper one. */
const gap = async ({ trigger, menu }: RowMenu) => {
  const [button, list] = [
    await trigger.boundingBox(),
    await menu.boundingBox(),
  ];
  return Math.round(list!.y - button!.y - button!.height);
};

for (const [what, pushed] of [
  ['its row moves', 'bulk-02-demo'],
  ['another row moves above it', 'bulk-05-demo'],
] as const)
  test(`an open menu stays at its button and usable when ${what}`, async ({
    page,
  }) => {
    const mock = await openNative(page, { more: 6 });
    await openPage(page, 'repos');
    const row = await openRowMenu(page, 'demo-dev/bulk-02-demo');
    expect(await gap(row)).toBe(4);
    const top = (await row.trigger.boundingBox())!.y;
    await mock.configure({ pushed });
    await page.keyboard.press('F5');
    await expect(names(page).first()).toHaveText(`demo-dev/${pushed}`);
    expect((await row.trigger.boundingBox())!.y).not.toBe(top);
    await expect.poll(() => gap(row)).toBe(4);
    // Its keys still work, and Escape closes it.
    await page.keyboard.press('ArrowDown');
    await expect(
      row.menu.getByRole('menuitem', { name: 'Ausblenden' }),
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(row.menu).toHaveCount(0);
    await expect(row.trigger).toBeFocused();
    // So does a click outside once it is open again.
    await page.keyboard.press('Enter');
    await expect(row.menu).toBeVisible();
    await page.locator('.search-field input').click();
    await expect(row.menu).toHaveCount(0);
  });

test('an open menu whose row moves out of sight closes and does not scroll the list', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 500 });
  const mock = await openNative(page, { more: 12 });
  await openPage(page, 'repos');
  const before = await scrollToEnd(page);
  const { trigger, menu } = await openRowMenu(page, 'demo-dev/bulk-11-demo');
  await mock.configure({ pushed: 'bulk-11-demo' });
  await page.keyboard.press('F5');
  await expect(names(page).first()).toHaveText('demo-dev/bulk-11-demo');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).not.toBeInViewport();
  expect(await scrollTop(page)).toBeGreaterThanOrEqual(before);
});

test('an open menu closes when the window loses focus', async ({ page }) => {
  await openNative(page);
  const { menu } = await openRowMenu(page, 'demo-dev/launch-kit-demo');
  // As the browser reports it: the item stays the active element.
  await page.evaluate(() => {
    document.hasFocus = () => false;
    document.activeElement!.dispatchEvent(
      new FocusEvent('focusout', { bubbles: true }),
    );
  });
  await expect(menu).toHaveCount(0);
});

test('an open menu leaves focus to the element that takes it', async ({
  page,
}) => {
  await openNative(page);
  const { menu } = await openRowMenu(page, 'demo-dev/launch-kit-demo');
  // Assistive technology moves focus without a key, a click or a script.
  const browser = await page.context().newCDPSession(page);
  const { root } = await browser.send('DOM.getDocument');
  const { nodeId } = await browser.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '[aria-keyshortcuts="/ Control+F"]',
  });
  await browser.send('DOM.focus', { nodeId });
  await expect(menu).toHaveCount(0);
  await expect(page.locator('[aria-keyshortcuts="/ Control+F"]')).toBeFocused();
});
