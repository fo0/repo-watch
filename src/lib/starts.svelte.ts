import type { Bridge } from './demo';
import { errorMessage } from './format';
import { rememberRef } from './lastRefs';
import { targetKey, validateDispatch } from './model';
import type { Panel } from './panel.svelte';
import { startNotice } from './startNotice';
import { sameFavorites, startQuestion } from './startQuestion';
import {
  startReasons,
  startGate,
  targetCauses,
  type StartControl,
  type StartGate,
} from './startReason';
import type {
  DispatchOutcome,
  DispatchRequest,
  DispatchTarget,
  Pin,
  Snapshot,
  UncertainStart,
} from './types';

export type StartResult = { outcome: DispatchOutcome } | { error: string };
/** The last result of one target; `seq` identifies the start that produced it. */
export interface SettledStart {
  seq: number;
  result: StartResult;
}
export interface StartOptions {
  /** Names the start in the banner, e.g. a template label. */
  label?: string;
  /** Whether the starting dialog still wants the result; if not, the banner shows it. */
  owner?: () => boolean;
  /** Sends the start that answers this one's question; by default the banner does. */
  answer?: (request: DispatchRequest) => void;
}

/**
 * Workflow starts, tracked per target and independent of any dialog: closing
 * the start dialog neither drops the result nor frees a target that is still
 * starting. An uncertain outcome quarantines its target until the user
 * releases it explicitly; nothing here retries or releases on its own.
 */
