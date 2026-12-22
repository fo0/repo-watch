// Cancelling open runs, loading repositories the search found, hiding
// repositories from the lists and choosing the owners an account watches.
import { tick } from 'svelte';
import type { NoticeTone } from './StatusBanners.svelte';
import type { Bridge } from './demo';
import { UNDO_TIMEOUT } from './favorites.svelte';
import { focusLost, hasDom, landing } from './focus';
import { errorMessage } from './format';
import { hiddenKey } from './hiddenRepos';
import { m } from './i18n/index.svelte';
import type { RequestEpoch } from './model';
import type { Notices } from './notices.svelte';
import { isActive, runStart } from './runs';
import type { HiddenRepo, Repo, Run, Snapshot } from './types';

type ActionPort = Pick<
  Bridge,
  'cancelRun' | 'openRepository' | 'setRepoHidden' | 'setOwnerFilter'
>;
/** The notice of one hidden repository and its „Rückgängig“. */
const hideNotice = (accountId: string, repoId: string) =>
  `hide:${hiddenKey(accountId, repoId)}`;
/** The toggle of the row after (else before) a repository's row, by its id. */
function neighbourRow(repoId: string) {
  const row = document.querySelector(`[data-repo-id="${CSS.escape(repoId)}"]`);
  return (
    [row?.nextElementSibling, row?.previousElementSibling]
      .map((item) => item?.getAttribute('data-repo-id'))
      .find(Boolean) ?? null
  );
}
const rowToggle = (repoId: string | null) =>
  repoId
    ? document.querySelector<HTMLElement>(
        `[data-repo-id="${CSS.escape(repoId)}"] .repository-toggle`,
      )
    : null;

/** The panel state these actions read and change. */
export interface ActionHost {
  readonly snapshot: Snapshot | null;
  readonly viewEpoch: RequestEpoch;
  readonly expandedRepos: Set<string>;
  refreshing: boolean;
  accept(value: Snapshot): void;
  toggleRepo(repoId: string): void;
  showNotice(text: string, tone?: NoticeTone): void;
  readonly notices: Notices;
}

/**
 * Run cancellation and on-demand repositories. A cancel request is sent once;
 * the run stays „wird abgebrochen“ until a snapshot reports it closed, since
 * GitHub's acceptance is not the run's end. A changed account clears the sets
 * below (`clear`): the snapshot of a request issued before still counts, but
 * its notices belong to the view that is gone.
 */
export class Actions {
  /** Runs with an accepted or pending cancel request. */
  cancelling = $state.raw(new Set<number>());
  /** The accepted ones of these, by run id, until `settle` drops them. */
  #accepted = new Map<number, Run>();
  /** Repositories whose workflows are loading. */
  opening = $state.raw(new Set<string>());
  /** Repositories whose hide or show request is running. */
  hiding = $state.raw(new Set<string>());
  /** Notice keys that still offer „Rückgängig“ for a hidden repository. */
  #undo = new Set<string>();
  #host: ActionHost;
  #bridge: ActionPort;

  constructor(host: ActionHost, bridge: ActionPort) {
    this.#host = host;
    this.#bridge = bridge;
  }

  /**
   * A request is still unanswered. An accepted cancel is not: GitHub has it,
   * and its run may stay open here for good once its account is out of reach.
   */
  get operating() {
    return (
      this.cancelling.size > this.#accepted.size ||
      this.opening.size > 0 ||
      this.hiding.size > 0
    );
  }

  /** The run's cancel request is pending or accepted and it is still open. */
  isCancelling = (run: Run) => isActive(run) && this.cancelling.has(run.id);

  cancelRun = async (run: Run) => {
    if (this.cancelling.has(run.id) || !isActive(run)) return;
    this.cancelling = new Set(this.cancelling).add(run.id);
    this.#supersedeReads();
    const current = () => this.cancelling.has(run.id);
    try {
      this.#host.accept(await this.#bridge.cancelRun(run.repoId, run.id));
      if (!current()) return;
      this.#accepted.set(run.id, run);
      this.settle();
      this.#host.showNotice(m().actions.cancelRequested(run.id));
    } catch (cause) {
      if (!current()) return;
      this.#drop('cancelling', run.id);
      this.#host.showNotice(errorMessage(cause), 'warning');
    }
  };

