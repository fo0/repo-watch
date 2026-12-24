import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemoBridge, type Bridge } from './demo';
import { RESTART_COOLDOWN } from './favorites.svelte';
import { lastRef } from './lastRefs';
import { targetKey } from './model';
import { Panel } from './panel.svelte';
import { startReasons } from './startReason';
import type { DispatchOutcome, DispatchRequest, Repo, Snapshot } from './types';

const flush = () => new Promise((done) => setTimeout(done, 0));
const request: DispatchRequest = {
  accountId: 'demo-personal',
  repoId: 'demo-personal-kit',
  workflowId: 101,
  ref: 'develop',
  inputs: { target: 'windows-x64', version: '0.1.0', dry_run: true },
  requestId: 'request-a',
};
const message =
  '„develop“ kennt diese Eingabe nicht: „Dry run“. Es wurde nichts gestartet.';
const accepted: DispatchOutcome = {
  state: 'accepted',
  runId: 9001,
  message: 'Angenommen.',
};

/**
 * A panel whose service asks before it leaves `missing` out, as
 * `ask_to_leave_out` does; every start it gets is recorded.
 */
async function setup(missing = ['dry_run']) {
  const sent: DispatchRequest[] = [];
  const state = { missing };
  const bridge: Bridge = {
    ...createDemoBridge(undefined, 0),
    dispatchWorkflow: async (payload) => {
      sent.push(payload);
      return state.missing.every((name) => payload.leaveOut?.includes(name))
        ? accepted
        : { state: 'rejected', message, leftOut: state.missing };
    },
  };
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
  return {
    panel,
    bridge,
    sent,
    state,
    push: (value: Snapshot) => push(value),
    notice: () => panel.notices.items[0],
  };
}
const without = (snapshot: Snapshot, accountId: string): Snapshot => ({
  ...snapshot,
  accounts: snapshot.accounts.filter((item) => item.id !== accountId),
});

