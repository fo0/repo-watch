import { describe, expect, it } from 'vitest';
import { createDemoBridge, type Bridge } from './demo';
import { Panel } from './panel.svelte';
import type { Run, Snapshot } from './types';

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

async function setup(overrides: Partial<Bridge> = {}) {
  const bridge = { ...createDemoBridge(undefined, 0), ...overrides };
  const panel = new Panel({
    bridge,
    native: false,
    observe: async () => () => {},
  });
  panel.load();
  await flush();
  return { panel, bridge };
}
const run = (panel: Panel, id: number) =>
  panel.snapshot!.runs.find((item) => item.id === id)!;
const texts = (panel: Panel) => panel.notices.items.map((item) => item.text);

describe('Run cancellation', () => {
  it('offers cancel only for open runs of a repository with write access', async () => {
    const { panel } = await setup();
    expect(panel.canCancel(run(panel, 8401))).toBe(true);
    // Completed history cannot be cancelled.
    expect(panel.canCancel(run(panel, 8404))).toBe(false);
    const readOnly = {
      ...panel.snapshot!,
      repos: panel.snapshot!.repos.map((repo) =>
        repo.id === 'demo-personal-kit'
          ? { ...repo, permission: 'read' as const }
          : repo,
      ),
    };
    panel.accept(readOnly);
    expect(panel.canCancel(run(panel, 8401))).toBe(false);
  });

  it('sends one request, keeps the run „wird abgebrochen“ until it closes and confirms it', async () => {
    let calls = 0;
    const { panel, bridge } = await setup();
    const cancel = bridge.cancelRun;
    bridge.cancelRun = (...args) => (calls++, cancel(...args));
    const open = run(panel, 8402);
    const pending = panel.actions.cancelRun(open);
    expect(panel.actions.isCancelling(open)).toBe(true);
    // A second press while the first is pending sends nothing.
    await panel.actions.cancelRun(open);
    await pending;
    expect(calls).toBe(1);
    expect(run(panel, 8402)).toMatchObject({
      status: 'completed',
      conclusion: 'cancelled',
    });
    expect(panel.actions.isCancelling(run(panel, 8402))).toBe(false);
    expect(texts(panel)).toContain('Abbruch von #8402 angefordert.');
  });

  it('forgets an accepted cancel once its run closed or left, so a re-run can be cancelled', async () => {
    let calls = 0;
    const base = createDemoBridge(undefined, 0);
    // As natively: accepted, and the run is still open in the answer.
    const { panel } = await setup({
      cancelRun: async () => (calls++, base.snapshot()),
    });
    const open = run(panel, 8401);
    const others = panel.snapshot!.runs.filter((item) => item !== open);
    const show = (...runs: Run[]) =>
      panel.accept({ ...panel.snapshot!, runs: [...runs, ...others] });
    await panel.actions.cancelRun(open);
    // GitHub reports it open for a while; nothing is sent again.
    show({ ...open, updatedAt: '2026-10-31T10:00:00Z' });
    expect(panel.actions.isCancelling(run(panel, 8401))).toBe(true);
    await panel.actions.cancelRun(run(panel, 8401));
    expect(calls).toBe(1);

    show({ ...open, status: 'completed', conclusion: 'cancelled' });
    expect(panel.actions.cancelling.size).toBe(0);
    // „Re-run all jobs“ on GitHub opens the same run again.
    show(open);
    expect(panel.actions.isCancelling(run(panel, 8401))).toBe(false);
    await panel.actions.cancelRun(run(panel, 8401));
    expect(calls).toBe(2);
    // The end and the re-run both came between two reads.
    show({ ...open, startedAt: '2026-10-31T11:00:00Z' });
    expect(panel.actions.isCancelling(run(panel, 8401))).toBe(false);
    await panel.actions.cancelRun(run(panel, 8401));
    expect(calls).toBe(3);
    show();
    expect(panel.actions.cancelling.size).toBe(0);
  });

  it('forgets a cancel whose run a push closed before the answer came', async () => {
    const answer = deferred<Snapshot>();
    const { panel } = await setup({ cancelRun: () => answer.promise });
    const before = panel.snapshot!;
    const cancel = panel.actions.cancelRun(run(panel, 8401));
    panel.accept({ ...before, runs: [], revision: before.revision! + 1 });
    // Still unanswered: a refusal has to reach the user.
    expect(panel.actions.cancelling.size).toBe(1);
    answer.resolve(before);
    await cancel;
    expect(texts(panel)).toEqual(['Abbruch von #8401 angefordert.']);
    expect(panel.actions.cancelling.size).toBe(0);
  });

  it('holds an automatic update back only until GitHub answered the cancel', async () => {
    const answer = deferred<Snapshot>();
    const { panel } = await setup({ cancelRun: () => answer.promise });
    const open = run(panel, 8401);
    const cancel = panel.actions.cancelRun(open);
    expect(panel.actions.operating).toBe(true);
    answer.resolve(panel.snapshot!);
    await cancel;
    expect(panel.actions.operating).toBe(false);
    // The run stays open here, e.g. because its account was revoked.
    expect(panel.actions.isCancelling(open)).toBe(true);
  });

  it('names a refusal and lets the user try again', async () => {
    const { panel } = await setup({
      cancelRun: async () => {
        throw new Error('Run lässt sich nicht mehr abbrechen.');
      },
    });
    const open = run(panel, 8401);
    await panel.actions.cancelRun(open);
    expect(panel.actions.isCancelling(open)).toBe(false);
    expect(panel.notices.items.at(-1)).toMatchObject({
      text: 'Run lässt sich nicht mehr abbrechen.',
      tone: 'warning',
    });
  });

  it('takes a cancel answer that arrives after the account changed, without its notice', async () => {
    let release: () => void = () => {};
    const { panel, bridge } = await setup();
    const cancel = bridge.cancelRun;
    bridge.cancelRun = async (...args) => {
      await new Promise<void>((done) => (release = done));
      return cancel(...args);
    };
    const pending = panel.actions.cancelRun(run(panel, 8401));
    panel.changeAccount('demo-work');
    expect(panel.actions.cancelling.size).toBe(0);
    release();
    await pending;
    expect(run(panel, 8401).status).toBe('completed');
    expect(texts(panel)).toEqual([]);
  });
});