export class Starts {
  /** This session's starts with an unknown outcome, by target key. */
  #session = $state.raw(new Map<string, DispatchTarget>());
  /**
   * Every locked target: persisted claims from the snapshot, which survive a
   * restart, plus this session's own uncertain outcomes. Never re-sent.
   */
  claims = $derived.by(() => {
    const all = new Map(this.#session);
    for (const start of this.#panel.snapshot?.uncertainStarts ?? [])
      all.set(targetKey(start), start);
    return all;
  });
  /** Claims whose release is in flight, by target key. */
  releasing = $state.raw(new Set<string>());
  /** Starts in flight: target key → sequence number of the start. */
  running = $state.raw(new Map<string, number>());
  /**
   * Last settled result per target key. A dialog that watched a start shows
   * it, even when another dialog or a favorite's direct start owned it.
   */
  settled = $state.raw(new Map<string, SettledStart>());
  any = $derived(this.running.size > 0);
  #panel: Panel;
  #bridge: Bridge;
  #seq = 0;

  constructor(panel: Panel, bridge: Bridge) {
    this.#panel = panel;
    this.#bridge = bridge;
  }

  isQuarantined = (target: DispatchTarget) =>
    this.claims.has(targetKey(target));
  /**
   * The claim a release confirms: the persisted one as reported, else the
   * session's own lock without a time (a thrown start, maybe never persisted;
   * the service refuses it while a newer claim exists).
   */
  claimFor = (target: DispatchTarget): UncertainStart | undefined => {
    const key = targetKey(target);
    const persisted = this.#panel.snapshot?.uncertainStarts?.find(
      (start) => targetKey(start) === key,
    );
    const own = this.#session.get(key);
    return persisted ?? (own && { ...own, claimedAt: null });
  };
  /** Locked refs of one repository or workflow, for the rows' warning markers. */
  uncertainRefs = (scope: {
    accountId: string;
    repoId: string;
    workflowId?: number;
  }) =>
    [...this.claims.values()]
      .filter(
        (claim) =>
          claim.accountId === scope.accountId &&
          claim.repoId === scope.repoId &&
          (scope.workflowId === undefined ||
            claim.workflowId === scope.workflowId),
      )
      .map((claim) => claim.ref);
  /** What a target's controls may do, by the one rule of `startGate`. */
  gate = (target: DispatchTarget, control: StartControl = 'workflow') =>
    startGate(
      {
        ...targetCauses(this.#panel.snapshot, target),
        running: this.isRunning(target),
        uncertain: this.isQuarantined(target),
        busy: this.#panel.pinsBusy,
      },
      control,
    );
  /** Every favorite starts at once, so the uncertain lock refuses it too. */
  favoriteGate = (pin: Pin): StartGate => this.gate(pin, 'favorite');
  isReleasing = (target: DispatchTarget) =>
    this.releasing.has(targetKey(target));
  isRunning = (target: DispatchTarget) => this.running.has(targetKey(target));
  /** Sequence number of the start running for this target, if any. */
  runningSeq = (target: DispatchTarget) => this.running.get(targetKey(target));
  settledFor = (target: DispatchTarget) => this.settled.get(targetKey(target));

  /** Demo reset only: the demo bridge drops its claims at the same time. */
  clearQuarantine() {
    this.#session = new Map();
  }

  /**
   * Drops session locks and what notices still offer for accounts a snapshot
   * no longer lists, as the service deletes a disconnected account's claims (its
   * confirmation warns); a reconnect must not bring back a lock nothing can
   * release.
   */
  retain(snapshot: Snapshot) {
    const ids = new Set(snapshot.accounts.map((account) => account.id));
    const kept = [...this.#session].filter(([, target]) =>
      ids.has(target.accountId),
    );
    if (kept.length !== this.#session.size) this.#session = new Map(kept);
    for (const { key, accountId, action } of this.#panel.notices.items)
      if (action && accountId && !ids.has(accountId))
        this.#panel.notices.clear(key);
  }

  /**
   * Releases exactly this claim after the user checked the runs on GitHub. An
   * untimed session lock never releases a timed claim the service still holds:
   * that refusal keeps the lock and refreshes. Never dispatches.
   */
  async release(start: UncertainStart) {
    const panel = this.#panel;
    const key = targetKey(start);
    if (this.releasing.has(key)) return;
    this.releasing = new Set([...this.releasing, key]);
    try {
      const value = await this.#bridge.releaseUncertainStart(start);
      const session = new Map(this.#session);
      session.delete(key);
      this.#session = session;
      // An older read in flight has nothing left to report.
      panel.viewEpoch.invalidate();
      panel.refreshing = false;
      panel.accept(value);
      panel.notices.clear(key);
    } catch (cause) {
      // A refusal (e.g. a newer claim) means the snapshot is outdated: show
      // the current claim, so a retry does not fail the same way.
      void panel.refresh();
      throw cause;
    } finally {
      const rest = new Set(this.releasing);
      rest.delete(key);
      this.releasing = rest;
    }
  }

  /**
   * Starts a workflow once per target. The result goes to `owner` while it
   * still wants it and to the panel banner otherwise; resolves to null then.
   */
  async dispatch(
    payload: DispatchRequest,
    options: StartOptions = {},
  ): Promise<StartResult | null> {
    const panel = this.#panel;
    const key = targetKey(payload);
    if (!panel.snapshot || this.running.has(key)) return null;
    // A locked target is never sent again, whatever the caller checked.
    if (this.claims.has(key))
      return this.#settle(
        { error: startReasons().uncertain },
        payload,
        options,
      );
    const invalid = validateDispatch(panel.snapshot, payload);
    if (invalid) return this.#settle({ error: invalid }, payload, options);
    const same = sameFavorites(panel.snapshot, payload);
    const seq = ++this.#seq;
    this.running = new Map(this.running).set(key, seq);
    panel.error = '';
    // Only this target's earlier result goes; other starts keep their banner.
    panel.notices.clear(key);
    let result: StartResult;
    try {
      const outcome = await this.#bridge.dispatchWorkflow(payload);
      if (outcome.state === 'uncertain') this.#lock(payload);
      result = { outcome };
    } catch (cause) {
      // A thrown call is uncertain from the panel's view: the service may
      // have persisted the claim and sent the request before the answer was
      // lost, e.g. to a crashed task or a broken IPC channel. Locked like an
      // uncertain outcome, the target never turns startable while the
      // catch-up read is pending, and only an explicit release frees it.
      this.#lock(payload);
      result = { error: errorMessage(cause) };
    }
    // Outside the try: recording the ref never turns an accepted start
    // uncertain. The start dialog preselects it for the workflow next time.
    if ('outcome' in result && result.outcome.state === 'accepted')
      rememberRef(payload);
    // Record the result before freeing the target, so a watching dialog
    // never sees a free target without its result.
    this.settled = new Map(this.settled).set(key, { seq, result });
    const rest = new Map(this.running);
    rest.delete(key);
    this.running = rest;
    // The snapshot then shows the new run or the persisted claim; even a
    // rejected or failed start can leave a claim the service could not remove.
    if (!this.any) await this.#catchUp();
    // The target was started again meanwhile: that start reports for it, at
    // once if this one was refused, else as soon as it settled too. A dialog
    // still gets its accepted start; an uncertain one is always shown.
    const state = 'outcome' in result ? result.outcome.state : 'uncertain';
    const newer = this.settled.get(key)?.seq !== seq;
    if (state === 'rejected' && (newer || this.running.has(key))) return null;
    if (state === 'accepted' && newer && !options.owner?.()) return null;
    return this.#settle(result, payload, options, same);
  }

  #connected = (accountId: string) =>
    !!this.#panel.snapshot?.accounts.some((item) => item.id === accountId);

  /** Quarantines a target whose start has an unknown outcome. */
  #lock({ accountId, repoId, workflowId, ref }: DispatchTarget) {
    // An account removed meanwhile took its claims along (see `retain`).
    if (!this.#connected(accountId)) return;
    this.#session = new Map(this.#session).set(
      targetKey({ accountId, repoId, workflowId, ref }),
      { accountId, repoId, workflowId, ref },
    );
  }

  /**
   * One snapshot once the last running start settled: a start that begins
   * later must not discard the run of one that was accepted earlier.
   */
  async #catchUp() {
    const panel = this.#panel;
    // An older read in flight has nothing left to report.
    panel.viewEpoch.invalidate();
    panel.refreshing = false;
    try {
      panel.accept(await this.#bridge.snapshot());
    } catch {
      /* The next pushed snapshot shows the new run. */
    }
  }

  #settle(
    result: StartResult,
    payload: DispatchRequest,
    options: StartOptions,
    same?: ReturnType<typeof sameFavorites>,
  ): StartResult | null {
    if (options.owner?.()) return result;
    const panel = this.#panel;
    const leaveOut = ('outcome' in result && result.outcome.leftOut) || [];
    const asks = !!same && leaveOut.length > 0;
    // Its account left while the answer was read.
    if (asks && !this.#connected(payload.accountId)) return null;
    panel.notices.show({
      key: targetKey(payload),
      ...startNotice(panel.snapshot, payload, options.label, result),
      ...(asks && {
        action: startQuestion(panel, leaveOut, payload, options, same),
      }),
    });
    return null;
  }
}
