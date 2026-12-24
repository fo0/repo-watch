import { expect, test, type Page } from './support/test';
import {
  KIT,
  REPO,
  ago,
  card,
  flow,
  open,
  openRepoRuns,
  refresh,
  run,
  runUrl,
  toggle,
  usually,
  workflowRow,
  type Flow,
} from './support/repoRuns';
import { readCalls } from './support/tauriMock';

/**
 * The workflow rows of an expanded repository: what each workflow does or last
 * did, and its stop.
 */
test.use({ timezoneId: 'UTC' });

const BUILD = flow(101, 'Build');
const CHECKS = flow(102, 'Checks');
const DOCS = flow(103, 'Docs');
const WAIT = flow(104, 'Deploy', { dispatch: false });
const NIGHTLY = flow(105, 'Nightly');
const SYNC = flow(106, 'Sync', { lastRunAt: ago(3 * 24 * 60) });
const NEVER = flow(107, 'Never');
const FLOWS = [BUILD, CHECKS, DOCS, WAIT, NIGHTLY, SYNC, NEVER];

const RUNS = [
  run(9001, BUILD, 6, 5, open('in_progress')),
  ...usually(BUILD),
  // Two open runs: the one in progress leads, though it started first.
  run(9002, CHECKS, 5, 4, open('in_progress', 'feature/tray-badge')),
  run(9003, CHECKS, 2, 1, open('queued', 'develop')),
  // On another branch, beyond its usual time.
  run(9004, DOCS, 20, 19, open('in_progress', 'develop')),
  ...usually(DOCS),
  run(9005, WAIT, 14, 13, open('waiting')),
  run(9006, NIGHTLY, 125, 5, { conclusion: 'failure', branch: 'develop' }),
];
const state = (page: Page, workflow: Flow) =>
  workflowRow(page, workflow).locator('.run-state');
const stop = (page: Page, workflow: Flow) =>
  workflowRow(page, workflow).locator('.run-stop');
const name = (page: Page, workflow: Flow) =>
  workflowRow(page, workflow).locator('.action-copy');

/** The panel with the repository's card expanded. */
async function openRows(
  page: Page,
  options: Partial<Parameters<typeof openRepoRuns>[1]> = {},
) {
  const mock = await openRepoRuns(page, {
    flows: FLOWS,
    runs: RUNS,
    ...options,
  });
  await toggle(page).click();
  return mock;
}

for (const text of [
  {
    locale: 'de-DE',
    history: 'Im Verlauf anzeigen',
    rows: [
      [
        BUILD,
        9001,
        '6 min',
        'Build #9001 · Läuft · 6 min · meist 12 min',
        'Läuft seit 6 min · Meist 12 min',
      ],
      [
        CHECKS,
        9002,
        '2 aktiv',
        'Checks · 2 aktiv · #9002 · Läuft · 5 min',
        '2 aktiv · Läuft seit 5 min',
      ],
      [
        DOCS,
        9004,
        /^develop\s·\s20 min$/,
        'Docs #9004 · develop · Läuft · 20 min · meist 12 min',
        'develop · Läuft seit 20 min · Meist 12 min',
      ],
      [
        WAIT,
        9005,
        'Wartet',
        'Deploy #9005 · Wartet · 14 min',
        'Wartet seit 14 min',
      ],
      [
        NIGHTLY,
        9006,
        'vor 2 Std.',
        'Nightly #9006 · Fehlgeschlagen · vor 2 Std.',
        'Letzter Run: 01.11.2026, 09:55 · Fehlgeschlagen',
      ],
    ],
    bare: ['vor 3 Tagen', 'Letzter Run: 29.10.2026, 12:00'],
    names: ['Build · main', 'Deploy · Kein manueller Start'],
  },
  {
    locale: 'en-US',
    history: 'Show in history',
    rows: [
      [
        BUILD,
        9001,
        '6 min',
        'Build #9001 · Running · 6 min · usually 12 min',
        'Running for 6 min · Usually 12 min',
      ],
      [
        CHECKS,
        9002,
        '2 active',
        'Checks · 2 active · #9002 · Running · 5 min',
        '2 active · Running for 5 min',
      ],
      [
        DOCS,
        9004,
        /^develop\s·\s20 min$/,
        'Docs #9004 · develop · Running · 20 min · usually 12 min',
        'develop · Running for 20 min · Usually 12 min',
      ],
      [
        WAIT,
        9005,
        'Waiting',
        'Deploy #9005 · Waiting · 14 min',
        'Waiting for 14 min',
      ],
      [
        NIGHTLY,
        9006,
        '2 h ago',
        'Nightly #9006 · Failed · 2 h ago',
        'Last run: 11/01/2026, 09:55 AM · Failed',
      ],
    ],
    bare: ['3 days ago', 'Last run: 10/29/2026, 12:00 PM'],
    names: ['Build · main', 'Deploy · No manual start'],
  },
] as const)
  test.describe(text.locale, () => {
    test.use({ locale: text.locale });

    test('a workflow row says what runs or last ran, on any branch', async ({
      page,
    }) => {
      await openRows(page);
      for (const [workflow, id, shown, spoken, tooltip] of text.rows) {
        const button = workflowRow(page, workflow).getByRole('button', {
          name: `${REPO} · ${spoken}`,
          exact: true,
        });
        await expect(button).toHaveText(shown);
        await expect(button).toHaveAttribute('data-run', `${KIT}:${id}`);
        await expect(button).toHaveAttribute(
          'title',
          `${tooltip}\n${text.history}`,
        );
      }
      // Known by time only: text without a run to open.
      await expect(state(page, SYNC)).toHaveText(text.bare[0]);
      await expect(state(page, SYNC)).toHaveAttribute('title', text.bare[1]);
      await expect(
        workflowRow(page, SYNC).locator('button.run-state'),
      ).toHaveCount(0);
      await expect(state(page, NEVER)).toHaveCount(0);
      // The name keeps what it said; its tooltip leaves the run to the state.
      for (const [index, workflow] of [BUILD, WAIT].entries()) {
        const label = text.names[index]!;
        await expect(name(page, workflow)).toHaveAccessibleName(label);
        await expect(name(page, workflow)).toHaveAttribute('title', label);
      }
    });
  });

