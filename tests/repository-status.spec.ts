import { expect, test, type Page } from './support/test';
import {
  card,
  flow,
  open,
  openRepoRuns,
  readTime,
  refresh,
  run,
  systemColor,
  toggle,
  usually,
} from './support/repoRuns';

/** What a repository's row says of its open runs: status line and run strip. */
test.use({ timezoneId: 'UTC' });

const BUILD = flow(101, 'Desktop build');
const CHECKS = flow(102, 'Checks');
const LONG = flow(103, 'Nightly cross-platform release build with symbols');
const FLOWS = [BUILD, CHECKS, LONG];
const RUNNING = run(9001, BUILD, 6, 5, open('in_progress'));

const status = (page: Page) => card(page).locator('.repository-status');
const time = (page: Page) => card(page).locator('.repository-last');
/** The strip's newest cells, the last one first. */
const cell = (page: Page, fromRight: number) =>
  card(page).locator(`.strip-cell:nth-last-child(${fromRight + 1})`);

for (const text of [
  {
    locale: 'de-DE',
    running: ['Desktop build · 6 min', 'Desktop build · Läuft · 6 min'],
    tooltip: 'Desktop build #9001 · Läuft seit 6 min · main',
    waiting: 'Checks · Wartet',
    queued: 'Checks · Eingereiht',
    several: [
      '2 aktiv',
      'vor 3 Min.',
      'Checks #9003 · Wartet seit 11 min · develop\nDesktop build #9004 · Eingereiht seit 3 min · main',
    ],
    done: [
      'Erfolgreich',
      'vor 3 Min.',
      'Beendet: 01.11.2026, 11:59',
      'Desktop build #9001 · Erfolgreich · main',
    ],
    failed: [
      'Fehlgeschlagen',
      'vor 4 Min.',
      'Beendet: 01.11.2026, 11:58',
      'Desktop build #9001 · Fehlgeschlagen · develop',
    ],
  },
  {
    locale: 'en-US',
    running: ['Desktop build · 6 min', 'Desktop build · Running · 6 min'],
    tooltip: 'Desktop build #9001 · Running for 6 min · main',
    waiting: 'Checks · Waiting',
    queued: 'Checks · Queued',
    several: [
      '2 active',
      '3 min ago',
      'Checks #9003 · Waiting for 11 min · develop\nDesktop build #9004 · Queued for 3 min · main',
    ],
    done: [
      'Succeeded',
      '3 min ago',
      'Finished: 11/01/2026, 11:59 AM',
      'Desktop build #9001 · Succeeded · main',
    ],
    failed: [
      'Failed',
      '4 min ago',
      'Finished: 11/01/2026, 11:58 AM',
      'Desktop build #9001 · Failed · develop',
    ],
  },
] as const)
  test.describe(text.locale, () => {
    test.use({ locale: text.locale });

    test('the status line names the one open run, counts several, else says how the last ended', async ({
      page,
    }) => {
      const mock = await openRepoRuns(page, { flows: FLOWS, runs: [RUNNING] });
      const show = async (runs: object[]) => {
        await mock.configure({ runs });
        await refresh(page);
      };
      /** What is on screen, without the words for assistive tech alone. */
      const seen = () =>
        status(page).evaluate((node) => {
          const copy = node.cloneNode(true) as HTMLElement;
          for (const item of copy.querySelectorAll('.sr-only')) item.remove();
          return [...copy.children]
            .map((item) => item.textContent!.trim())
            .filter(Boolean)
            .join(' ');
        });
      expect(await seen()).toBe(text.running[0]);
      await expect(status(page)).toHaveAttribute('data-tone', 'run');
      await expect(status(page)).toHaveAttribute('title', text.tooltip);
      await expect(toggle(page)).toHaveAccessibleName(
        new RegExp(` ${text.running[1]} `),
      );
      // Its start would only repeat how long it runs.
      await expect(time(page)).toHaveCount(0);
      // It moves with the shared minute clock, whose last tick may be a minute old.
      await page.clock.runFor(120_000);
      expect(await seen()).toMatch(/^Desktop build · [78] min$/);
      await readTime(page);
      expect(await seen()).toBe('Desktop build · 8 min');

      for (const [state, tone, shown] of [
        ['waiting', 'wait', text.waiting],
        ['queued', 'queue', text.queued],
      ] as const) {
        await show([run(9002, CHECKS, 3, 2, open(state))]);
        await expect(status(page)).toHaveAttribute('data-tone', tone);
        expect(await seen()).toBe(shown);
        await expect(toggle(page)).toHaveAccessibleName(
          new RegExp(` ${shown} `),
        );
      }
      // Of several the leading one gives the tone: waiting before queued.
      await show([
        run(9004, BUILD, 1, 1, open('queued')),
        run(9003, CHECKS, 9, 8, open('waiting', 'develop')),
      ]);
      await expect(status(page)).toHaveText(text.several[0]);
      await expect(status(page)).toHaveAttribute('data-tone', 'wait');
      await expect(time(page).locator('time')).toHaveText(text.several[1]);
      await expect(status(page)).toHaveAttribute('title', text.several[2]);
      // Status and time are those of the run that ended last, also when
      // another one started after it.
      for (const [runs, [word, ended, tooltip, detail]] of [
        [[run(9001, BUILD, 5, 4)], text.done],
        [
          [
            run(9001, BUILD, 95, 93, {
              conclusion: 'failure',
              branch: 'develop',
            }),
            run(9002, CHECKS, 60, 12),
          ],
          text.failed,
        ],
      ] as const) {
        await show([...runs]);
        await expect(status(page)).toHaveText(word);
        await expect(time(page).locator('time')).toHaveText(ended);
        await expect(time(page).locator('time')).toHaveAttribute(
          'title',
          tooltip,
        );
        // The line does not name the run: its tooltip and the row's name do.
        await expect(status(page)).toHaveAttribute('title', detail);
        await expect(toggle(page)).toHaveAccessibleName(
          new RegExp(` Desktop build ${word} `),
        );
      }
    });

    for (const width of [480, 360])
      test(`a long name shortens, its time or state stays whole at ${width}px`, async ({
        page,
      }) => {
        const mock = await openRepoRuns(page, {
          flows: FLOWS,
          runs: [run(9005, LONG, 74, 73, open('in_progress'))],
          width,
        });
        const height = (await toggle(page).boundingBox())!.height;
        for (const [state, permission] of [
          ['in_progress', 'write'],
          ['queued', 'write'],
          ['queued', 'read'],
        ] as const) {
          await mock.configure({
            permission,
            runs: [run(9005, LONG, 74, 73, open(state))],
          });
          await refresh(page);
          await expect(card(page).locator('.repository-tag')).toHaveCount(
            permission === 'read' ? 1 : 0,
          );
          const line = await card(page)
            .locator('.repository-meta')
            .evaluate((meta) => {
              const box = (selector: string) =>
                meta.querySelector(selector)!.getBoundingClientRect();
              const name = meta.querySelector('.repository-status > span')!;
              const tag = meta.querySelector('.repository-tag');
              const end =
                tag && tag.clientWidth > 1
                  ? tag.getBoundingClientRect()
                  : box('.repository-open');
              return {
                name: name.clientWidth,
                shortened: name.scrollWidth > name.clientWidth,
                gap:
                  box('.repository-open').left -
                  box('.repository-status > span').right,
                tagAfter: end.left - box('.repository-open').right,
                inside: end.right <= meta.getBoundingClientRect().right + 0.1,
              };
            });
          expect(line.shortened).toBe(true);
          expect(line.name).toBeGreaterThanOrEqual(40);
          expect(line.gap).toBeCloseTo(4, 0);
          expect(line.inside).toBe(true);
          if (permission === 'read' && width === 480)
            expect(line.tagAfter).toBeCloseTo(6, 0);
          expect((await toggle(page).boundingBox())!.height).toBe(height);
        }
      });
  });

