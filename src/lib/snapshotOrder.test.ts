import { describe, expect, it } from 'vitest';
import { createDemoBridge, type Bridge } from './demo';
import { Panel } from './panel.svelte';
import { repositoryActivity } from './repoActivity';
import type { DispatchOutcome, Run, Snapshot } from './types';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const flush = () => new Promise((done) => setTimeout(done, 0));

/** A browser-demo panel whose bridge calls the test can override. */
async function setup(overrides: Partial<Bridge> = {}) {
  const bridge = { ...createDemoBridge(undefined, 0), ...overrides };
  let push: (snapshot: Snapshot) => void = () => {};
  const panel = new Panel({
    bridge,
    native: false,
    observe: async (callback) => {
      push = callback;
      return () => {};
    },
  });
  panel.load();
  await flush();
  return { panel, bridge, push: (value: Snapshot) => push(value) };
}
const texts = (panel: Panel) => panel.notices.items.map((item) => item.text);
const run = (panel: Panel, id: number) =>
  panel.snapshot!.runs.find((item) => item.id === id)!;
/** The service's next snapshot, in which one run has moved on. */
const later = (panel: Panel, id: number, change: Partial<Run>): Snapshot => ({
  ...panel.snapshot!,
  runs: panel.snapshot!.runs.map((item) =>
    item.id === id ? { ...item, ...change } : item,
  ),
  revision: panel.snapshot!.revision! + 1,
});
const finished = { status: 'completed', conclusion: 'success' } as const;
const rows = (panel: Panel) =>
  repositoryActivity(panel.snapshot!, '', '').map((group) => group.repo.id);

describe('An older pushed snapshot', () => {
  it('does not undo a hidden repository, a favorite change or an owner filter', async () => {
    const { panel, bridge, push } = await setup();
    // The worker read it before the change and emits it after its answer.
    let older = panel.snapshot!;
    const repo = panel.repos[0]!;
    await panel.actions.setHidden(repo, true);
    push(older);
    expect(rows(panel)).not.toContain(repo.id);

    older = panel.snapshot!;
    const pin = older.pins[0]!;
    await panel.favorites.remove(pin.id);
    push(older);
    expect(panel.snapshot!.pins).toEqual([]);

    older = panel.snapshot!;
    await panel.saveTemplate(pin);
    push(older);
    expect(panel.snapshot!.pins).toEqual([pin]);

    older = panel.snapshot!;
    await panel.actions.setOwners('demo-work', ['team-demo']);
    push(older);
    expect(panel.snapshot!.ownerFilters).toHaveLength(1);

    // The worker's next read is newer again.
    const newer = await bridge.refreshSnapshot();
    push(newer);
    expect(panel.snapshot).toBe(newer);
  });

  it('does not drop an account connected meanwhile', async () => {
    const { panel, push } = await setup();
    const older = panel.snapshot!;
    const account = { id: 'demo-new', login: 'demo-new', label: 'Demo' };
    const connected = {
      ...older,
      accounts: [...older.accounts, account],
      revision: older.revision! + 1,
    };
    panel.accept(connected);
    push(older);
    expect(panel.snapshot).toBe(connected);
  });

  it('without a revision, as in a labelled mock, is taken as it comes', async () => {
    const { panel, push } = await setup();
    const { revision, ...mock } = panel.snapshot!;
    expect(revision).toBeTypeOf('number');
    push(mock);
    expect(panel.snapshot).toBe(mock);
    const next = { ...mock, updatedAt: 'next' };
    push(next);
    expect(panel.snapshot).toBe(next);
  });
});

