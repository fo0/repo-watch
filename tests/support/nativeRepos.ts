import type { Page } from '@playwright/test';
import fixture from '../../fixtures/demo.json' with { type: 'json' };
import { expectPage } from './demo';
import { installTauriMock } from './tauriMock';

/** What a refresh (F5) reports from then on. */
export type ReposMock = {
  /** Repository with the newest push, so its row moves to the top. */
  pushed: string;
  /** Run that completed. */
  completed: number;
  /** Repositories no longer listed: a full name, or how the names begin. */
  gone: string;
  /** Snapshot fields the refresh reports instead. */
  patch: object;
};

export const notice = (page: Page, text: string) =>
  page.locator('.notice-banner').filter({ hasText: text });
/** A repository row of the overview or the Repositories page. */
export const repoRow = (page: Page, name: string) =>
  page.getByRole('region', { name, exact: true });
/** The „⋯“ button of a repository row. */
export const menuButton = (page: Page, name: string) =>
  page.getByRole('button', { name: `Aktionen für ${name}`, exact: true });

/**
 * Native panel (labelled IPC mock) on the demo fixture with demo-dev active;
 * its runs carry GitHub links. `more` adds that many synthetic, run-less
 * repositories of demo-dev, `demo-dev/bulk-00-demo` on; `history` that many
 * older completed runs; `pins` are the favorites.
 */
export async function openNative(
  page: Page,
  { more = 0, history = 0, pins = fixture.pins as object[] } = {},
) {
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  const mock = await installTauriMock<
    {
      fixture: Omit<typeof fixture, 'pins'> & { pins: object[] };
      more: number;
      history: number;
    },
    ReposMock
  >(
    page,
    ({ fixture, more, history }, state) => {
      const base = structuredClone(fixture);
      const link = (repoId: string, id: number) => {
        const repo = base.repos.find((item) => item.id === repoId)!;
        return `https://github.com/${repo.owner}/${repo.name}/actions/runs/${id}`;
      };
      const snapshot = {
        ...base,
        mode: 'live',
        stale: false,
        connectivity: 'online',
        message: undefined,
        runs: [
          ...base.runs,
          ...Array.from({ length: history }, (_, index) => ({
            ...base.runs[4]!,
            id: 8000 + index,
          })),
        ].map((run) => ({ ...run, htmlUrl: link(run.repoId, run.id) })),
        repos: [
          ...base.repos,
          ...Array.from({ length: more }, (_, index) => ({
            ...base.repos[0]!,
            id: `bulk-${index}`,
            name: `bulk-${String(index).padStart(2, '0')}-demo`,
            pushedAt: '2026-10-01T08:00:00Z',
          })),
        ],
      };
      return (cmd) => {
        if (cmd !== 'snapshot' && cmd !== 'refresh_snapshot') return null;
        const next = structuredClone(snapshot);
        if (state.gone)
          next.repos = next.repos.filter(
            (repo) => !`${repo.owner}/${repo.name}`.startsWith(state.gone),
          );
        for (const repo of next.repos)
          if (repo.name === state.pushed)
            repo.pushedAt = '2026-12-01T08:00:00Z';
        for (const run of next.runs)
          if (run.id === state.completed)
            Object.assign(run, { status: 'completed', conclusion: 'success' });
        return Object.assign(next, state.patch);
      };
    },
    {
      arg: { fixture: { ...fixture, pins }, more, history },
      state: { pushed: '', completed: 0, gone: '', patch: {} },
    },
  );
  await page.goto('/');
  await expectPage(page, 'overview');
  return mock;
}