  /**
   * Drops accepted cancel requests whose run the panel's snapshot shows closed,
   * no longer lists or shows in a later attempt; called for every snapshot it
   * takes. A re-run opens the same run again, and that attempt was never asked
   * to stop.
   */
  settle() {
    for (const [id, cancelled] of this.#accepted) {
      const listed = this.#host.snapshot?.runs.find(
        (run) => run.id === id && run.repoId === cancelled.repoId,
      );
      const same = listed && runStart(listed) === runStart(cancelled);
      if (same && isActive(listed)) continue;
      this.#accepted.delete(id);
      this.#drop('cancelling', id);
    }
  }

  /** Expands the repository at once and loads its workflows into it. */
  openRepository = async (repoId: string) => {
    if (this.opening.has(repoId)) return;
    this.opening = new Set(this.opening).add(repoId);
    if (!this.#host.expandedRepos.has(repoId)) this.#host.toggleRepo(repoId);
    this.#supersedeReads();
    try {
      this.#host.accept(await this.#bridge.openRepository(repoId));
    } catch (cause) {
      if (!this.opening.has(repoId)) return;
      if (this.#host.expandedRepos.has(repoId)) this.#host.toggleRepo(repoId);
      this.#host.showNotice(errorMessage(cause), 'warning');
    } finally {
      this.#drop('opening', repoId);
    }
  };

  /**
   * Hides a repository from the lists at once and offers „Rückgängig“, or
   * shows a hidden one again (its menu in a search). Focus in the vanished
   * row moves to the next row, else to the page's landing.
   */
  setHidden = async (repo: Repo, hidden: boolean) => {
    if (this.hiding.has(repo.id)) return;
    this.hiding = new Set(this.hiding).add(repo.id);
    const key = hideNotice(repo.accountId, repo.id);
    const next = hasDom() ? neighbourRow(repo.id) : null;
    const current = () => this.hiding.has(repo.id);
    this.#supersedeReads();
    try {
      const value = await this.#bridge.setRepoHidden(
        repo.accountId,
        repo.id,
        hidden,
      );
      this.#host.accept(value);
      if (!current()) return;
      this.#forget(key);
      if (!hidden)
        return this.#host.showNotice(m().actions.repoShown(repo.name));
      this.#undo.add(key);
      this.#host.notices.show({
        key,
        text: m().actions.repoHidden(repo.name),
        tone: 'subtle',
        timeout: UNDO_TIMEOUT,
        action: { label: m().common.undo, run: () => void this.#restore(repo) },
      });
      if (!hasDom()) return;
      await tick();
      if (focusLost()) (rowToggle(next) ?? landing())?.focus();
    } catch (cause) {
      if (current()) this.#host.showNotice(errorMessage(cause), 'warning');
    } finally {
      this.#drop('hiding', repo.id);
    }
  };

  /**
   * Shows a hidden repository again from the settings. Rejects with the
   * shell's message, which the dialog shows.
   */
  unhide = async (entry: HiddenRepo) => {
    this.#supersedeReads();
    const value = await this.#bridge.setRepoHidden(
      entry.accountId,
      entry.repoId,
      false,
    );
    this.#host.accept(value);
    this.#forget(hideNotice(entry.accountId, entry.repoId));
  };

  /**
   * Sets the owners an account watches from the settings (none: all).
   * Rejects with the shell's message, which the dialog shows.
   */
  setOwners = async (accountId: string, owners: string[]) => {
    this.#supersedeReads();
    this.#host.accept(await this.#bridge.setOwnerFilter(accountId, owners));
  };

  async #restore(repo: Repo) {
    const key = hideNotice(repo.accountId, repo.id);
    if (!this.#undo.has(key)) return;
    await this.setHidden(repo, false);
  }
  #forget(key: string) {
    this.#undo.delete(key);
    this.#host.notices.clear(key);
  }

  /**
   * The answer will be newer than any read in flight, so those reads have
   * nothing left to report and the refresh button is free again.
   */
  #supersedeReads() {
    this.#host.refreshing = false;
    this.#host.viewEpoch.invalidate();
  }

  /** A new account's view starts without the previous one's requests. */
  clear() {
    this.cancelling = new Set();
    this.#accepted.clear();
    this.opening = new Set();
    this.hiding = new Set();
    // „Rückgängig“ belongs to the previous account's view.
    for (const key of [...this.#undo]) this.#forget(key);
  }

  #drop<K extends 'cancelling' | 'opening' | 'hiding'>(
    key: K,
    value: K extends 'cancelling' ? number : string,
  ) {
    const next = new Set<number | string>(this[key]);
    next.delete(value);
    this[key] = next as never;
  }
}