for (const width of [480, 360])
  test(`without access an open run is neither named nor timed at ${width}px`, async ({
    page,
  }) => {
    await openRepoRuns(page, {
      flows: FLOWS,
      runs: [RUNNING],
      permission: 'denied',
      width,
    });
    await expect(status(page)).toHaveText('Läuft');
    await expect(status(page)).not.toHaveAttribute('title');
    await expect(toggle(page)).not.toHaveAccessibleName(/Desktop build/);
    await expect(card(page).locator('.repository-open')).toHaveCount(0);
    const tag = card(page).locator('.repository-tag');
    await expect(tag).toHaveText('Kein Zugriff');
    expect((await tag.boundingBox())!.width).toBeGreaterThan(40);
    await expect(time(page).locator('time')).toHaveText('vor 6 Min.');
  });

for (const width of [480, 460, 420, 360])
  test(`a read-only repository says when it last ran at ${width}px`, async ({
    page,
  }) => {
    await openRepoRuns(page, {
      flows: FLOWS,
      // The longest status there is.
      runs: [run(9001, BUILD, 95, 93, { conclusion: 'failure' })],
      permission: 'read',
      width,
    });
    await expect(status(page)).toHaveText('Fehlgeschlagen');
    // Without room the time drops out onto a clipped second line.
    const [line, last] = [
      (await time(page).boundingBox())!,
      (await time(page).locator('time').boundingBox())!,
    ];
    expect(last.y + last.height).toBeLessThanOrEqual(line.y + line.height + 1);
    // „Nur Lesen“ makes room for it and stays in the row's name.
    await expect(card(page).locator('.repository-tag')).toHaveCSS(
      'clip-path',
      width > 460 ? 'none' : 'inset(50%)',
    );
    await expect(toggle(page)).toHaveAccessibleName(/ Nur Lesen .*vor 2 Min\./);
  });

