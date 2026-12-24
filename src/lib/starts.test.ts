import { describe, expect, it } from 'vitest';
import { createDemoBridge, type Bridge } from './demo';
import { Panel } from './panel.svelte';
import { startReasons } from './startReason';
import type { DispatchOutcome, DispatchRequest, Snapshot } from './types';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
const flush = () => new Promise((done) => setTimeout(done, 0));
const request: DispatchRequest = {
  accountId: 'demo-personal',
  repoId: 'demo-personal-kit',
  workflowId: 101,
  ref: 'main',
  inputs: { target: 'windows-x64', version: '0.1.0', dry_run: true },
  requestId: 'request-a',
};
const claim = {
  accountId: request.accountId,
  repoId: request.repoId,
  workflowId: request.workflowId,
  ref: request.ref,
  claimedAt: '2026-11-01T08:00:00Z',
};
/** Another target of the same workflow, so starts and claims do not collide. */
const other = { ...request, ref: 'develop', requestId: 'request-b' };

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

describe('Starts and running mutations', () => {
  it('a catch-up after a start never cancels a favorite removal in flight', async () => {
    const deletion = deferred<Snapshot>();
    const { panel } = await setup({
      deletePin: () => deletion.promise,
      dispatchWorkflow: async () => ({
        state: 'accepted',
        runId: 9001,
        message: 'Angenommen.',
      }),
    });
    const removal = panel.favorites.remove(panel.snapshot!.pins[0]!.id);
    await panel.starts.dispatch(other, { label: 'Checks' });
    const read = panel.snapshot!;
    const after = { ...read, pins: [], revision: read.revision! + 1 };
    deletion.resolve(after);
    await removal;
    expect(panel.snapshot).toBe(after);
    expect(texts(panel)).toContain('Favorit „Windows build“ entfernt.');
  });

  it('shows the started run although a change running meanwhile fails', async () => {
    let refuse!: (cause: unknown) => void;
    const { panel } = await setup({
      deletePin: () => new Promise((_, fail) => (refuse = fail)),
    });
    const removal = panel.favorites.remove(panel.snapshot!.pins[0]!.id);
    await panel.starts.dispatch(other, { label: 'Checks' });
    refuse(new Error('Speichern fehlgeschlagen.'));
    await removal;
    expect(panel.snapshot!.runs.map((run) => run.id)).toContain(9001);
  });

  it('shows the newer claim of a refused release although a change running meanwhile fails', async () => {
    const newer = { ...claim, claimedAt: '2026-11-01T09:00:00Z' };
    let refuse!: (cause: unknown) => void;
    const { panel, bridge, push } = await setup({
      deletePin: () => new Promise((_, fail) => (refuse = fail)),
      releaseUncertainStart: async () => {
        throw new Error('Neuere Startsperre.');
      },
    });
    push({ ...panel.snapshot!, uncertainStarts: [claim] });
    const base = panel.snapshot!;
    bridge.refreshSnapshot = async () => ({
      ...base,
      uncertainStarts: [newer],
    });
    const removal = panel.favorites.remove(base.pins[0]!.id);
    await expect(panel.starts.release(claim)).rejects.toThrow(
      'Neuere Startsperre.',
    );
    refuse(new Error('Speichern fehlgeschlagen.'));
    await removal;
    await flush();
    expect(panel.starts.claimFor(request)).toEqual(newer);
  });

  it('a release never cancels a favorite removal in flight', async () => {
    const deletion = deferred<Snapshot>();
    const { panel, push } = await setup({
      deletePin: () => deletion.promise,
      releaseUncertainStart: async () => ({
        ...panel.snapshot!,
        uncertainStarts: [],
      }),
    });
    push({ ...panel.snapshot!, uncertainStarts: [claim] });
    const loaded = panel.snapshot!;
    const removal = panel.favorites.remove(loaded.pins[0]!.id);
    await panel.starts.release(claim);
    deletion.resolve({ ...loaded, pins: [], uncertainStarts: [] });
    await removal;
    expect(panel.snapshot!.pins).toEqual([]);
    expect(texts(panel)).toContain('Favorit „Windows build“ entfernt.');
  });

  it('refreshes the snapshot after a refused release, so a retry sees the newer claim', async () => {
    const newer = { ...claim, claimedAt: '2026-11-01T09:00:00Z' };
    const { panel, bridge, push } = await setup({
      releaseUncertainStart: async () => {
        throw new Error('Neuere Startsperre.');
      },
    });
    push({ ...panel.snapshot!, uncertainStarts: [claim] });
    const base = panel.snapshot!;
    bridge.refreshSnapshot = async () => ({
      ...base,
      uncertainStarts: [newer],
    });
    await expect(panel.starts.release(claim)).rejects.toThrow(
      'Neuere Startsperre.',
    );
    await flush();
    expect(panel.starts.claimFor(request)).toEqual(newer);
    expect(panel.starts.isReleasing(request)).toBe(false);
  });
});