describe('A newer snapshot counts whatever the panel is busy with', () => {
  it('a push during a favorite change that then fails', async () => {
    const answer = deferred<Snapshot>();
    const { panel, push } = await setup({ deletePin: () => answer.promise });
    const removal = panel.favorites.remove(panel.snapshot!.pins[0]!.id);
    push(later(panel, 8401, finished));
    answer.reject('Favorit konnte nicht lokal entfernt werden.');
    await removal;
    expect(run(panel, 8401).status).toBe('completed');
    expect(panel.error).toBe('Favorit konnte nicht lokal entfernt werden.');
  });

  it('a push during a running start', async () => {
    const answer = deferred<DispatchOutcome>();
    const { panel, push } = await setup({
      dispatchWorkflow: () => answer.promise,
    });
    const request = {
      accountId: 'demo-personal',
      repoId: 'demo-personal-kit',
      workflowId: 101,
      ref: 'main',
      inputs: { target: 'windows-x64', version: '0.1.0', dry_run: true },
      requestId: 'request-a',
    };
    const started = panel.starts.dispatch(request, { label: 'A' });
    const older = panel.snapshot!;
    push(later(panel, 8401, finished));
    expect(run(panel, 8401).status).toBe('completed');
    push(older);
    expect(run(panel, 8401).status).toBe('completed');
    expect(panel.starts.isRunning(request)).toBe(true);
    answer.resolve({ state: 'uncertain', message: 'Offen.' });
    await started;
    // The lock of the unknown outcome does not depend on any snapshot.
    expect(panel.starts.isQuarantined(request)).toBe(true);
  });

  it('a refresh answer after a cancel that GitHub refused', async () => {
    const answer = deferred<Snapshot>();
    const { panel } = await setup({
      refreshSnapshot: () => answer.promise,
      cancelRun: async () => {
        throw new Error('Run lässt sich nicht mehr abbrechen.');
      },
    });
    const refreshing = panel.refresh();
    await panel.actions.cancelRun(run(panel, 8401));
    answer.resolve(later(panel, 8401, finished));
    await refreshing;
    expect(run(panel, 8401).status).toBe('completed');
    // Only the refusal is left to say; the refresh lost its turn to report.
    expect(texts(panel)).toEqual(['Run lässt sich nicht mehr abbrechen.']);
  });

  it('a refresh answer after an account switch, without its notice', async () => {
    const answer = deferred<Snapshot>();
    const { panel } = await setup({ refreshSnapshot: () => answer.promise });
    const refreshing = panel.refresh();
    panel.changeAccount('demo-personal');
    answer.resolve(later(panel, 8401, finished));
    expect(await refreshing).toBeNull();
    expect(run(panel, 8401).status).toBe('completed');
    expect(texts(panel)).toEqual([]);
  });

  it('but an older refresh answer never replaces a newer one', async () => {
    const answer = deferred<Snapshot>();
    const { panel } = await setup({ refreshSnapshot: () => answer.promise });
    const older = panel.snapshot!;
    const refreshing = panel.refresh();
    await panel.favorites.remove(older.pins[0]!.id);
    answer.resolve(older);
    await refreshing;
    expect(panel.snapshot!.pins).toEqual([]);
  });
});

describe('Two actions in flight', () => {
  it('a repository opened first is loaded while a second one still loads or fails', async () => {
    const { panel, bridge } = await setup();
    const open = bridge.openRepository;
    const [first, second] = panel.snapshot!.repos.filter(
      (repo) => !repo.selected,
    );
    const answers = new Map([
      [first!.id, deferred<void>()],
      [second!.id, deferred<void>()],
    ]);
    bridge.openRepository = async (id) => {
      await answers.get(id)!.promise;
      return open(id);
    };
    const loaded = () =>
      panel.snapshot!.repos.find((repo) => repo.id === first!.id)!.selected;
    const opening = panel.actions.openRepository(first!.id);
    const failing = panel.actions.openRepository(second!.id);
    answers.get(first!.id)!.resolve();
    await opening;
    expect(loaded()).toBe(true);
    answers.get(second!.id)!.reject(new Error('GitHub nicht erreichbar.'));
    await failing;
    expect(loaded()).toBe(true);
    expect([...panel.expandedRepos]).toEqual([first!.id]);
  });

  it('a hidden repository stays hidden when a later one fails', async () => {
    const { panel, bridge } = await setup();
    const hide = bridge.setRepoHidden;
    const [first, second] = panel.repos;
    bridge.setRepoHidden = async (accountId, repoId, hidden) => {
      if (repoId === second!.id) throw new Error('Nicht gespeichert.');
      return hide(accountId, repoId, hidden);
    };
    await Promise.all([
      panel.actions.setHidden(first!, true),
      panel.actions.setHidden(second!, true),
    ]);
    expect(rows(panel)).not.toContain(first!.id);
    expect(rows(panel)).toContain(second!.id);
  });

  it('answers that arrive in reverse order leave the newer one', async () => {
    const held = deferred<void>();
    const { panel, bridge } = await setup();
    const hide = bridge.setRepoHidden;
    const [first, second] = panel.repos;
    bridge.setRepoHidden = async (accountId, repoId, hidden) => {
      const value = await hide(accountId, repoId, hidden);
      if (repoId === first!.id) await held.promise;
      return value;
    };
    const late = panel.actions.setHidden(first!, true);
    await panel.actions.setHidden(second!, true);
    held.resolve();
    await late;
    expect(rows(panel)).not.toContain(first!.id);
    expect(rows(panel)).not.toContain(second!.id);
  });
});
