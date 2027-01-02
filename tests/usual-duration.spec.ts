import fixture from '../fixtures/demo.json' with { type: 'json' };
import { expect, test, type Locator, type Page } from './support/test';
import { startableFavorite } from './support/demo';
import { useMeasuredFont } from './support/font';
import { installTauriMock } from './support/tauriMock';

/**
 * What the panel knows from earlier runs: how long a run usually takes, and
 * how the last one ended. Labelled native IPC mock, synthetic runs only.
 */
test.use({ timezoneId: 'UTC' });

const NOW = Date.parse('2026-11-01T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const KIT = 'demo-personal-kit';
const SITE = 'demo-personal-site';

type Scope = readonly [repoId: string, workflowId: number, name: string];
/** A run that started `start` minutes ago and was last updated `took` later. */
const run = (
  id: number,
  [repoId, workflowId, name]: Scope,
  start: number,
  took: number,
  patch: object = {},
) => ({
  id,
  repoId,
  workflowId,
  name,
  branch: 'main',
  status: 'completed',
  conclusion: 'success' as string | null,
  createdAt: ago(start),
  updatedAt: ago(start - took),
  htmlUrl: '',
  ...patch,
});
const BUILD: Scope = [KIT, 101, 'Desktop build'];
const CHECKS: Scope = [KIT, 102, 'Checks'];
const RELEASE: Scope = [KIT, 103, 'Release'];
const NIGHTLY: Scope = [KIT, 104, 'Nightly'];
const ARCHIVE: Scope = [KIT, 105, 'Archive sync'];
const LONG: Scope = [KIT, 106, 'Weekly Windows x64 release build with symbols'];
const PREVIEW: Scope = [SITE, 301, 'Preview site'];
const DOCS: Scope = [SITE, 302, 'Docs'];

const status = (status: string) => ({ status, conclusion: null });
/** Usually 12 min (Desktop build), 4 min (Preview site), 5 min (Checks). */
const history = [
  ...[60, 120, 180].map((start, i) => run(8100 + i, BUILD, start, 12)),
  ...[70, 130, 190].map((start, i) => run(8200 + i, PREVIEW, start, 4)),
  ...[80, 140, 200].map((start, i) => run(8300 + i, CHECKS, start, 5)),
];
const RUNNING = run(9001, BUILD, 6, 5, status('in_progress'));
const LATE = run(9002, PREVIEW, 9, 8, status('in_progress'));
const UNKNOWN = run(9003, RELEASE, 11, 10, status('in_progress'));
const QUEUED = run(9004, CHECKS, 12, 11, status('queued'));
const WAITING = run(9005, NIGHTLY, 13, 12, status('waiting'));
const OPEN = [RUNNING, LATE, UNKNOWN, QUEUED, WAITING];

const workflow = ([repoId, id, name]: Scope) => ({
  ...fixture.workflows[0]!,
  repoId,
  id,
  name,
  inputs: [],
});
const pin = ([repoId, workflowId, label]: Scope) => ({
  ...fixture.pins[0]!,
  id: `pin-${workflowId}`,
  repoId,
  workflowId,
  label,
  inputs: {},
});

/** The native panel on exactly `runs`, with the clock standing at NOW. */
async function openPanel(
  page: Page,
  runs: object[],
  {
    width = 480,
    kit = 'launch-kit-demo',
    pins = [DOCS, NIGHTLY, ARCHIVE, BUILD],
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
    repos: fixture.repos.map((repo) =>
      repo.id === KIT
        ? { ...repo, name: kit }
        : { ...repo, permission: 'write' },
    ),
    workflows: [
      ...[BUILD, CHECKS, RELEASE, NIGHTLY, LONG, PREVIEW, DOCS].map(workflow),
      // Known from the core's lookup alone.
      { ...workflow(ARCHIVE), lastRunAt: ago(3 * 24 * 60) },
    ],
    pins: pins.map(pin),
  };
  const mock = await installTauriMock<{ snapshot: object }, { runs: object[] }>(
    page,
    ({ snapshot }, state) =>
      (cmd) =>
        cmd === 'snapshot' || cmd === 'refresh_snapshot'
          ? structuredClone({ ...snapshot, runs: state.runs })
          : null,
    { arg: { snapshot }, state: { runs } },
  );
  await page.goto('/');
  await useMeasuredFont(page);
  await expect(page.locator('.pin-row')).toHaveCount(pins.length);
  return mock;
}

/** The favorite that shows a run. */
const live = (page: Page, id: number) =>
  page.locator(`.pin-row[data-run$=":${id}"]`);
const line = (page: Page, id: number) =>
  live(page, id).locator('.run-progress-fill');
const track = (page: Page, id: number) =>
  live(page, id).locator('.run-progress');
const box = async (target: Locator) => (await target.boundingBox())!;
const pinRow = (page: Page, label: string) =>
  page
    .locator('.pin-row')
    .filter({ has: page.locator('.pin-label', { hasText: label }) });

for (const width of [480, 360])
  test.describe(`a running favorite at ${width}px`, () => {
    test('draws elapsed against usual time on its bottom edge, only while it runs and the time is known', async ({
      page,
    }) => {
      // Lines that stand can be measured to the pixel.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await openPanel(page, [...OPEN, ...history], {
        width,
        pins: [BUILD, PREVIEW, RELEASE, CHECKS, NIGHTLY],
      });

      const row = await box(live(page, 9001));
      const half = await box(line(page, 9001));
      expect(half.width / row.width).toBeCloseTo(0.5, 2);
      expect(half.height).toBe(2);
      expect(half.x).toBeCloseTo(row.x, 1);
      expect(half.y + half.height).toBeCloseTo(row.y + row.height, 1);
      await expect(track(page, 9001)).toHaveAttribute('aria-hidden', 'true');
      expect((await box(track(page, 9001))).width).toBeCloseTo(row.width, 1);
      // Past the usual 4 min the line is full, never wider than the row.
      const late = await box(live(page, 9002));
      expect((await box(line(page, 9002))).width).toBeCloseTo(late.width, 1);
      for (const id of [9003, 9004, 9005])
        await expect(line(page, id)).toHaveCount(0);
      // The track alone says that a run with an unknown usual time runs.
      await expect(track(page, 9003)).toHaveCount(1);
      for (const id of [9004, 9005])
        await expect(track(page, id)).toHaveCount(0);

      // Rows with and without a line are equally high.
      const heights = await page
        .locator('.pin-row')
        .evaluateAll((rows) =>
          rows.map((row) => row.getBoundingClientRect().height),
        );
      expect(heights).toHaveLength(5);
      expect(new Set(heights).size).toBe(1);
    });
  });

