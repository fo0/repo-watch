import type { Page } from '@playwright/test';
import fixture from '../../fixtures/demo.json' with { type: 'json' };
import { openPage } from './demo';
import { installTauriMock, readCalls, type TauriMock } from './tauriMock';

export type QuestionMock = {
  /** Inputs `develop` does not declare; the service asks before it drops them. */
  missing: string[];
  /** Holds every answer back while set. */
  hold: boolean;
  offline: boolean;
  pins: typeof fixture.pins;
};

/** „Windows build“ of the fixture, saved for `develop`. */
export const favorite = { ...fixture.pins[0]!, ref: 'develop' };
/** A favorite of demo-dev's other repository on its `develop`. */
export const siteFavorite = {
  ...favorite,
  id: 'demo-pin-site',
  repoId: 'demo-personal-site',
  workflowId: 301,
  inputs: {} as (typeof favorite)['inputs'],
};
export const WITHOUT = 'Ohne diese Eingabe starten';

/**
 * Labelled IPC mock of the native shell on the Favoriten page: the favorite
 * „Windows build“ starts on `develop`, whose workflow file is older. demo-dev's
 * other repository can start there too, for a second favorite.
 */
export async function openFavorites(
  page: Page,
): Promise<TauriMock<QuestionMock>> {
  const mock = await installTauriMock<
    { fixture: typeof fixture },
    QuestionMock
  >(
    page,
    ({ fixture }, state) => {
      const snapshot = () => ({
        ...structuredClone(fixture),
        mode: 'live',
        stale: false,
        connectivity: state.offline ? 'offline' : 'online',
        message: undefined,
        pins: structuredClone(state.pins),
        repos: fixture.repos.map((repo) =>
          repo.id === 'demo-personal-site'
            ? { ...repo, permission: 'write' }
            : repo,
        ),
        workflows: fixture.workflows.map((workflow) =>
          workflow.id === 301
            ? { ...workflow, refs: ['main', 'develop'] }
            : workflow,
        ),
      });
      return async (cmd, args) => {
        if (cmd === 'snapshot' || cmd === 'refresh_snapshot') return snapshot();
        if (cmd === 'save_pin') {
          const saved = args!.pin as (typeof state.pins)[number];
          state.pins = state.pins.map((pin) =>
            pin.id === saved.id ? saved : pin,
          );
          return snapshot();
        }
        if (cmd !== 'dispatch_workflow') return null;
        while (state.hold) await new Promise((done) => setTimeout(done, 20));
        const { leaveOut } = args!.request as { leaveOut?: string[] };
        if (state.missing.every((name) => leaveOut?.includes(name)))
          return { state: 'accepted', runId: 9001, message: 'Mock-Run #9001.' };
        const labels = fixture.workflows[0]!.inputs.filter((input) =>
          state.missing.includes(input.name),
        ).map((input) => `„${input.label}“`);
        return {
          state: 'rejected',
          message: `„develop“ kennt nicht: ${labels.join(', ')}. Es wurde nichts gestartet.`,
          leftOut: state.missing,
        };
      };
    },
    {
      arg: { fixture },
      state: {
        missing: ['dry_run'],
        hold: false,
        offline: false,
        pins: [favorite],
      },
    },
  );
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  await page.goto('/');
  await openPage(page, 'favorites');
  return mock;
}

type Request = {
  repoId: string;
  ref: string;
  inputs: object;
  leaveOut?: string[];
};
/** Every start the panel sent, in order. */
export const requests = async (page: Page) =>
  (await readCalls(page, 'dispatch_workflow')).map(
    ({ args }) => args!.request as Request,
  );