test('exactly one open run can be stopped and draws its progress', async ({
  page,
}) => {
  await openRows(page);
  for (const workflow of [BUILD, DOCS, WAIT])
    await expect(stop(page, workflow)).toHaveCount(1);
  for (const workflow of [CHECKS, NIGHTLY, SYNC, NEVER])
    await expect(stop(page, workflow)).toHaveCount(0);
  /** Filled share of the line in percent; it lies on the row's lower edge. */
  const share = (workflow: Flow) =>
    workflowRow(page, workflow).evaluate((row) => {
      const box = (selector: string) =>
        row.querySelector(selector)?.getBoundingClientRect();
      const [own, track] = [row.getBoundingClientRect(), box('.run-progress')];
      if (!track) return null;
      const filled = (box('.run-progress-fill')?.width ?? 0) / track.width;
      return {
        percent: Math.round(filled * 100),
        onEdge: track.bottom === own.bottom && track.width === own.width,
      };
    });
  expect(await share(BUILD)).toEqual({ percent: 50, onEdge: true });
  expect(await share(DOCS)).toEqual({ percent: 100, onEdge: true });
  for (const workflow of [CHECKS, WAIT, NIGHTLY, SYNC, NEVER])
    expect(await share(workflow)).toBeNull();
});

test('two clicks on the stop cancel the run once; nothing beside it moves', async ({
  page,
}) => {
  await openRows(page);
  const places = () =>
    workflowRow(page, BUILD).evaluate((row) =>
      ['.action-copy', '.run-state', '.favorite-button', '.action-start'].map(
        (selector) => {
          const { x, y, width } = row
            .querySelector(selector)!
            .getBoundingClientRect();
          return [x, y, width];
        },
      ),
    );
  const before = await places();
  const button = stop(page, BUILD);
  const idle = (await button.boundingBox())!;
  await button.click();
  await expect(button).toHaveText('Abbrechen?');
  // The question grows to the left, from the same right edge.
  const armed = (await button.boundingBox())!;
  expect(armed.x + armed.width).toBeCloseTo(idle.x + idle.width, 1);
  expect(armed.width).toBeGreaterThan(idle.width);
  expect(await places()).toEqual(before);
  await page.clock.runFor(600);
  await button.click();
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button).toBeFocused();
  await expect(state(page, BUILD)).toHaveAccessibleName(
    `${REPO} · Build #9001 · Wird abgebrochen · 6 min · meist 12 min`,
  );
  await button.dispatchEvent('click');
  expect(await readCalls(page, 'cancel_run')).toEqual([
    { cmd: 'cancel_run', args: { repoId: KIT, runId: 9001 } },
  ]);
  expect(await places()).toEqual(before);
});