describe('Actions and a refresh in flight', () => {
  it('a cancel answer frees the refresh button, so the next refresh runs', async () => {
    let finish: () => void = () => {};
    const { panel, bridge } = await setup();
    const read = bridge.refreshSnapshot;
    bridge.refreshSnapshot = async () => {
      await new Promise<void>((done) => (finish = done));
      return read();
    };
    const refreshing = panel.refresh();
    expect(panel.refreshing).toBe(true);
    await panel.actions.cancelRun(run(panel, 8401));
    expect(panel.refreshing).toBe(false);
    finish();
    // The older read lost to the cancel answer and leaves nothing behind.
    expect(await refreshing).toBeNull();
    expect(panel.refreshing).toBe(false);
    bridge.refreshSnapshot = read;
    expect(await panel.refresh()).not.toBeNull();
  });

  it('a refusal for the previous account stays out of the new view', async () => {
    let fail: (cause: Error) => void = () => {};
    const { panel } = await setup({
      cancelRun: () => new Promise((_, reject) => (fail = reject)),
      openRepository: () => new Promise((_, reject) => (fail = reject)),
    });
    const cancel = panel.actions.cancelRun(run(panel, 8401));
    panel.changeAccount('demo-work');
    fail(new Error('Abbrechen nicht erlaubt.'));
    await cancel;
    const open = panel.actions.openRepository('demo-extra');
    panel.changeAccount('demo-personal');
    fail(new Error('Repository nicht gefunden.'));
    await open;
    expect(texts(panel)).toEqual([]);
  });
});

