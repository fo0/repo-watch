import fixture from '../fixtures/demo.json' with { type: 'json' };
import { expect, test, type Page } from './support/test';
import { openPage } from './support/demo';
import { installTauriMock, readCalls } from './support/tauriMock';

/**
 * What a favorite's own target does or last did, on its row. Labelled native
 * IPC mock, synthetic runs only; the clock stands at NOW.
 */
test.use({ timezoneId: 'UTC' });

const NOW = Date.parse('2026-11-01T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const KIT = 'demo-personal-kit';
const url = (id: number) =>
  `https://github.com/demo-dev/launch-kit-demo/actions/runs/${id}`;

/** A run on main that started `start` minutes ago, updated `took` later. */
const run = (
  id: number,
  workflowId: number,
  start: number,
  took: number,
  patch: object = {},
) => ({
  id,
  repoId: KIT,
  workflowId,
  name: `Flow ${workflowId}`,
  branch: 'main',
  status: 'completed',
  conclusion: 'success' as string | null,
  createdAt: ago(start),
  updatedAt: ago(start - took),
  htmlUrl: url(id),
  ...patch,
});
const open = (status: string) => ({ status, conclusion: null });
/** Earlier runs that make 12 min the usual time of a workflow. */
const usually = (workflowId: number) =>
  [60, 120, 180].map((start, i) =>
    run(workflowId * 10 + i, workflowId, start, 12, { branch: 'v1' }),
  );

/** One favorite per workflow, named after it, all on main. */
const RUNS = [
  run(9001, 101, 6, 5, open('in_progress')),
  ...usually(101),
  run(9002, 102, 20, 19, open('in_progress')),
  ...usually(102),
  run(9003, 103, 11, 10, open('in_progress')),
  run(9004, 104, 14, 13, open('waiting')),
  ...usually(104),
  run(9005, 105, 2, 1, open('queued')),
  run(9006, 106, 125, 5, { conclusion: 'failure' }),
  // Only a run on another branch is known.
  run(9007, 107, 3, 2, { ...open('in_progress'), branch: 'develop' }),
];
const FLOWS = [101, 102, 103, 104, 105, 106, 107, 108, 109];

type State = {
  runs: object[];
  hidden: object[];
  /** A favorite that is no longer there. */
  unpinned: string;
};
async function openPanel(
  page: Page,
  {
    width = 480,
    flows = FLOWS,
    runs = RUNS as object[],
    label = 'Flow',
    hidden = [] as object[],
  } = {},
) {
  await page.setViewportSize({ width, height: 760 });
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  const snapshot = {
    ...fixture,
    mode: 'live',
    stale: false,
    connectivity: 'online',
    message: undefined,
    workflows: flows.map((id) => ({
      ...fixture.workflows[0]!,
      id,
      name: `Flow ${id}`,
      inputs: [],
      // Known from the core's lookup alone, as nothing of 108 and 109 is held.
      ...(id === 108 ? { lastRunAt: ago(3 * 24 * 60) } : {}),
    })),
    pins: flows.map((id) => ({
      ...fixture.pins[0]!,
      id: `pin-${id}`,
      workflowId: id,
      label: `${label} ${id}`,
      inputs: {},
    })),
  };
  const mock = await installTauriMock<{ snapshot: typeof snapshot }, State>(
    page,
    ({ snapshot }, state) =>
      (cmd) =>
        cmd === 'snapshot' || cmd === 'refresh_snapshot'
          ? structuredClone({
              ...snapshot,
              runs: state.runs,
              hiddenRepos: state.hidden,
              pins: snapshot.pins.filter(({ id }) => id !== state.unpinned),
            })
          : null,
    { arg: { snapshot }, state: { runs, hidden, unpinned: '' } },
  );
  await page.goto('/');
  // One known font: what fits must not depend on the machine's own.
  await page.addStyleTag({
    content: ":root { font-family: Inter, 'Liberation Sans', sans-serif; }",
  });
  await page.keyboard.press('Control+3');
  await expect(page.locator('.pin-row')).toHaveCount(flows.length);
  return mock;
}
const row = (page: Page, id: number) =>
  page.locator(`.pin-row[data-pin-id="pin-${id}"]`);
const state = (page: Page, id: number) => row(page, id).locator('.run-state');
const menu = (page: Page) => page.locator('[role="menu"][data-run]');
const refresh = (page: Page) => page.keyboard.press('F5');

const REPO = 'demo-dev/launch-kit-demo';
for (const text of [
  {
    locale: 'de-DE',
    history: 'Im Verlauf anzeigen',
    open: [
      [
        101,
        'run',
        '6 min',
        'Läuft · 6 min · meist 12 min',
        'Läuft seit 6 min · Meist 12 min',
      ],
      [103, 'run', '11 min', 'Läuft · 11 min', 'Läuft seit 11 min'],
      // A usual time says nothing about a run that has not started.
      [104, 'wait', 'Wartet', 'Wartet · 14 min', 'Wartet seit 14 min'],
      [
        105,
        'queue',
        'In Warteschlange',
        'In Warteschlange · 2 min',
        'In Warteschlange seit 2 min',
      ],
      [
        106,
        'fail',
        'vor 2 Std.',
        'Fehlgeschlagen · vor 2 Std.',
        'Letzter Run: 01.11.2026, 09:55 · Fehlgeschlagen',
      ],
    ],
    bare: ['vor 3 Tagen', 'Letzter Run: 29.10.2026, 12:00'],
  },
  {
    locale: 'en-US',
    history: 'Show in history',
    open: [
      [
        101,
        'run',
        '6 min',
        'Running · 6 min · usually 12 min',
        'Running for 6 min · Usually 12 min',
      ],
      [103, 'run', '11 min', 'Running · 11 min', 'Running for 11 min'],
      [104, 'wait', 'Waiting', 'Waiting · 14 min', 'Waiting for 14 min'],
      [105, 'queue', 'Queued', 'Queued · 2 min', 'Queued for 2 min'],
      [
        106,
        'fail',
        '2 h ago',
        'Failed · 2 h ago',
        'Last run: 11/01/2026, 09:55 AM · Failed',
      ],
    ],
    bare: ['3 days ago', 'Last run: 10/29/2026, 12:00 PM'],
  },
] as const)
  test.describe(text.locale, () => {
    test.use({ locale: text.locale });

    test('a favorite says what its own target does, in text, name and tooltip', async ({
      page,
    }) => {
      await openPanel(page);
      for (const [flow, tone, shown, name, tooltip] of text.open) {
        const id = 8900 + flow;
        const button = row(page, flow).getByRole('button', {
          name: `${REPO} · Flow ${flow} #${id} · ${name}`,
          exact: true,
        });
        await expect(button).toHaveClass(/run-state/);
        await expect(button).toHaveText(shown);
        await expect(button).toHaveAttribute('data-tone', tone);
        await expect(button).toHaveAttribute('data-run', `${KIT}:${id}`);
        await expect(button).toHaveAttribute(
          'title',
          `${tooltip}\n${text.history}`,
        );
      }
      // Known by time only: text without a run to open.
      const bare = state(page, 108);
      await expect(bare).toHaveText(text.bare[0]);
      await expect(bare).toHaveAttribute('title', text.bare[1]);
      await expect(row(page, 108).locator('button.run-state')).toHaveCount(0);
      // A run on another branch is not the favorite's; 109 never ran.
      for (const flow of [107, 109])
        await expect(state(page, flow)).toHaveCount(0);
    });
  });

test('the progress line is half, full, its track alone or not there', async ({
  page,
}) => {
  // Lines that stand can be measured to the pixel.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPanel(page);
  const share = (flow: number) =>
    row(page, flow).evaluate((item) => {
      const width = (selector: string) =>
        item.querySelector(selector)?.getBoundingClientRect().width;
      const [track, fill] = [
        width('.run-progress'),
        width('.run-progress-fill'),
      ];
      return track === undefined
        ? null
        : [track / item.clientWidth, (fill ?? 0) / track];
    });
  const [track, half] = (await share(101))!;
  expect(track).toBeCloseTo(1, 2);
  expect(half).toBeCloseTo(0.5, 2);
  expect(await share(102)).toEqual([1, 1]);
  expect(await share(103)).toEqual([1, 0]);
  for (const flow of [104, 105, 106, 107, 108, 109])
    expect(await share(flow)).toBeNull();
});

test('a click opens the run in the Verlauf; Esc returns to the run state, also of a newer run', async ({
  page,
}) => {
  const mock = await openPanel(page, { flows: [101, 106] });
  await openPage(page, 'overview');
  const details = (id: number) =>
    page.locator(`article.run[data-run="${KIT}:${id}"] .run-button`);
  await state(page, 106).click();
  await expect(details(9006)).toHaveAttribute('aria-expanded', 'true');
  await expect(details(9006)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(state(page, 106)).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(details(9006)).toBeFocused();
  await mock.configure({
    runs: [...RUNS, run(9010, 106, 1, 1, open('in_progress'))],
  });
  await refresh(page);
  await expect(details(9010)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(state(page, 106)).toHaveAttribute('data-run', `${KIT}:9010`);
  await expect(state(page, 106)).toBeFocused();
});

test('a run whose repository is hidden is plain text; focus on its button goes to the name', async ({
  page,
}) => {
  const mock = await openPanel(page, { flows: [101, 106] });
  await state(page, 106).focus();
  // A changed state keeps focus on the same button.
  await mock.configure({
    runs: [...RUNS, run(9010, 106, 1, 1, open('in_progress'))],
  });
  await refresh(page);
  await expect(state(page, 106)).toHaveText('1 min');
  await expect(state(page, 106)).toBeFocused();

  await mock.configure({
    hidden: [{ accountId: 'demo-personal', repoId: KIT }],
  });
  await refresh(page);
  await expect(page.locator('button.run-state')).toHaveCount(0);
  await expect(state(page, 106)).toHaveText('1 min');
  await expect(row(page, 106).locator('.pin-open')).toBeFocused();
  await mock.configure({ hidden: [] });
  await refresh(page);
  await state(page, 101).focus();
  // The last known run goes, and the state with it.
  await mock.configure({ runs: [] });
  await refresh(page);
  await expect(state(page, 101)).toHaveCount(0);
  await expect(row(page, 101).locator('.pin-open')).toBeFocused();
});

for (const where of ['overview', 'favorites'] as const)
  test(`the run menu opens from anywhere on the row and gives focus back (${where})`, async ({
    page,
  }) => {
    const mock = await openPanel(page, { flows: [101, 106, 109] });
    await openPage(page, where);
    const item = page.getByRole('menuitem', { name: 'Auf GitHub öffnen' });
    for (const control of ['.pin-open', '.run-state', '.pin-heart']) {
      const button = row(page, 106).locator(control);
      await button.click({ button: 'right' });
      await expect(menu(page)).toHaveAccessibleName(`${REPO} · Flow 106 #9006`);
      await expect(item).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(menu(page)).toHaveCount(0);
      await expect(button).toBeFocused();
      await page.keyboard.press('Shift+F10');
      await expect(item).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(button).toBeFocused();
    }
    // Without a run there is no menu.
    await row(page, 109).locator('.pin-open').click({ button: 'right' });
    await expect(menu(page)).toHaveCount(0);

    // A middle click opens the run on GitHub from the run state only.
    await row(page, 106).locator('.pin-open').click({ button: 'middle' });
    await row(page, 106).locator('.pin-heart').click({ button: 'middle' });
    await state(page, 106).click({ button: 'middle' });
    await expect
      .poll(() => readCalls(page, 'open_run'))
      .toEqual([{ cmd: 'open_run', args: { url: url(9006) } }]);

    // The menu of a run that ends goes; its row is still there for the focus.
    await row(page, 101).locator('.pin-heart').click({ button: 'right' });
    await expect(item).toBeFocused();
    await mock.configure({ runs: [run(9001, 101, 6, 5)] });
    await refresh(page);
    await expect(state(page, 101)).toHaveAttribute('data-tone', 'ok');
    await expect(menu(page)).toHaveCount(0);
    await expect(row(page, 101).locator('.pin-heart')).toBeFocused();
  });

/** Newer runs of another workflow: they push all others out of the Verlauf. */
const NEWER = Array.from({ length: 50 }, (_, i) => run(9500 + i, 110, 5, 4));
const HIDDEN = [{ accountId: 'demo-personal', repoId: KIT }];
for (const where of ['overview', 'favorites'] as const)
  test.describe(`a run menu whose run state is gone (${where})`, () => {
    const items = (page: Page) => menu(page).getByRole('menuitem');
    const name = (page: Page) => row(page, 106).locator('.pin-open');
    const openMenu = async (page: Page, alone = false) => {
      const mock = await openPanel(page, { flows: [101, 106] });
      await openPage(page, where);
      // A row may leave it to its run state alone to name the run.
      if (alone)
        await row(page, 106).evaluate((item) =>
          item.removeAttribute('data-run'),
        );
      await state(page, 106).focus();
      await page.keyboard.press('Shift+F10');
      await expect(items(page).first()).toBeFocused();
      return mock;
    };

    for (const [what, change] of [
      ['hides its repository', { hidden: HIDDEN }],
      ['fills the Verlauf with newer runs', { runs: [...RUNS, ...NEWER] }],
    ] as [string, Partial<State>][])
      test(`a refresh ${what}: Esc, Tab and an entry leave focus on the row`, async ({
        page,
      }) => {
        const mock = await openMenu(page);
        for (const close of ['Escape', 'Tab', 'Enter']) {
          await mock.configure(change);
          await refresh(page);
          await expect(row(page, 106).locator('button.run-state')).toHaveCount(
            0,
          );
          await expect(items(page).first()).toBeFocused();
          await page.keyboard.press(close);
          await expect(menu(page)).toHaveCount(0);
          // Tab goes on from the name to the next control.
          await expect(
            close === 'Tab'
              ? row(page, 106).locator('button').nth(1)
              : name(page),
          ).toBeFocused();
          await mock.configure({ runs: RUNS, hidden: [] });
          await refresh(page);
          await state(page, 106).and(page.locator('button')).focus();
          await page.keyboard.press('Shift+F10');
          await expect(items(page).first()).toBeFocused();
        }
      });

    test('a run that is dropped takes its menu along; focus stays on the row', async ({
      page,
    }) => {
      const mock = await openMenu(page);
      await mock.configure({ runs: [RUNS[0]!] });
      await refresh(page);
      await expect(state(page, 106)).toHaveCount(0);
      await expect(menu(page)).toHaveCount(0);
      await expect(name(page)).toBeFocused();
    });

    test('a run state that is itself the menu’s row hands focus to the name beside it', async ({
      page,
    }) => {
      const mock = await openMenu(page, true);
      await mock.configure({ hidden: HIDDEN });
      await refresh(page);
      await expect(page.locator('button.run-state')).toHaveCount(0);
      await expect(menu(page)).toHaveCount(0);
      await expect(name(page)).toBeFocused();
    });

    test('a row that goes with its run hands focus to the page’s landing', async ({
      page,
    }) => {
      const mock = await openMenu(page);
      await mock.configure({ runs: [RUNS[0]!], unpinned: 'pin-106' });
      await refresh(page);
      await expect(row(page, 106)).toHaveCount(0);
      await expect(menu(page)).toHaveCount(0);
      await expect(page.locator('[data-focus-landing]')).toBeFocused();
    });
  });

for (const width of [480, 360])
  for (const label of ['F', 'Flow', 'Nightly Windows x64 release build'])
    test(`the text of a run state is whole or gone at ${width}px („${label}“)`, async ({
      page,
    }) => {
      await openPanel(page, { width, label });
      const rows = await page.locator('.pin-row').evaluateAll((items) =>
        items.map((item) => {
          const find = (selector: string) => item.querySelector(selector);
          const box = (selector: string) =>
            find(selector)?.getBoundingClientRect();
          const cut = (selector: string) => {
            // Measured by its text: the element asks for room of its own.
            const node = find(selector)!;
            const range = document.createRange();
            range.selectNodeContents(node);
            return range.getBoundingClientRect().width > node.clientWidth + 1;
          };
          const [state, mark, text] = [
            box('.run-state'),
            box('.run-state-mark'),
            box('.run-state-text'),
          ];
          return {
            height: item.getBoundingClientRect().height,
            open: item.classList.contains('open-run'),
            repoCut: cut('.pin-repo'),
            labelCut: cut('.pin-label'),
            labelWidth: box('.pin-label')!.width,
            chip: box('.branch-chip')!.left,
            tone: find('.run-state')?.getAttribute('data-tone'),
            state: state && {
              right: state.right,
              markWhole:
                mark!.left >= state.left &&
                mark!.right <= state.right &&
                mark!.bottom <= state.bottom,
              markWidth: mark!.width,
              text:
                text!.top >= state.bottom
                  ? 'gone'
                  : text!.left >= state.left && text!.right <= state.right
                    ? 'whole'
                    : 'cut',
            },
          };
        }),
      );
      expect(rows).toHaveLength(FLOWS.length);
      // Every state has the same height and leaves what follows in its place.
      expect(new Set(rows.map((item) => item.height)).size).toBe(1);
      expect(new Set(rows.map((item) => item.chip)).size).toBe(1);
      expect(
        new Set(rows.flatMap(({ state }) => state?.right ?? [])).size,
      ).toBe(1);
      for (const item of rows) {
        if (!item.state) continue;
        expect(item.state.text).not.toBe('cut');
        if (item.tone) {
          expect(item.state.markWhole).toBe(true);
          expect(item.state.markWidth).toBeGreaterThanOrEqual(7);
        }
        if (item.state.text === 'gone') continue;
        // While the text shows, no repository is shortened, nor the name of a
        // favorite that does not run; an open run leaves it 48 px.
        expect(item.repoCut).toBe(false);
        if (item.open) expect(item.labelWidth).toBeGreaterThanOrEqual(47.9);
        else expect(item.labelCut).toBe(false);
      }
      const shown = rows.map((item) => item.state?.text);
      expect(shown).toContain(width === 480 ? 'whole' : 'gone');
    });

test('run state, stop and progress line stay visible in forced colors', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openPanel(page, { flows: [101, 103, 106] });
  const color = (name: string) =>
    page.evaluate((name) => {
      const probe = document.createElement('span');
      probe.style.forcedColorAdjust = 'none';
      probe.style.color = name;
      document.body.append(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    }, name);
  await expect(row(page, 101).locator('.run-progress-fill')).toHaveCSS(
    'background-color',
    await color('Highlight'),
  );
  // The track is thinner than the fill, so they differ without their colour.
  const track = row(page, 103).locator('.run-progress');
  await expect(track).toHaveCSS('background-size', '100% 1px');
  await expect(track).toHaveCSS(
    'background-image',
    new RegExp((await color('GrayText')).replace(/[()]/g, '\\$&')),
  );
  await expect(state(page, 106).locator('.run-state-text')).toHaveCSS(
    'color',
    await color('ButtonText'),
  );
  await openPage(page, 'overview');
  await expect(page.locator('.run-stop').first()).toHaveCSS(
    'color',
    await color('ButtonText'),
  );
});