/** How far the line of a running favorite is, on the next frame. */
const share = (page: Page, id: number) =>
  live(page, id).evaluate(
    (row) =>
      new Promise<number>((done) =>
        requestAnimationFrame(() => {
          const width = (item: Element) => item.getBoundingClientRect().width;
          done(width(row.querySelector('.run-progress-fill')!) / width(row));
        }),
      ),
  );
/** What the browser moves on by itself for the lines of the page. */
const moving = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter(({ effect }) =>
        (effect as KeyframeEffect).target?.matches('.run-progress-fill'),
      )
      .map(({ effect, playState }) => {
        const { duration, easing, fill } = effect!.getTiming();
        return { duration, easing, fill, playState };
      }),
  );
/** The panel shows again, `minutes` after NOW. */
const back = async (page: Page, minutes: number) => {
  await page.clock.setFixedTime(NOW + minutes * 60_000);
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  );
};

test('the line moves on by itself and is right at once when the panel is back', async ({
  page,
}) => {
  // Usually 2 h, 30 min of them gone.
  const slow = [300, 500, 700].map((start, i) =>
    run(8100 + i, BUILD, start, 120),
  );
  const mock = await openPanel(page, [
    run(9001, BUILD, 30, 29, status('in_progress')),
    ...slow,
  ]);
  expect(await share(page, 9001)).toBeCloseTo(0.25, 2);
  // On the favorite and in the run strip of its repository.
  const steady = { easing: 'linear', fill: 'forwards', playState: 'running' };
  expect(await moving(page)).toEqual(
    Array(2).fill({ duration: 120 * 60_000, ...steady }),
  );
  const before = await line(page, 9001).evaluate((fill) =>
    Number(fill.getAnimations()[0]!.currentTime),
  );
  await expect
    .poll(() =>
      line(page, 9001).evaluate((fill) =>
        Number(fill.getAnimations()[0]!.currentTime),
      ),
    )
    .toBeGreaterThan(before + 50);

  // An hour later, on the very next frame.
  await back(page, 60);
  expect(await share(page, 9001)).toBeCloseTo(0.75, 2);
  await back(page, 180);
  expect(await share(page, 9001)).toBeCloseTo(1, 5);
  // The card's rounded corner cuts the full line of its last row.
  await expect(page.locator('.pin-rows')).toHaveCSS('overflow', 'hidden');

  // Another attempt keeps the run's number and starts over.
  const startedAt = new Date(NOW + 180 * 60_000).toISOString();
  await mock.configure({
    runs: [
      run(9001, BUILD, 30, 29, { ...status('in_progress'), startedAt }),
      ...slow,
    ],
  });
  await page.keyboard.press('F5');
  await expect.poll(() => share(page, 9001)).toBeLessThan(0.01);
  expect(await moving(page)).toHaveLength(2);

  // Its end leaves nothing that moves.
  await mock.configure({ runs: [run(9001, BUILD, 30, 29), ...slow] });
  await page.keyboard.press('F5');
  await expect(page.locator('.run-progress')).toHaveCount(0);
  expect(await moving(page)).toEqual([]);
});

