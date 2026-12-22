import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemoBridge, type Bridge } from './demo';
import { RESTART_COOLDOWN } from './favorites.svelte';
import { lastRef } from './lastRefs';
import { Panel } from './panel.svelte';
import { startReasons } from './startReason';
import type { DispatchOutcome, DispatchRequest, Snapshot } from './types';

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
  '„develop“ kennt diese Eingabe nicht: dry_run. Es wurde nichts gestartet.';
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
      text: `Desktop build: ${message}`,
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
      { text: 'Desktop build: Angenommen.', tone: 'subtle' },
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
    expect(panel.notices.items).toMatchObject([{ text: 'A: Angenommen.' }]);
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

  it('starts a favorite under its name and lets it cool down again', async () => {
    let now = 1_000_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { panel, sent, notice } = await setup();
    const pin = panel.snapshot!.pins[0]!;
    panel.favorites.launch(pin);
    await flush();
    expect(notice()!.text).toBe(`${pin.label}: ${message}`);
    now += RESTART_COOLDOWN;
    notice()!.action!.run();
    await flush();
    expect(notice()!.text).toBe(`${pin.label}: Angenommen.`);
    // A late second press on the favorite itself does not start it again.
    panel.favorites.launch(pin);
    await flush();
    expect(sent).toHaveLength(2);
    expect(sent[1]!.leaveOut).toEqual(['dry_run']);
  });
});