describe('An answer after an account switch', () => {
  it('hides the repository, but shows no notice and no undo offer in the new view', async () => {
    const held = deferred<void>();
    const { panel, bridge } = await setup();
    const hide = bridge.setRepoHidden;
    bridge.setRepoHidden = async (...args) => {
      await held.promise;
      return hide(...args);
    };
    panel.changeAccount('demo-personal');
    const repo = panel.repos[0]!;
    const hiding = panel.actions.setHidden(repo, true);
    panel.changeAccount('demo-work');
    held.resolve();
    await hiding;
    expect(texts(panel)).toEqual([]);
    expect(panel.snapshot!.hiddenRepos).toHaveLength(1);
    expect(panel.actions.hiding.size).toBe(0);
  });

  it('removes the favorite, but shows no notice and no undo offer in the new view', async () => {
    const answer = deferred<Snapshot>();
    const { panel } = await setup({ deletePin: () => answer.promise });
    panel.changeAccount('demo-personal');
    const loaded = panel.snapshot!;
    const removal = panel.favorites.remove(loaded.pins[0]!.id);
    panel.changeAccount('demo-work');
    answer.resolve({ ...loaded, pins: [], revision: loaded.revision! + 1 });
    await removal;
    expect(texts(panel)).toEqual([]);
    expect(panel.snapshot!.pins).toEqual([]);
  });

  it('names what a refusal is about, as the new view shows neither', async () => {
    const refused = deferred<Snapshot>();
    const { panel } = await setup({
      setRepoHidden: () => refused.promise,
      deletePin: () => refused.promise,
    });
    panel.changeAccount('demo-personal');
    const changes = [
      panel.actions.setHidden(panel.repos[0]!, true),
      panel.favorites.remove(panel.snapshot!.pins[0]!.id),
    ];
    panel.changeAccount('demo-work');
    refused.reject(new Error('Nicht gespeichert.'));
    await Promise.all(changes);
    expect(texts(panel)).toEqual([
      'demo-dev/launch-kit-demo: Nicht gespeichert.',
      'Windows build: Nicht gespeichert.',
    ]);
    expect(panel.notices.items.every(({ action }) => !action)).toBe(true);
    expect(panel.error).toBe('');
  });

  it('loads the repository the search opened', async () => {
    const held = deferred<void>();
    const { panel, bridge } = await setup();
    const open = bridge.openRepository;
    bridge.openRepository = async (id) => {
      await held.promise;
      return open(id);
    };
    const repo = panel.snapshot!.repos.find((item) => !item.selected)!;
    const opening = panel.actions.openRepository(repo.id);
    panel.changeAccount('demo-work');
    held.resolve();
    await opening;
    expect(
      panel.snapshot!.repos.find((item) => item.id === repo.id)!.selected,
    ).toBe(true);
    expect(panel.expandedRepos.size).toBe(0);
  });
});

describe('Repositories from the search', () => {
  it('expands at once, loads the repository and keeps it open', async () => {
    const { panel } = await setup();
    const loading = panel.actions.openRepository('demo-extra');
    expect(panel.expandedRepos.has('demo-extra')).toBe(true);
    expect(panel.actions.opening.has('demo-extra')).toBe(true);
    await loading;
    expect(panel.actions.opening.size).toBe(0);
    expect(
      panel.snapshot!.repos.find((repo) => repo.id === 'demo-extra')?.selected,
    ).toBe(true);
    expect(panel.expandedRepos.has('demo-extra')).toBe(true);
  });

  it('collapses again and warns when loading fails', async () => {
    const { panel } = await setup({
      openRepository: async () => {
        throw new Error('Repository nicht gefunden.');
      },
    });
    await panel.actions.openRepository('demo-extra');
    expect(panel.expandedRepos.has('demo-extra')).toBe(false);
    expect(texts(panel)).toContain('Repository nicht gefunden.');
  });
});