test('a line adds no timer to those the panel has anyway', async ({ page }) => {
  // The test's clock replaces the timers; the record goes on top of it.
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => {
    const periods = new Set<number>();
    Object.assign(window, { __periods: () => [...periods].sort() });
    const start = window.setInterval;
    window.setInterval = ((run: () => void, period = 0) => {
      periods.add(period);
      return start(run, period);
    }) as typeof setInterval;
  });
  const periods = () =>
    page.evaluate(() =>
      (window as unknown as { __periods: () => number[] }).__periods(),
    );
  const mock = await openPanel(page, history);
  const before = await periods();
  // The minute clock is among them.
  expect(before).toContain(60_000);
  await mock.configure({ runs: [RUNNING, ...history] });
  await page.keyboard.press('F5');
  await expect(line(page, 9001)).toHaveCount(1);
  expect(await periods()).toEqual(before);
});

test('with reduced motion the line stands and follows the minute', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPanel(page, [RUNNING, ...history]);
  expect(await share(page, 9001)).toBeCloseTo(0.5, 5);
  expect(await moving(page)).toEqual([]);
  await back(page, 3);
  expect(await share(page, 9001)).toBeCloseTo(0.75, 5);
  await back(page, 10);
  expect(await share(page, 9001)).toBeCloseTo(1, 5);
  // The setting takes hold while the panel is open.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(() => moving(page)).toHaveLength(2);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => moving(page)).toEqual([]);
});