/** Half of its usual time, beyond it, unknown, waiting: newest first. */
const CELLS = [
  run(9004, CHECKS, 3, 2, open('waiting')),
  run(9003, LONG, 4, 3, open('in_progress')),
  RUNNING,
  run(9000, BUILD, 30, 29, open('in_progress')),
  ...usually(BUILD),
];
const [WAITING, UNKNOWN, HALF, FULL] = [0, 1, 2, 3];

for (const width of [480, 360])
  test(`a running cell fills up like a battery at ${width}px`, async ({
    page,
  }) => {
    await openRepoRuns(page, { flows: FLOWS, runs: CELLS, width });
    const paint = (index: number) =>
      cell(page, index).evaluate((node) => {
        const box = node.getBoundingClientRect();
        const outline = getComputedStyle(node, '::after');
        const [track, fill] = ['.run-progress', '.run-progress-fill'].map(
          (selector) => node.querySelector(selector),
        );
        const filled = fill?.getBoundingClientRect();
        return {
          size: [box.width, box.height],
          outline: `${outline.borderTopWidth} ${outline.borderTopStyle} ${outline.borderTopColor}`,
          moving: getComputedStyle(node).animationName,
          pulse: track && getComputedStyle(track).animationName,
          // Outline and fill share one box: no gap at any width.
          share: filled && Math.round((filled.height / box.height) * 100) / 100,
          flush:
            filled &&
            filled.bottom === box.bottom &&
            filled.left === box.left &&
            filled.right === box.right,
          faint: track && getComputedStyle(track).backgroundColor,
        };
      });
    const size = [width === 480 ? 8 : 6, 14];
    const battery = {
      size,
      outline: '1px solid rgb(108, 182, 255)',
      moving: 'none',
      pulse: 'strip-pulse',
    };
    const clear = 'rgba(0, 0, 0, 0)';
    expect(await paint(HALF!)).toEqual({
      ...battery,
      share: 0.5,
      flush: true,
      faint: clear,
    });
    expect(await paint(FULL!)).toEqual({
      ...battery,
      share: 1,
      flush: true,
      faint: clear,
    });
    const unknown = await paint(UNKNOWN!);
    expect(unknown).toMatchObject(battery);
    expect(unknown.share).toBeUndefined();
    expect(unknown.faint).not.toBe(clear);
    // A run that waits stays a plain cell.
    expect(await paint(WAITING!)).toMatchObject({ size, pulse: null });
    await expect(cell(page, WAITING!)).toHaveCSS(
      'background-color',
      'rgb(251, 191, 36)',
    );
    // Every point from the first to the last of them finds a cell's tooltip.
    const [first, last] = [
      (await cell(page, FULL!).boundingBox())!,
      (await cell(page, WAITING!).boundingBox())!,
    ];
    const missed = await page.evaluate(
      ([from, to, top, bottom]) => {
        let missed = 0;
        for (let x = from! - 0.5; x < to! + 0.5; x += 0.5)
          for (const y of [top! - 3, (top! + bottom!) / 2, bottom! + 3])
            if (!document.elementFromPoint(x, y)?.matches('.strip-cell[title]'))
              missed++;
        return missed;
      },
      [first.x, last.x + last.width, first.y, first.y + first.height],
    );
    expect(missed).toBe(0);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const index of [HALF!, UNKNOWN!])
      expect((await paint(index)).pulse).toBe('none');
  });

test('the battery stays readable in forced colors', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openRepoRuns(page, { flows: FLOWS, runs: CELLS });
  const highlight = await systemColor(page, 'Highlight');
  const canvas = await systemColor(page, 'Canvas');
  for (const index of [HALF!, FULL!, UNKNOWN!]) {
    await expect(cell(page, index)).toHaveCSS('background-color', canvas);
    expect(
      await cell(page, index).evaluate(
        (node) => getComputedStyle(node, '::after').borderTopColor,
      ),
    ).toBe(highlight);
  }
  for (const index of [HALF!, FULL!])
    await expect(cell(page, index).locator('.run-progress-fill')).toHaveCSS(
      'background-color',
      highlight,
    );
  await expect(cell(page, HALF!).locator('.run-progress')).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)',
  );
  await expect(cell(page, UNKNOWN!).locator('.run-progress')).toHaveCSS(
    'background-color',
    highlight,
  );
});
