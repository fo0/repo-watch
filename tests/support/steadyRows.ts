import { expect, type Locator, type Page } from '@playwright/test';
import {
  installTauriMock,
  pushSnapshot,
  readCalls,
  type TauriMock,
} from './tauriMock';

/**
 * Native panel (labelled IPC mock) with more favorites and repositories than
 * the overview shows, for specs about rows that keep their places. Synthetic
 * data only; the clock is paused.
 */
const NOW = Date.parse('2026-11-01T12:00:00Z');
export const MINUTE = 60_000;
/** How long a press does not count after rows or its meaning changed. */
export const GUARD = 1500;
/** How long rows hold still after the user last did something in them. */
export const STEADY = 5000;
const ago = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString();
export const upTo = (n: number) =>
  Array.from({ length: n }, (_, index) => index + 1);

/** Repository, workflow and favorite `n` belong together. */
export const favorite = (n: number) => ({
  id: `pin-${n}`,
  label: String(n),
  accountId: 'github-4242',
  repoId: `repo-${n}`,
  workflowId: 100 + n,
  ref: 'main',
  inputs: {},
  quickStart: false,
});
const snapshot = {
  accounts: [
    { id: 'github-4242', login: 'steady-user', label: 'Personal' },
    { id: 'github-4243', login: 'other-user', label: 'Other' },
  ],
  // Named by their number, the newest push first; the other account has the
  // second half.
  repos: upTo(28).map((n) => ({
    id: `repo-${n}`,
    accountId: n > 14 ? 'github-4243' : 'github-4242',
    owner: 'steady-org',
    name: String(n),
    defaultBranch: 'main',
    pushedAt: ago(60 + n),
    selected: true,
    permission: 'write',
  })),
  workflows: upTo(14).map((n) => ({
    id: 100 + n,
    repoId: `repo-${n}`,
    name: `Build ${n}`,
    path: `.github/workflows/build-${n}.yml`,
    dispatch: true,
    inputs: [],
    refs: ['main'],
  })),
  mode: 'live',
  connectivity: 'online',
  updatedAt: ago(0),
  stale: false,
};
/** An open run that began before the pushes: its repository keeps its place. */
export const run = (n: number, patch: object = {}) => ({
  id: 7000 + n,
  repoId: `repo-${n}`,
  workflowId: 100 + n,
  name: `Build ${n}`,
  branch: 'main',
  status: 'in_progress',
  conclusion: null as string | null,
  createdAt: ago(600),
  updatedAt: ago(599),
  htmlUrl: '',
  ...patch,
});
export const ended = (n: number, minutes: number) =>
  run(n, {
    status: 'completed',
    conclusion: 'failure',
    updatedAt: ago(minutes),
  });
/** One that began just now: its repository goes to the top. */
export const begun = (n: number) =>
  run(n, { createdAt: ago(1), updatedAt: ago(1) });

type State = {
  runs: object[];
  pins: ReturnType<typeof favorite>[];
  hidden: object[];
  /** Ids of repositories the account does not list any more. */
  gone: string[];
};
let mock: TauriMock<State>;

export async function open(
  page: Page,
  state: Partial<State> = {},
  height = 900,
) {
  await page.setViewportSize({ width: 480, height });
  await page.clock.install({ time: NOW - 1000 });
  await page.clock.pauseAt(NOW);
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('github-4242'),
    ),
  );
  mock = await installTauriMock<{ snapshot: typeof snapshot }, State>(
    page,
    ({ snapshot }, state) =>
      (cmd, args) => {
        if (cmd === 'dispatch_workflow')
          return { state: 'accepted', runId: 9100, message: 'Mock-Run #9100.' };
        if (cmd === 'save_pin') {
          const pin = args!.pin as State['pins'][number];
          state.pins.push({ ...pin, id: pin.id || 'pin-added' });
        } else if (cmd === 'delete_pin')
          state.pins = state.pins.filter(({ id }) => id !== args!.pinId);
        else if (cmd === 'set_repo_hidden')
          state.hidden = args!.hidden
            ? [{ accountId: args!.accountId, repoId: args!.repoId }]
            : [];
        else if (!['snapshot', 'refresh_snapshot', 'cancel_run'].includes(cmd))
          return null;
        return structuredClone({
          ...snapshot,
          repos: snapshot.repos.filter(({ id }) => !state.gone.includes(id)),
          runs: state.runs,
          pins: state.pins,
          hiddenRepos: state.hidden,
        });
      },
    {
      arg: { snapshot },
      state: {
        runs: [],
        pins: upTo(9).map(favorite),
        hidden: [],
        gone: [],
        ...state,
      },
    },
  );
  await page.goto('/');
  await expect(row(page, 1)).toBeVisible();
  // Past the guard of whatever the first snapshots brought.
  await page.clock.runFor(GUARD);
}
/** What a refresh does, at any moment: the panel takes these runs. */
export async function report(page: Page, ...runs: object[]) {
  await mock.configure({ runs });
  await pushSnapshot(page);
}

/** The same for a repository that is not there any more. */
export async function lose(page: Page, n: number) {
  await mock.configure({ gone: [`repo-${n}`] });
  await pushSnapshot(page);
}

/** The repositories a favorite was started in, and the runs to cancel. */
export const starts = async (page: Page) =>
  (await readCalls(page, 'dispatch_workflow')).map(
    ({ args }) => (args as { request: { repoId: string } }).request.repoId,
  );
export const cancels = async (page: Page) =>
  (await readCalls(page, 'cancel_run')).map(({ args }) => args);

export const row = (page: Page, n: number) =>
  page.locator(`[data-pin-id="pin-${n}"]`);
/** The round button of a favorite, whatever it means. */
export const button = (page: Page, n: number) =>
  row(page, n).locator('.run-stop-slot > button');
export const card = (page: Page, n: number) =>
  page.locator(`[data-repo-id="repo-${n}"]`);
export const center = async (target: Locator) => {
  const { x, y, width, height } = (await target.boundingBox())!;
  return [x + width / 2, y + height / 2] as const;
};
export const scrollTop = (page: Page) =>
  page.locator('.content').evaluate((node) => node.scrollTop);