test('the fill of a running strip cell rises by itself', async ({ page }) => {
  await openPanel(page, [RUNNING, ...history]);
  const cell = page.locator(
    `[data-repo-id="${KIT}"] .strip-cell[data-tone="run"]`,
  );
  /** Filled share and its distance from the cell's bottom, on the next frame. */
  const filled = () =>
    cell.evaluate(
      (node) =>
        new Promise<{ share: number; below: number }>((done) =>
          requestAnimationFrame(() => {
            const [box, fill] = [
              node.getBoundingClientRect(),
              node.querySelector('.run-progress-fill')!.getBoundingClientRect(),
            ];
            done({
              share: fill.height / box.height,
              below: box.bottom - fill.bottom,
            });
          }),
        ),
    );
  const animations = () =>
    cell
      .locator('.run-progress-fill')
      .evaluate((fill) =>
        fill.getAnimations().map(({ effect }) => effect!.getTiming().duration),
      );
  expect((await filled()).share).toBeCloseTo(0.5, 1);
  expect((await filled()).below).toBeCloseTo(0, 1);
  expect(await animations()).toEqual([12 * 60_000]);
  await back(page, 3);
  expect((await filled()).share).toBeCloseTo(0.75, 1);
  expect((await filled()).below).toBeCloseTo(0, 1);
});

test('in the demo every fill stands', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await startableFavorite(page);
  await page.clock.pauseAt(Date.now() + 60_000);
  const row = page.locator('.pin-row');
  // Three simulated runs of 2 s make the usual time of the fourth.
  for (let start = 1; start <= 4; start++) {
    await row.locator('.pin-start').click();
    await expect(async () => {
      await page.clock.runFor(200);
      await expect(row.locator('.run-state')).toHaveAttribute(
        'data-tone',
        'run',
        { timeout: 100 },
      );
    }).toPass({ intervals: [20] });
    if (start === 4) break;
    await page.clock.runFor(10_000);
    await expect(row.locator('.run-state')).toHaveAttribute('data-tone', 'ok');
  }
  // On the favorite and in the strip cells of this run and of #8401.
  await expect(page.locator('.run-progress-fill')).toHaveCount(3);
  expect(await moving(page)).toEqual([]);
});

