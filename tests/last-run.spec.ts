import fixture from '../fixtures/demo.json' with { type: 'json' };
import { expect, test, type Locator, type Page } from './support/test';
import { openPage } from './support/demo';
import { installTauriMock } from './support/tauriMock';

// Relative and absolute times are asserted; a fixed zone keeps them stable.
test.use({ timezoneId: 'UTC' });

/** Three calendar days after the demo fixture's runs of 31.10.2026. */
const DEMO_NOW = Date.parse('2026-11-03T10:00:00Z');

const card = (page: Page, name: string) =>
  page.getByRole('region', { name, exact: true });
const pinRow = (page: Page, label: string) =>
  page
    .locator('.pin-row')
    .filter({ has: page.locator('.pin-label', { hasText: label }) });

/** Loads the browser demo with the clock paused at `now`. */
async function openDemoAt(page: Page, now: number) {
  await page.clock.install({ time: now - 5_000 });
  await page.goto('/');
  await page.clock.pauseAt(now);
  await expect(
    page.getByRole('button', { name: 'Einstellungen', exact: true }),
  ).toBeEnabled();
}

/** Every element stays on one line: no taller than one line box. */
async function expectOneLine(target: Locator, max = 20) {
  const heights = await target.evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().height),
  );
  expect(heights.length).toBeGreaterThan(0);
  for (const height of heights) expect(height).toBeLessThanOrEqual(max);
}

