import { expect, type Page } from '@playwright/test';
import fixture from '../../fixtures/demo.json' with { type: 'json' };
import { openPage } from './demo';
import { installTauriMock } from './tauriMock';

export const NOW = Date.parse('2026-11-01T09:00:00Z');
export const RUN_URL =
  'https://github.com/demo-dev/launch-kit-demo/actions/runs/8401';
export type ActivityMock = { openError: string };

/**
 * Native panel (labelled IPC mock) with one running and one finished run;
 * `running` changes fields of the running one.
 */
export async function openNativeActivity(page: Page, running: object = {}) {
  await page.clock.install({ time: NOW - 5_000 });
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  const mock = await installTauriMock<
    { fixture: typeof fixture; now: number; url: string; running: object },
    ActivityMock
  >(
    page,
    ({ fixture, now, url, running }, state) => {
      const ago = (minutes: number) =>
        new Date(now - minutes * 60_000).toISOString();
      const snapshot = {
        ...structuredClone(fixture),
        mode: 'live',
        stale: false,
        connectivity: 'online',
        updatedAt: ago(0),
        message: undefined,
        runs: [
          {
            ...fixture.runs[0],
            createdAt: ago(3),
            updatedAt: ago(2),
            htmlUrl: url,
            ...running,
          },
          {
            ...fixture.runs[4],
            createdAt: ago(125),
            updatedAt: ago(120),
            htmlUrl: url.replace(/8401$/, '8405'),
          },
        ],
      };
      return (cmd) => {
        if (cmd === 'snapshot' || cmd === 'refresh_snapshot')
          return structuredClone(snapshot);
        if (cmd === 'open_run' && state.openError) throw state.openError;
        return null;
      };
    },
    {
      arg: { fixture, now: NOW, url: RUN_URL, running },
      state: { openError: '' },
    },
  );
  await page.goto('/');
  // Paused, so the view reads exactly NOW when it subscribes to the clock.
  await page.clock.pauseAt(NOW);
  await openPage(page, 'runs');
  return mock;
}

/**
 * Native Verlauf with exactly `runs`, in the context's language, for specs
 * that measure what fits in a row; a cancel request is never answered. One
 * known font, since the panel's own falls back to whatever the machine has:
 * Playwright installs Liberation Sans with its system packages.
 */
export async function openMeasuredActivity(page: Page, runs: object[]) {
  await page.clock.install({ time: NOW - 5_000 });
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  await installTauriMock(
    page,
    ({ fixture, runs }) => {
      const snapshot = {
        ...structuredClone(fixture),
        mode: 'live',
        stale: false,
        connectivity: 'online',
        message: undefined,
        runs,
      };
      return (cmd) => {
        if (cmd === 'cancel_run') return new Promise(() => {});
        return cmd === 'snapshot' || cmd === 'refresh_snapshot'
          ? structuredClone(snapshot)
          : null;
      };
    },
    { arg: { fixture, runs }, state: {} },
  );
  await page.goto('/');
  await page.addStyleTag({
    content: ":root { font-family: Inter, 'Liberation Sans', sans-serif; }",
  });
  await page.clock.pauseAt(NOW);
  // By key: the maximize button is named in the panel's language.
  await page.keyboard.press('Control+2');
  await expect(page.locator('.tray')).toHaveAttribute('data-page', 'runs');
}

export const row = (page: Page, id: number) =>
  page.locator('article.run').filter({ hasText: `#${id}` });