for (const text of [
  {
    locale: 'de-DE',
    tooltip:
      'Läuft seit 6 min · Meist 12 min · Fertig gegen 12:06\nIm Verlauf anzeigen',
    usually: /Meist/,
    name: 'demo-dev/launch-kit-demo · Desktop build #9001 · Läuft · 6 min · meist 12 min',
    plain: 'demo-dev/launch-kit-demo · Release #9003 · Läuft · 11 min',
    history: 'Im Verlauf anzeigen',
    facts: [/^Übliche Dauer\s*12 min$/, /^Fertig gegen\s*12:06$/],
    late: [/^Übliche Dauer\s*4 min$/, /^Länger als üblich\s*5 min$/],
    ended: 'Beendet: 01.11.2026, 10:00 · Fehlgeschlagen',
    cells: [
      'Nightly #8001 · Fehlgeschlagen · vor 2 Std.',
      'Desktop build #9001 · Läuft · seit 6 min',
    ],
    strip: 'Letzte 2 Runs: 1 fehlgeschlagen, 1 läuft',
  },
  {
    locale: 'en-US',
    tooltip:
      'Running for 6 min · Usually 12 min · Done around 12:06 PM\nShow in history',
    usually: /Usually/,
    name: 'demo-dev/launch-kit-demo · Desktop build #9001 · Running · 6 min · usually 12 min',
    plain: 'demo-dev/launch-kit-demo · Release #9003 · Running · 11 min',
    history: 'Show in history',
    facts: [/^Usual duration\s*12 min$/, /^Done around\s*12:06\sPM$/],
    late: [/^Usual duration\s*4 min$/, /^Longer than usual\s*5 min$/],
    ended: 'Finished: 11/01/2026, 10:00 AM · Failed',
    cells: [
      'Nightly #8001 · Failed · 2 h ago',
      'Desktop build #9001 · Running · for 6 min',
    ],
    strip: 'Last 2 runs: 1 failed, 1 running',
  },
])
  test.describe(text.locale, () => {
    test.use({ locale: text.locale });

    test('a running favorite names its usual time and expected end in tooltip and details', async ({
      page,
    }) => {
      await openPanel(page, [RUNNING, LATE, UNKNOWN, QUEUED, ...history], {
        pins: [BUILD, RELEASE, CHECKS],
      });
      const state = (id: number) => live(page, id).locator('.run-state-mark');
      const button = state(9001);
      await expect(button).toHaveAccessibleName(text.name);
      await expect(button).toHaveAttribute('title', text.tooltip);
      await expect(state(9003)).toHaveAccessibleName(text.plain);
      for (const id of [9003, 9004])
        await expect(state(id)).not.toHaveAttribute('title', text.usually);

      // The Verlauf adds two facts to a running run whose usual time is known.
      await button.click();
      const facts = (id: number) =>
        page
          .locator('article.run')
          .filter({ hasText: `#${id}` })
          .locator('.run-fact');
      await expect(facts(9001)).toHaveCount(5);
      for (const [index, fact] of text.facts.entries())
        await expect(facts(9001).nth(3 + index)).toHaveText(fact);
      for (const id of [9003, 8100]) {
        await page
          .locator('article.run')
          .filter({ hasText: `#${id}` })
          .locator('.run-button')
          .click();
        await expect(facts(id)).toHaveCount(3);
      }
      // Beyond its usual time the run says by how much instead of an end.
      await page
        .locator('article.run')
        .filter({ hasText: '#9002' })
        .locator('.run-button')
        .click();
      await expect(facts(9002)).toHaveCount(5);
      for (const [index, fact] of text.late.entries())
        await expect(facts(9002).nth(3 + index)).toHaveText(fact);
    });

    test('every filled strip cell names its run, the gaps included; the strip stays one image', async ({
      page,
    }) => {
      await openPanel(page, [
        RUNNING,
        run(8001, NIGHTLY, 125, 5, { conclusion: 'failure' }),
      ]);
      const card = page.locator(`[data-repo-id="${KIT}"]`);
      const strip = card.getByRole('img', { name: text.strip, exact: true });
      await expect(strip).toHaveAttribute('title', text.strip);
      const cells = strip.locator('.strip-cell');
      for (const [index, title] of text.cells.entries())
        await expect(cells.nth(6 + index)).toHaveAttribute('title', title);
      await expect(strip.locator('.strip-cell:not([title])')).toHaveCount(6);
      const toggle = card.locator('.repository-toggle');
      await expect(toggle).toHaveAccessibleName(new RegExp(text.strip));
      await expect(toggle).not.toHaveAccessibleName(/#\d/);
      // Every point between the first and the last filled cell hits one.
      const [first, last] = [await box(cells.nth(6)), await box(cells.nth(7))];
      expect(last.x - first.x - first.width).toBeGreaterThan(0);
      const hits = await page.evaluate(
        ([from, to, y]) => {
          const titles = [];
          for (let x = from!; x < to!; x += 0.5)
            titles.push(
              document
                .elementFromPoint(x, y!)
                ?.classList.contains('strip-cell'),
            );
          return titles;
        },
        [first.x + 0.5, last.x + last.width, first.y + first.height / 2],
      );
      expect(hits.length).toBeGreaterThan(20);
      expect(new Set(hits)).toEqual(new Set([true]));
    });

    test('a favorite names how its last run ended in its tooltip', async ({
      page,
    }) => {
      await openPanel(page, [
        run(8001, NIGHTLY, 125, 5, { conclusion: 'failure' }),
      ]);
      const row = pinRow(page, 'Nightly');
      await expect(row.locator('.run-state-mark')).toHaveAttribute(
        'title',
        `${text.ended}\n${text.history}`,
      );
      await expect(row.locator('.pin-open')).toHaveAccessibleDescription(
        'demo-dev/launch-kit-demo · Nightly · main · demo-dev · Personal · demo',
      );
    });
  });

/** Endings: Docs worked, Nightly failed, Archive sync is known by time only. */
const ended = [
  run(8001, NIGHTLY, 125, 5, { conclusion: 'failure' }),
  run(8002, DOCS, 245, 3),
];

for (const width of [480, 360])
  test(`favorites and workflow rows show how the last run ended at ${width}px`, async ({
    page,
  }) => {
    await openPanel(page, [RUNNING, ...ended, ...history], { width });
    for (const [label, tone] of [
      ['Docs', 'ok'],
      ['Nightly', 'fail'],
    ] as const) {
      const row = pinRow(page, label);
      const dot = row.locator('.tone-dot');
      await expect(dot).toHaveAttribute('data-tone', tone);
      await expect(dot).toHaveText('');
      const [name, mark, time] = [
        await box(row.locator('.pin-label')),
        await box(dot),
        await box(row.locator('.run-state-text')),
      ];
      // Behind the name's room, on its line.
      const middle = mark.y + mark.height / 2;
      expect(mark.x).toBeGreaterThan(name.x + name.width);
      expect(middle).toBeCloseTo(name.y + name.height / 2, 0);
      // At 360px there is no room for the time beside the whole name.
      if (width === 360) continue;
      // Directly before the time, on its line.
      expect(time.x - mark.x - mark.width).toBeLessThanOrEqual(8);
      expect(time.x).toBeGreaterThan(mark.x + mark.width);
      expect(middle).toBeCloseTo(time.y + time.height / 2, 0);
    }
    // No held run, or one that runs right now: no dot.
    for (const label of ['Archive sync', 'Desktop build'])
      await expect(pinRow(page, label).locator('.tone-dot')).toHaveCount(0);
    await expect(
      pinRow(page, 'Desktop build').locator('.run-state.open svg').first(),
    ).toBeVisible();
    await expect(
      pinRow(page, 'Archive sync').locator('.run-state-text'),
    ).toHaveAttribute('title', 'Letzter Run: 29.10.2026, 12:00');

    const card = page.locator(`[data-repo-id="${KIT}"]`);
    await expect(card.locator('.repository-head .tone-dot')).toHaveCount(0);
    await card.locator('.repository-toggle').click();
    const action = (name: string) =>
      card.locator('.repository-action').filter({
        has: page.getByRole('button', { name: `${name} · main`, exact: true }),
      });
    await expect(action('Nightly').locator('.tone-dot')).toHaveAttribute(
      'data-tone',
      'fail',
    );
    await expect(action('Checks').locator('.tone-dot')).toHaveAttribute(
      'data-tone',
      'ok',
    );
    await expect(action('Archive sync').locator('.tone-dot')).toHaveCount(0);
    await expect(action('Nightly').locator('.run-state-mark')).toHaveAttribute(
      'title',
      'Beendet: 01.11.2026, 10:00 · Fehlgeschlagen\nIm Verlauf anzeigen',
    );
    const lines = await card
      .locator('.action-copy small')
      .evaluateAll((items) => items.map((item) => item.clientHeight));
    expect(Math.max(...lines)).toBeLessThanOrEqual(20);
  });

for (const width of [360, 480])
  test(`two favorites of one repository stay apart at ${width}px: the time shows only beside a whole name`, async ({
    page,
  }) => {
    await openPanel(
      page,
      [
        run(8001, NIGHTLY, 125, 5, { conclusion: 'failure' }),
        run(8003, LONG, 65, 3),
      ],
      { width, kit: 'kit-demo', pins: [NIGHTLY, LONG] },
    );
    const measure = (label: string) =>
      pinRow(page, label).evaluate((row) => {
        const rect = (selector: string) =>
          row.querySelector(selector)!.getBoundingClientRect();
        const name = row.querySelector('.pin-label')!;
        const [line, dot] = [rect('.run-line'), rect('.tone-dot')];
        return {
          height: row.getBoundingClientRect().height,
          cut: name.scrollWidth > name.clientWidth,
          name: rect('.pin-label').width,
          time: rect('.run-state-text').top < line.bottom,
          branch: rect('.branch-chip').left,
          dotWhole: dot.right <= line.right + 0.5 && dot.bottom <= line.bottom,
        };
      });
    const short = await measure('Nightly');
    const long = await measure(LONG[2]);
    expect(short).toMatchObject({ cut: false, time: true, dotWhole: true });
    // The long name takes the room of its time before it shortens.
    expect(long).toMatchObject({ cut: true, time: false, dotWhole: true });
    expect(long.name).toBeGreaterThan(short.name);
    expect(long.branch).toBe(short.branch);
    expect(long.height).toBe(short.height);
  });

test('without room for the time the dot stays and the repository keeps its width', async ({
  page,
}) => {
  await openPanel(page, ended, { width: 360, kit: 'launch-kit-release-demo' });
  const measure = () =>
    pinRow(page, 'Nightly').evaluate((row) => {
      const rect = (selector: string) =>
        row.querySelector(selector)!.getBoundingClientRect();
      const line = rect('.run-line');
      const dot = row.querySelector('.tone-dot')?.getBoundingClientRect();
      return {
        repo: rect('.pin-repo').width,
        dotWhole:
          !!dot && dot.right <= line.right + 0.5 && dot.bottom <= line.bottom,
        timeGone: rect('.run-state-text').top >= line.bottom,
      };
    });
  const shown = await measure();
  expect(shown).toMatchObject({ dotWhole: true, timeGone: true });
  // The row without its dot, as for an unknown result.
  await pinRow(page, 'Nightly')
    .locator('.tone-dot')
    .evaluate((dot) => dot.remove());
  expect((await measure()).repo).toBe(shown.repo);
});

for (const [kit, room] of [
  ['kit-demo', true],
  ['launch-kit-release-tools-dem', false],
] as const)
  test(`a running favorite of a ${kit.length}-character repository ${room ? 'says how long' : 'keeps its name, the icon alone says it runs'}`, async ({
    page,
  }) => {
    // The still icon has a box that can be measured.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openPanel(page, [RUNNING, run(8001, NIGHTLY, 125, 5)], {
      kit,
      pins: [BUILD, NIGHTLY],
    });
    const measure = (label: string) =>
      pinRow(page, label).evaluate((row) => {
        const rect = (selector: string) =>
          row.querySelector(selector)!.getBoundingClientRect();
        const [line, icon, text] = [
          rect('.run-line'),
          rect('.run-state-mark > :last-child'),
          rect('.run-state-text'),
        ];
        return {
          height: row.getBoundingClientRect().height,
          name: rect('.pin-label').width,
          iconWhole:
            icon.width > 0 &&
            icon.right <= line.right + 0.5 &&
            icon.bottom <= line.bottom,
          word: text.top < line.bottom,
          wordGap: Math.round(text.left - icon.right),
          branchGap: Math.round(rect('.branch-chip').left - text.right),
        };
      });
    const running = await measure(BUILD[2]);
    const ended = await measure('Nightly');
    expect(running).toMatchObject({ iconWhole: true, word: room });
    expect(running.height).toBe(ended.height);
    if (room) expect(running).toMatchObject({ wordGap: 4, branchGap: 6 });
    // Room for several letters; next to the word it was 11 px.
    else expect(running.name).toBeGreaterThan(40);
  });

test('the line and the result dots stay visible in forced colors', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openPanel(page, [RUNNING, ...ended, ...history]);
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
  await expect(line(page, 9001)).toHaveCSS(
    'background-color',
    await color('Highlight'),
  );
  const dot = (label: string) =>
    pinRow(page, label)
      .locator('.tone-dot')
      .evaluate((node) => getComputedStyle(node, '::before').backgroundColor);
  expect(await dot('Docs')).toBe(await color('CanvasText'));
  expect(await dot('Nightly')).toBe(await color('Mark'));
  // The icon of a running favorite is drawn in the text colour.
  const icon = pinRow(page, 'Desktop build').locator('.run-state-mark');
  await expect(icon).toBeInViewport({ ratio: 1 });
  expect(await icon.evaluate((node) => getComputedStyle(node).color)).toBe(
    await color('ButtonText'),
  );
});