test('the run state opens its run in the Verlauf; Esc returns to it, also of a newer run', async ({
  page,
}) => {
  const mock = await openRows(page);
  const details = (id: number) =>
    page.locator(`article.run[data-run="${KIT}:${id}"] .run-button`);
  // Of several open runs it is the leading one.
  for (const [workflow, id] of [
    [CHECKS, 9002],
    [NIGHTLY, 9006],
  ] as const) {
    await state(page, workflow).click();
    await expect(details(id)).toHaveAttribute('aria-expanded', 'true');
    await expect(details(id)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(state(page, workflow)).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(details(9006)).toBeFocused();
  await mock.configure({
    runs: [...RUNS, run(9010, NIGHTLY, 1, 1, open('in_progress'))],
  });
  await refresh(page);
  await expect(details(9010)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(state(page, NIGHTLY)).toHaveAttribute('data-run', `${KIT}:9010`);
  await expect(state(page, NIGHTLY)).toBeFocused();
});

for (const where of ['overview', 'repos'] as const)
  test(`focus on a stop or run state that goes stays in the row (${where})`, async ({
    page,
  }) => {
    const mock = await openRows(page, { page: where });
    const reset = async () => {
      await mock.configure({ runs: RUNS, permission: 'write' });
      await refresh(page);
      await expect(stop(page, BUILD)).toHaveCount(1);
      await stop(page, BUILD).focus();
    };
    // The run ends.
    await stop(page, BUILD).focus();
    await mock.configure({
      runs: [run(9001, BUILD, 6, 5), ...RUNS.slice(1)],
    });
    await refresh(page);
    await expect(stop(page, BUILD)).toHaveCount(0);
    await expect(state(page, BUILD)).toHaveAttribute('data-tone', 'ok');
    await expect(state(page, BUILD)).toBeFocused();
    // The write access goes.
    await reset();
    await mock.configure({ permission: 'read' });
    await refresh(page);
    await expect(page.locator('.run-stop')).toHaveCount(0);
    await expect(state(page, BUILD)).toBeFocused();
    // Nothing is known of the workflow any more.
    await reset();
    await state(page, BUILD).focus();
    await mock.configure({ runs: [] });
    await refresh(page);
    await expect(state(page, BUILD)).toHaveCount(0);
    await expect(name(page, BUILD)).toBeFocused();
  });

for (const where of ['overview', 'repos'] as const)
  test(`a right click opens the run's menu on the run state, the repository's elsewhere (${where})`, async ({
    page,
  }) => {
    const mock = await openRows(page, { page: where });
    const runMenu = page.getByRole('menu', {
      name: `${REPO} · Nightly #9006`,
      exact: true,
    });
    const repoMenu = page.getByRole('menu', {
      name: `Aktionen für ${REPO}`,
      exact: true,
    });
    const expectOnly = async (menu: typeof runMenu) => {
      await expect(menu).toBeVisible();
      await expect(page.getByRole('menu')).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
    };
    await state(page, NIGHTLY).click({ button: 'right' });
    await expectOnly(runMenu);
    await expect(state(page, NIGHTLY)).toBeFocused();
    await page.keyboard.press('Shift+F10');
    await expectOnly(runMenu);
    await expect(state(page, NIGHTLY)).toBeFocused();

    await name(page, NIGHTLY).click({ button: 'right' });
    await expectOnly(repoMenu);
    await name(page, NIGHTLY).focus();
    await page.keyboard.press('Shift+F10');
    await expectOnly(repoMenu);
    // Known by time only: plain text has no run to offer.
    await state(page, SYNC).click({ button: 'right' });
    await expectOnly(repoMenu);

    await state(page, NIGHTLY).click({ button: 'middle' });
    await expect
      .poll(() => readCalls(page, 'open_run'))
      .toEqual([{ cmd: 'open_run', args: { url: runUrl(9006) } }]);

    // A run the Verlauf does not list, here of a hidden repository the search
    // found, is plain text too.
    await mock.configure({
      hidden: [{ accountId: 'demo-personal', repoId: KIT }],
    });
    await refresh(page);
    await expect(card(page)).toHaveCount(0);
    await page.locator('.search-field input').fill('launch-kit');
    await expect(state(page, NIGHTLY)).toHaveText('vor 2 Std.');
    await expect(page.locator('button.run-state')).toHaveCount(0);
    await state(page, NIGHTLY).click({ button: 'right' });
    await expectOnly(repoMenu);
  });

test('the open menu of a run that ends gives focus back to its row', async ({
  page,
}) => {
  const mock = await openRows(page, { page: 'repos' });
  await state(page, BUILD).click({ button: 'right' });
  await expect(page.getByRole('menuitem').first()).toBeFocused();
  await mock.configure({ runs: [run(9001, BUILD, 6, 5), ...RUNS.slice(1)] });
  await refresh(page);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(state(page, BUILD)).toBeFocused();
});

test('heart and start keep their place when a run comes and goes', async ({
  page,
}) => {
  const mock = await openRows(page);
  const place = () =>
    workflowRow(page, NEVER).evaluate((row) => [
      row.getBoundingClientRect().height,
      ...['.favorite-button', '.action-start'].flatMap((selector) => {
        const box = row.querySelector(selector)!.getBoundingClientRect();
        return [box.x, box.y - row.getBoundingClientRect().y, box.width];
      }),
    ]);
  const before = await place();
  for (const patch of [
    open('queued'),
    open('in_progress', 'feature/a-branch-with-a-long-name'),
    {},
  ]) {
    await mock.configure({ runs: [...RUNS, run(9020, NEVER, 3, 2, patch)] });
    await refresh(page);
    await expect(state(page, NEVER)).toHaveAttribute(
      'data-tone',
      'status' in patch ? (patch.status === 'queued' ? 'queue' : 'run') : 'ok',
    );
    expect(await place()).toEqual(before);
  }
});

const LONG = flow(108, 'Nightly cross-platform release build');
const BRANCH = flow(109, 'Release');
const QUEUED = flow(110, 'Archive', { dispatch: false });
for (const width of [480, 360])
  test(`texts are whole, shortened or gone, never cut, at ${width}px`, async ({
    page,
  }) => {
    const flows = [...FLOWS, LONG, BRANCH, QUEUED];
    await openRows(page, {
      width,
      flows,
      runs: [
        ...RUNS,
        run(9030, LONG, 4, 3, open('in_progress', 'develop')),
        run(9031, BRANCH, 11, 10, open('in_progress', 'feature/tray-badge')),
        run(9032, QUEUED, 1, 1, open('queued')),
      ],
    });
    const rows = await card(page)
      .locator('.repository-action')
      .evaluateAll((items) =>
        items.map((row) => {
          const find = (selector: string) => row.querySelector(selector);
          const box = (selector: string) =>
            find(selector)?.getBoundingClientRect();
          const copy = box('.action-copy')!;
          const [state, mark, text] = [
            box('.run-state'),
            box('.run-state-mark'),
            box('.run-state-text'),
          ];
          const branch = find('.run-state-branch');
          const [title, detail] = [find('strong')!, box('small')!];
          return {
            name: title.textContent!.trim(),
            height: row.getBoundingClientRect().height,
            nameWhole: title.scrollWidth <= title.clientWidth,
            detail:
              detail.top >=
              find('strong')!.parentElement!.getBoundingClientRect().bottom
                ? 'gone'
                : detail.width >= 27.9
                  ? 'shown'
                  : 'cut',
            branch: branch && {
              width: branch.clientWidth,
              whole: branch.scrollWidth <= branch.clientWidth,
            },
            state: state && {
              apart: state.left >= copy.right - 0.1,
              markWhole:
                !mark!.width ||
                (mark!.left >= state.left && mark!.right <= state.right),
              text:
                text!.top >= state.bottom
                  ? 'gone'
                  : text!.left >= state.left - 0.1 &&
                      text!.right <= state.right + 0.1
                    ? 'whole'
                    : 'cut',
            },
          };
        }),
      );
    expect(rows).toHaveLength(flows.length);
    // One height in every state; the first row has no line above it.
    const [first, ...others] = rows.map((row) => row.height);
    expect(new Set(others)).toEqual(new Set([first! + 1]));
    for (const row of rows) {
      expect(row.detail).not.toBe('cut');
      if (!row.state) continue;
      expect(row.state).toMatchObject({ apart: true, markWhole: true });
      expect(row.state.text).not.toBe('cut');
      // In turn: the detail goes before the state's text, that before the name.
      if (row.state.text === 'gone') expect(row.detail).toBe('gone');
      else expect(row.nameWhole).toBe(true);
      if (row.state.text === 'whole' && row.branch && !row.branch.whole)
        expect(row.branch.width).toBeGreaterThanOrEqual(43);
    }
    const shown = Object.fromEntries(
      rows.map((row) => [row.name, row.state?.text]),
    );
    expect(shown[BUILD.name]).toBe('whole');
    expect(shown[BRANCH.name]).toBe('whole');
    expect(shown[LONG.name]).toBe('gone');
  });