describe('Starts local guard', () => {
  it('reads the snapshot after a rejected or failed start too', async () => {
    let reads = 0;
    let fail = false;
    const { panel, bridge } = await setup({
      dispatchWorkflow: async () => {
        if (fail) throw new Error('Verbindung unterbrochen.');
        return { state: 'rejected', message: 'Nein.' };
      },
    });
    const base = panel.snapshot!;
    // The service kept the claim it could not remove.
    bridge.snapshot = async () => (
      reads++,
      { ...base, uncertainStarts: [claim] }
    );
    await panel.starts.dispatch(request, { label: 'A' });
    expect(reads).toBe(1);
    expect(panel.starts.isQuarantined(request)).toBe(true);
    fail = true;
    await panel.starts.dispatch(other, { label: 'B' });
    expect(reads).toBe(2);
  });

  it('a thrown start locks its target like an uncertain one until it is released', async () => {
    const { panel, bridge } = await setup({
      dispatchWorkflow: async () => {
        throw new Error('Verbindung unterbrochen.');
      },
    });
    const read = deferred<Snapshot>();
    bridge.snapshot = () => read.promise;
    const started = panel.starts.dispatch(request, { label: 'A' });
    await flush();
    // The catch-up read is still pending: the target must not look free.
    expect(panel.starts.isRunning(request)).toBe(false);
    expect(panel.starts.isQuarantined(request)).toBe(true);
    read.resolve(panel.snapshot!);
    await started;
    expect(texts(panel)).toEqual([
      'launch-kit-demo · A: Verbindung unterbrochen.',
    ]);
    expect(panel.starts.isQuarantined(request)).toBe(true);
    // The service may never have persisted it; the same confirmation releases it.
    const held = panel.starts.claimFor(request);
    expect(held).toEqual({ ...claim, claimedAt: null });
    await panel.starts.release(held!);
    expect(panel.starts.isQuarantined(request)).toBe(false);
  });

  it('drops a refusal the next start of its target has overtaken, never an uncertain one', async () => {
    const first: { state: 'rejected' | 'uncertain'; message: string }[] = [
      { state: 'rejected', message: 'Nein.' },
      { state: 'uncertain', message: 'Unterbrochen.' },
    ];
    for (const outcome of first) {
      const answers: DispatchOutcome[] = [
        outcome,
        { state: 'accepted', runId: 9001, message: 'Angenommen.' },
      ];
      const { panel, bridge } = await setup({
        dispatchWorkflow: async () => answers.shift()!,
        releaseUncertainStart: async () => panel.snapshot!,
      });
      const read = deferred<Snapshot>();
      const { snapshot } = bridge;
      bridge.snapshot = () => read.promise;
      const old = panel.starts.dispatch(request, { label: 'Alt' });
      await flush();
      bridge.snapshot = snapshot;
      if (outcome.state === 'uncertain')
        await panel.starts.release(panel.starts.claimFor(request)!);
      await panel.starts.dispatch(request, { label: 'Neu' });
      expect(texts(panel)).toEqual(['launch-kit-demo · Neu: Angenommen.']);
      read.resolve(panel.snapshot!);
      await old;
      expect(texts(panel)).toEqual([
        outcome.state === 'rejected'
          ? 'launch-kit-demo · Neu: Angenommen.'
          : 'launch-kit-demo · Alt: Unterbrochen.',
      ]);
    }
  });

  it('an accepted start leaves the notice of a newer one of its target alone', async () => {
    for (const inDialog of [false, true]) {
      let runId = 9000;
      const { panel, bridge } = await setup({
        dispatchWorkflow: async () => ({
          state: 'accepted',
          runId: ++runId,
          message: 'Angenommen.',
        }),
      });
      const read = deferred<Snapshot>();
      const { snapshot } = bridge;
      bridge.snapshot = () => read.promise;
      const owner = () => inDialog;
      const old = panel.starts.dispatch(request, { label: 'Alt', owner });
      await flush();
      bridge.snapshot = snapshot;
      await panel.starts.dispatch(request, { label: 'Neu' });
      read.resolve(panel.snapshot!);
      // A dialog that still waits for its own start gets it.
      expect(await old).toEqual(
        inDialog ? { outcome: expect.objectContaining({ runId: 9001 }) } : null,
      );
      expect(texts(panel)).toEqual(['launch-kit-demo · Neu: Angenommen.']);
    }
  });

  it('drops a session lock once its account is gone, also after a reconnect', async () => {
    const { panel, push } = await setup({
      dispatchWorkflow: async () => ({
        state: 'uncertain',
        message: 'Unterbrochen.',
      }),
    });
    await panel.starts.dispatch(request, { label: 'A' });
    const connected = panel.snapshot!;
    expect(panel.starts.isQuarantined(request)).toBe(true);
    // Another account leaving keeps the lock.
    push({
      ...connected,
      accounts: connected.accounts.filter((item) => item.id !== 'demo-work'),
    });
    expect(panel.starts.isQuarantined(request)).toBe(true);
    push({
      ...connected,
      accounts: connected.accounts.filter(
        (item) => item.id !== request.accountId,
      ),
    });
    expect(panel.starts.isQuarantined(request)).toBe(false);
    push(connected);
    expect(panel.starts.isQuarantined(request)).toBe(false);
  });

  it('never sends a start for a locked target, whatever the caller checked', async () => {
    let dispatched = 0;
    const { panel, push } = await setup({
      dispatchWorkflow: async () => {
        dispatched++;
        return { state: 'accepted', runId: 9001, message: 'Angenommen.' };
      },
    });
    push({ ...panel.snapshot!, uncertainStarts: [claim] });
    expect(await panel.starts.dispatch(request, { owner: () => true })).toEqual(
      { error: startReasons().uncertain },
    );
    await panel.starts.dispatch(request, { label: 'Vorlage' });
    expect(texts(panel)).toEqual([
      `launch-kit-demo · Vorlage: ${startReasons().uncertain}`,
    ]);
    expect(dispatched).toBe(0);
  });
});