test.describe('demo', () => {
  test('a repository row says when it last ran, next to its status', async ({
    page,
  }) => {
    await openDemoAt(page, DEMO_NOW);
    // Open runs lead the status; the time is the latest start.
    const kit = card(page, 'demo-dev/launch-kit-demo');
    await expect(kit.locator('.repository-status')).toHaveText('2 aktiv');
    const when = kit.locator('.repository-meta time');
    await expect(when).toHaveText('vor 3 Tagen');
    await expect(when).toBeInViewport({ ratio: 1 });
    await expect(when).toHaveAttribute('datetime', '2026-10-31T09:44:00Z');
    await expect(when).toHaveAttribute(
      'title',
      'Letzter Run: 31.10.2026, 09:44 · Demo-Zeit',
    );
    // A single one is named instead; its start would say nothing more.
    const tools = card(page, 'example-org/runner-tools-demo');
    await expect(tools.locator('.repository-status')).toHaveText(
      /^Runner health\s*· Wartet$/,
    );
    await expect(tools.locator('.repository-meta time')).toHaveCount(0);
    // Status and tag keep their room: on the read-only row the time drops
    // out whole; the row's name still reads it.
    const site = card(page, 'demo-dev/website-demo');
    await expect(site.locator('.repository-status')).toHaveText(
      'Fehlgeschlagen',
    );
    await expect(
      site.getByRole('button', { name: /Fehlgeschlagen.*vor 3 Tagen/ }),
    ).toHaveClass(/repository-toggle/);
    const shown = await page.locator('.repository-last').evaluateAll((items) =>
      items.map((item) => {
        const box = item.getBoundingClientRect();
        const time = item.querySelector('time')!.getBoundingClientRect();
        const whole = time.right <= box.right + 0.5 && time.top >= box.top;
        const gone = time.top >= box.bottom;
        return whole ? 'whole' : gone ? 'gone' : 'cut';
      }),
    );
    expect(shown).not.toContain('cut');
    expect(shown).toContain('whole');
    // Nothing to start and no run known: no status, no time.
    const api = card(page, 'example-org/api-gateway-demo');
    await expect(api.locator('.repository-none')).toHaveText('Keine Workflows');
    await expect(api.locator('.repository-status')).toHaveCount(0);
    await expect(api.locator('time')).toHaveCount(0);
    await expectOneLine(page.locator('.repository-meta'), 17);
  });

  test('times move with the shared minute clock', async ({ page }) => {
    await openDemoAt(page, Date.parse('2026-10-31T10:00:00Z'));
    const when = card(page, 'demo-dev/launch-kit-demo').locator(
      '.repository-meta time',
    );
    // The overview read the clock on load, 5 s before the pause.
    await expect(when).toHaveText('vor 15 Min.');
    await page.clock.runFor(60_000);
    await expect(when).toHaveText('vor 16 Min.');
  });

  test('a workflow row shows its last run, or that it runs', async ({
    page,
  }) => {
    await openDemoAt(page, DEMO_NOW);
    const site = card(page, 'demo-dev/website-demo');
    await site.locator('.repository-toggle').click();
    const preview = site.getByRole('button', {
      name: 'Preview site · Nur Lesen',
      exact: true,
    });
    await expect(preview.locator('small')).toHaveText('Nur Lesen');
    const ended = site.locator('.run-state');
    await expect(ended).toHaveText('vor 3 Tagen');
    await expect(ended.locator('time')).toHaveAttribute(
      'datetime',
      '2026-10-31T09:36:00Z',
    );
    // Its tooltip has the exact time; the name's does not repeat the run.
    await expect(ended.locator('.run-state-mark')).toHaveAttribute(
      'title',
      'Beendet: 31.10.2026, 09:36 · Demo-Zeit · Fehlgeschlagen\nIm Verlauf anzeigen',
    );
    await expect(preview).toHaveAttribute('title', 'Preview site · Nur Lesen');

    const kit = card(page, 'demo-dev/launch-kit-demo');
    await kit.locator('.repository-toggle').click();
    // The name stays what it was; the run state says that it runs.
    const desktop = kit.getByRole('button', {
      name: 'Desktop build · main',
      exact: true,
    });
    await expect(desktop.locator('small')).toHaveText('main');
    const running = kit.locator('.run-state').first();
    await expect(running).toHaveText('1 min');
    await expect(running).toHaveAttribute('data-tone', 'run');
    await expect(running).toHaveCSS('color', 'rgb(108, 182, 255)');
    await expect(running.locator('.run-state-mark')).toHaveAttribute(
      'title',
      'Läuft seit 1 min\nIm Verlauf anzeigen',
    );
    await expect(desktop).toHaveAttribute('title', 'Desktop build · main');
    await expectOneLine(page.locator('.action-copy small'));
  });

  test('a favorite shows clearly that its workflow runs', async ({ page }) => {
    await openDemoAt(page, DEMO_NOW);
    for (const where of ['overview', 'favorites'] as const) {
      await openPage(page, where);
      const windows = pinRow(page, 'Windows build');
      const running = windows.locator('.run-state');
      await expect(running.locator('.run-state-mark')).toBeVisible();
      await expect(running).toHaveAttribute('data-tone', 'run');
      await expect(running).toHaveText('1 min');
      await expect(running.locator('.run-state-mark')).toHaveAttribute(
        'title',
        'Läuft seit 1 min\nIm Verlauf anzeigen',
      );
      const open = windows.getByRole('button', {
        name: 'launch-kit-demo · Windows build starten…',
        exact: true,
      });
      // The run state says it; the name's tooltip does not repeat it.
      await expect(open).toHaveAccessibleDescription(/· main · demo-dev$/);
      const height = (await windows.boundingBox())!.height;
      expect(height).toBeLessThanOrEqual(36);
    }
    // The spinner turns; reduced motion keeps the still activity icon.
    const spinner = pinRow(page, 'Windows build').locator('.run-spinner');
    await expect(spinner).toHaveCSS('animation-name', 'spin');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(spinner).toBeHidden();
    await expect(
      pinRow(page, 'Windows build').locator('.run-state svg').nth(1),
    ).toBeVisible();
  });
});

type DemoRun = (typeof fixture.runs)[number];
/**
 * The native panel (labelled IPC mock) with the clock paused at `now` and one
 * known run: the completed Desktop build with `patch`. Preview site ran before
 * it and is known from the core's lookup alone.
 */