describe('A start that asks to leave inputs out', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('offers to start without them; one press sends one new start', async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
    const { panel, sent, notice } = await setup();
    // A dialog that closed before the answer.
    await panel.starts.dispatch(request, { owner: () => false });
    const asked = notice()!;
    expect(asked).toMatchObject({
      // Every workflow is called „Release“: the repository tells them apart.
      text: `launch-kit-demo · Desktop build: ${message}`,
      tone: 'warning',
      action: { label: 'Ohne diese Eingabe starten' },
    });
    expect(panel.starts.isQuarantined(request)).toBe(false);
    // Nothing started, so the dialog does not preselect the ref next time.
    expect(lastRef(request)).toBeUndefined();

    asked.action!.run();
    asked.action!.run();
    expect(notice()).toBeUndefined();
    await flush();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({
      ...request,
      leaveOut: ['dry_run'],
      requestId: expect.any(String),
    });
    expect(sent[1]!.requestId).not.toBe(request.requestId);
    expect(panel.notices.items).toMatchObject([
      { text: 'launch-kit-demo · Desktop build: Angenommen.', tone: 'subtle' },
    ]);
    expect(lastRef(request)).toBe('develop');
  });

  it('asks again when the ref lacks another input by then', async () => {
    const { panel, sent, state, notice } = await setup();
    await panel.starts.dispatch(request, { label: 'A' });
    state.missing = ['dry_run', 'version'];
    notice()!.action!.run();
    await flush();
    expect(notice()!.action!.label).toBe('Ohne diese Eingaben starten');
    notice()!.action!.run();
    await flush();
    expect(sent.map((start) => start.leaveOut)).toEqual([
      undefined,
      ['dry_run'],
      ['dry_run', 'version'],
    ]);
    expect(panel.notices.items).toMatchObject([
      { text: 'launch-kit-demo · A: Angenommen.' },
    ]);
  });

  it('waits with its reason while the target cannot start', async () => {
    const { panel, sent, push, notice } = await setup();
    await panel.starts.dispatch(request, { label: 'A' });
    const online = panel.snapshot!;
    const { accountId, repoId, workflowId, ref } = request;
    const claim = { accountId, repoId, workflowId, ref, claimedAt: null };
    const causes: [Partial<Snapshot>, string][] = [
      [{ connectivity: 'offline', accountStates: [] }, startReasons().offline],
      [{ uncertainStarts: [claim] }, startReasons().uncertain],
    ];
    for (const [blocked, reason] of causes) {
      push({ ...online, ...blocked });
      expect(notice()!.action!.off!()).toBe(reason);
      notice()!.action!.run();
      await flush();
      expect(sent).toHaveLength(1);
    }
    push(online);
    expect(notice()!.action!.off!()).toBeNull();
  });

  it('goes with its account and when its target starts otherwise', async () => {
    const { panel, bridge, sent, push, notice } = await setup();
    await panel.starts.dispatch(request, { label: 'A' });
    const connected = panel.snapshot!;
    push(without(connected, 'demo-work'));
    expect(notice()).toBeDefined();
    push(without(connected, request.accountId));
    expect(notice()).toBeUndefined();
    push(connected);
    expect(notice()).toBeUndefined();

    // The account goes while the answer is still read.
    const read = bridge.snapshot;
    bridge.snapshot = async () => without(connected, request.accountId);
    await panel.starts.dispatch(request, { label: 'A' });
    expect(notice()).toBeUndefined();
    bridge.snapshot = read;
    push(connected);

    // Another start of the target begins before the question shows.
    const first = panel.starts.dispatch(request, { label: 'A' });
    await vi.waitUntil(() => sent.length === 3);
    await vi.waitUntil(() => !panel.starts.isRunning(request));
    const second = panel.starts.dispatch(
      { ...request, leaveOut: ['dry_run'], requestId: 'request-b' },
      { owner: () => true },
    );
    await first;
    expect(notice()).toBeUndefined();
    expect(await second).toEqual({ outcome: accepted });
    expect(notice()).toBeUndefined();
  });

  it('offers no start once its favorite is saved, removed or restored', async () => {
    const { panel, sent, push } = await setup();
    const pin = panel.snapshot!.pins[0]!;
    const edited = { ...pin, inputs: { ...pin.inputs, version: '2.0.0' } };
    const question = (ref = pin.ref) =>
      panel.notices.get(targetKey({ ...pin, ref }));
    const ask = (ref = pin.ref) =>
      panel.starts.dispatch({ ...pin, ref, requestId: crypto.randomUUID() });
    const changes: [string, () => unknown][] = [
      ['saved', () => panel.saveTemplate(edited)],
      ['removed', () => panel.favorites.remove(pin.id)],
      ['restored', () => panel.saveTemplate(pin)],
      ['moved', () => panel.saveTemplate({ ...pin, ref: 'develop' })],
      ['pushed', () => push({ ...panel.snapshot!, pins: [edited] })],
    ];
    // The question of another ref has nothing to do with this favorite.
    await ask('v0.1.0');
    for (const [change, apply] of changes) {
      await ask();
      const asked = question()!;
      expect(asked.action!.off!(), change).toBeNull();
      sent.length = 0;
      await apply();
      // Still says that nothing was started, but its request holds old values.
      expect(question(), change).toBe(asked);
      expect(asked.action!.off!(), change).toBe(
        'Favoriten dieses Workflows haben sich inzwischen geändert.',
      );
      asked.action!.run();
      await flush();
      expect(sent, change).toEqual([]);
    }
    expect(question('v0.1.0')!.action!.off!()).toBeNull();
  });

  it('waits while its favorite is being saved', async () => {
    const { panel, bridge, sent, notice } = await setup();
    const pin = panel.snapshot!.pins[0]!;
    panel.favorites.launch(pin);
    await flush();
    const asked = notice()!;
    const save = bridge.savePin;
    let answer = () => {};
    bridge.savePin = async (saved) => {
      await new Promise<void>((done) => (answer = done));
      return save(saved);
    };
    const saving = panel.saveTemplate({ ...pin, ref: 'develop' });
    expect(asked.action!.off!()).toBe('Favorit wird gespeichert …');
    asked.action!.run();
    await flush();
    expect(sent).toHaveLength(1);
    answer();
    await saving;
    expect(asked.action!.off!()).toContain('inzwischen geändert');
  });

  it('says that nothing was started also for a favorite that changed meanwhile', async () => {
    const { panel, bridge, notice } = await setup();
    const pin = panel.snapshot!.pins[0]!;
    const read = bridge.snapshot;
    bridge.snapshot = async () => ({ ...(await read()), pins: [] });
    panel.favorites.launch(pin);
    await flush();
    expect(panel.starts.settledFor(pin)?.result).toMatchObject({
      outcome: { leftOut: ['dry_run'] },
    });
    expect(notice()!.text).toContain('Es wurde nichts gestartet.');
    expect(notice()!.action!.off!()).toContain('inzwischen geändert');
  });

  it('names the owner where a fork is called like its original', async () => {
    const { panel, bridge, notice } = await setup();
    const snapshot = panel.snapshot!;
    const repo = snapshot.repos.find((item) => item.id === request.repoId)!;
    const fork = { ...repo, id: 'fork', owner: 'someone-else' };
    const named = async (other: Repo) => {
      const repos = [...snapshot.repos, other];
      bridge.snapshot = async () => ({ ...snapshot, repos });
      await panel.starts.dispatch(request, { label: 'A' });
      return notice()!.text;
    };
    expect(await named(fork)).toBe(`demo-dev/launch-kit-demo · A: ${message}`);
    // Another account's repositories are never listed next to it.
    expect(await named({ ...fork, accountId: 'demo-work' })).toBe(
      `launch-kit-demo · A: ${message}`,
    );
  });

  it('offers no start once its repository left the tray', async () => {
    const { panel, sent, push, notice } = await setup();
    await panel.starts.dispatch(request, { label: 'A' });
    const { repos } = panel.snapshot!;
    push({
      ...panel.snapshot!,
      repos: repos.map((repo) => ({ ...repo, selected: false })),
    });
    expect(notice()!.action!.off!()).toBe('Repository nicht im Tray.');
    notice()!.action!.run();
    await flush();
    expect(sent).toHaveLength(1);
    expect(panel.notices.items).toHaveLength(1);
  });

  it('starts a favorite under its name and lets it cool down again', async () => {
    let now = 1_000_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { panel, sent, notice } = await setup();
    const pin = panel.snapshot!.pins[0]!;
    panel.favorites.launch(pin);
    await flush();
    expect(notice()!.text).toBe(`launch-kit-demo · ${pin.label}: ${message}`);
    now += RESTART_COOLDOWN;
    notice()!.action!.run();
    await flush();
    expect(notice()!.text).toBe(`launch-kit-demo · ${pin.label}: Angenommen.`);
    // A late second press on the favorite itself does not start it again.
    panel.favorites.launch(pin);
    await flush();
    expect(sent).toHaveLength(2);
    expect(sent[1]!.leaveOut).toEqual(['dry_run']);
  });
});
