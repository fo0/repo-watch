import { expect, type Page } from '@playwright/test';
import fixture from '../../fixtures/demo.json' with { type: 'json' };
import { installTauriMock } from './tauriMock';

/**
 * Native panel (labelled IPC mock) for specs about the runs of a repository's
 * rows: `demo-dev/launch-kit-demo` with one workflow per state, synthetic runs
 * only. The clock stands at NOW.
 */
export const NOW = Date.parse('2026-11-01T12:00:00Z');
export const KIT = 'demo-personal-kit';
export const REPO = 'demo-dev/launch-kit-demo';
export const ago = (minutes: number) =>
  new Date(NOW - minutes * 60_000).toISOString();
export const runUrl = (id: number) =>
  `https://github.com/${REPO}/actions/runs/${id}`;

/** A workflow of the repository; its name is what its row is found by. */
export const flow = (id: number, name: string, patch: object = {}) => ({
  ...fixture.workflows[0]!,
  id,
  name,
  inputs: [],
  ...patch,
});
export type Flow = ReturnType<typeof flow>;

/** A run on main that started `start` minutes ago, updated `took` later. */
export const run = (
  id: number,
  { id: workflowId, name }: Flow,
  start: number,
  took: number,
  patch: object = {},
) => ({
  id,
  repoId: KIT,
  workflowId,
  name,
  branch: 'main',
  status: 'completed',
  conclusion: 'success' as string | null,
  createdAt: ago(start),
  updatedAt: ago(start - took),
  htmlUrl: runUrl(id),
  ...patch,
});
export const open = (status: string, branch = 'main') => ({
  status,
  conclusion: null,
  branch,
});
/** Earlier runs that make 12 min the usual time of a workflow. */
export const usually = (workflow: Flow) =>
  [60, 120, 180].map((start, index) =>
    run(workflow.id * 10 + index, workflow, start, 12, { branch: 'v1' }),
  );

type State = { runs: object[]; permission: string; hidden: object[] };

export async function openRepoRuns(
  page: Page,
  {
    flows,
    runs,
    width = 480,
    permission = 'write',
    page: where = 'overview' as 'overview' | 'repos',
  }: {
    flows: Flow[];
    runs: object[];
    width?: number;
    permission?: string;
    page?: 'overview' | 'repos';
  },
) {
  await page.setViewportSize({ width, height: 860 });
  // Early enough for a slow start: the clock can only be paused ahead.
  await page.clock.install({ time: NOW - 50_000 });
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
    repos: fixture.repos.filter((repo) => repo.id === KIT),
    workflows: flows,
    pins: [],
  };
  const mock = await installTauriMock<
    { snapshot: typeof snapshot & { repos: object[] } },
    State
  >(
    page,
    ({ snapshot }, state) =>
      (cmd) => {
        // A cancel request stays on its way.
        if (cmd === 'cancel_run') return new Promise(() => {});
        return cmd === 'snapshot' || cmd === 'refresh_snapshot'
          ? structuredClone({
              ...snapshot,
              repos: snapshot.repos.map((repo) => ({
                ...repo,
                permission: state.permission,
              })),
              runs: state.runs,
              hiddenRepos: state.hidden,
            })
          : null;
      },
    { arg: { snapshot }, state: { runs, permission, hidden: [] } },
  );
  await page.goto('/');
  // One known font: what fits must not depend on the machine's own.
  await page.addStyleTag({
    content: ":root { font-family: Inter, 'Liberation Sans', sans-serif; }",
  });
  await expect(card(page)).toHaveCount(1);
  await page.clock.pauseAt(NOW);
  // A panel that becomes visible reads the time at once, not with its next tick.
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  );
  // The fills move there for 5 s of real time.
  await page.evaluate(() => {
    for (const animation of document.getAnimations())
      if (animation instanceof CSSTransition) animation.finish();
  });
  // By key: the maximize button is named in the panel's language.
  if (where === 'repos') await page.keyboard.press('Control+1');
  await expect(page.locator('.tray')).toHaveAttribute('data-page', where);
  return mock;
}

export const card = (page: Page) => page.locator(`[data-repo-id="${KIT}"]`);
export const toggle = (page: Page) => card(page).locator('.repository-toggle');
export const refresh = (page: Page) => page.keyboard.press('F5');
/** The row of one workflow in the expanded card. */
export const workflowRow = (page: Page, { name }: Flow) =>
  card(page)
    .locator('.repository-action')
    .filter({ has: page.getByText(name, { exact: true }) });

/** Resolves a CSS system color in the page, e.g. `Canvas`. */
export const systemColor = (page: Page, name: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.forcedColorAdjust = 'none';
    probe.style.color = name;
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, name);