async function openNative(page: Page, now: number, patch: Partial<DemoRun>) {
  await page.clock.install({ time: now - 5_000 });
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  await installTauriMock<
    { fixture: typeof fixture; patch: Partial<DemoRun> },
    object
  >(
    page,
    ({ fixture, patch }) => {
      const base = structuredClone(fixture);
      const snapshot = {
        ...base,
        mode: 'live',
        stale: false,
        connectivity: 'online',
        message: undefined,
        runs: [{ ...base.runs[4]!, branch: 'main', ...patch }],
        workflows: base.workflows.map((workflow) =>
          workflow.id === 301
            ? { ...workflow, lastRunAt: '2026-10-27T12:00:00Z' }
            : workflow,
        ),
      };
      return (cmd) =>
        cmd === 'snapshot' || cmd === 'refresh_snapshot'
          ? structuredClone(snapshot)
          : null;
    },
    { arg: { fixture, patch }, state: {} },
  );
  await page.goto('/');
  await page.clock.pauseAt(now);
}

test('native: last runs come from the history or the core’s lookup', async ({
  page,
}) => {
  await openNative(page, Date.parse('2026-11-01T09:00:00Z'), {
    createdAt: '2026-10-29T08:00:00Z',
    updatedAt: '2026-10-29T08:05:00Z',
  });

  const windows = pinRow(page, 'Windows build');
  const state = windows.locator('.run-state');
  await expect(state).toHaveText('vor 3 Tagen');
  await expect(state).toHaveAttribute('data-tone', 'ok');
  await expect(state.locator('.run-state-mark')).toHaveAttribute(
    'title',
    'Beendet: 29.10.2026, 08:05 · Erfolgreich\nIm Verlauf anzeigen',
  );
  await expect(
    windows.getByRole('button', {
      name: 'launch-kit-demo · Windows build starten…',
      exact: true,
    }),
  ).toHaveAccessibleDescription(
    'demo-dev/launch-kit-demo · Windows build · main · demo-dev · Personal · demo',
  );

  // No run in the history: the lookup speaks, without „Noch keine Runs“.
  const site = card(page, 'demo-dev/website-demo');
  await expect(site.locator('.repository-meta time')).toHaveText('vor 5 Tagen');
  await expect(site.locator('.repository-status')).toHaveCount(0);
  await site.locator('.repository-toggle').click();
  await expect(site.locator('.run-state')).toHaveText('vor 5 Tagen');
  await expect(site.locator('.run-state-text')).toHaveAttribute(
    'title',
    'Letzter Run: 27.10.2026, 12:00',
  );
});

test('a long run that just ended says so in every row, as in the Verlauf', async ({
  page,
}) => {
  await openNative(page, Date.parse('2026-11-01T12:00:00Z'), {
    createdAt: '2026-11-01T10:25:00Z',
    updatedAt: '2026-11-01T11:59:30Z',
  });
  const kit = card(page, 'demo-dev/launch-kit-demo');
  await kit.locator('.repository-toggle').click();
  const ended = 'Beendet: 01.11.2026, 11:59';
  const [favorite, workflow] = [
    pinRow(page, 'Windows build').locator('.run-state-text'),
    kit.locator('.run-state-text'),
  ];
  const status = kit.locator('.repository-last time');
  for (const time of [
    favorite.locator('time'),
    workflow.locator('time'),
    status,
  ]) {
    await expect(time).toHaveText('gerade eben');
    await expect(time).toHaveAttribute('datetime', '2026-11-01T11:59:30Z');
  }
  for (const text of [favorite, workflow])
    await expect(text).toHaveAttribute(
      'title',
      `${ended} · Erfolgreich\nIm Verlauf anzeigen`,
    );
  await expect(status).toHaveAttribute('title', ended);
  await openPage(page, 'runs');
  await expect(page.locator('article.run time').first()).toHaveText(
    'gerade eben',
  );
});
