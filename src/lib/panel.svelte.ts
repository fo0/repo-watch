import type { NoticeTone } from './StatusBanners.svelte';
import { Actions } from './actions.svelte';
import {
  readActiveAccount,
  rememberActiveAccount,
  restoreActiveAccount,
} from './accountSelection';
import type { Bridge, DemoControls } from './demo';
import { Favorites } from './favorites.svelte';
import { errorMessage } from './format';
import { m } from './i18n/index.svelte';
import { call } from './ipc';
import { RequestEpoch } from './model';
import { Notices, PANEL_NOTICE } from './notices.svelte';
import { isActive } from './runs';
import { Starts } from './starts.svelte';
import type { DemoScenario, Pin, Run, Snapshot } from './types';

type BusyFlag =
  'pinsBusy' | 'templateBusy' | 'accountBusy' | 'accessBusy' | 'resetBusy';
type AccountIssue = 'savedGone' | 'removed' | 'notSaved' | null;
/** With accounts left the user picks one; without any, connecting comes first. */
function accountNoticeText(issue: AccountIssue, accounts: number) {
  const text = m().shell.account;
  if (!issue || issue === 'notSaved') return issue ? text.notSaved : '';
  const pick = issue === 'savedGone' ? text.pickAgain : text.pickOther;
  return `${text[issue]} ${accounts ? pick : text.connectFirst}`;
}
export interface PanelDeps {
  /** Demo controls exist only in the browser demo. */
  bridge: Bridge & Partial<DemoControls>;
  native: boolean;
  observe: (callback: (snapshot: Snapshot) => void) => Promise<() => void>;
}

/**
 * Panel data and every mutation. Dialogs keep only their form state, so
 * closing one never drops a running operation's result or busy state.
 */
export class Panel {
  // Snapshots are replaced wholesale, never mutated: no deep proxy needed.
  snapshot = $state.raw<Snapshot | null>(null);
  accountId = $state('');
  /** Why the active account has to be chosen (again); read as text below. */
  #accountIssue = $state<AccountIssue>(null);
  scenario = $state<DemoScenario>('normal');
  error = $state('');
  refreshing = $state(false);
  // Every operation owns its busy flag; closing a dialog clears none of them.
  pinsBusy = $state(false);
  templateBusy = $state(false);
  accountBusy = $state(false);
  accessBusy = $state(false);
  resetBusy = $state(false);

  readonly native: boolean;
  readonly starts: Starts;
  readonly favorites: Favorites;
  /** Run cancellation and repositories loaded from the search. */
  readonly actions: Actions;
  readonly notices = new Notices();
  readonly #viewEpoch = new RequestEpoch();
  #bridge: PanelDeps['bridge'];
  #observe: PanelDeps['observe'];
  #accountReady = false;

  settingsBusy = $derived(
    this.accountBusy || this.accessBusy || this.resetBusy,
  );
  /** A mutation is running; it answers with a snapshot of its own. */
  mutating = $derived(this.settingsBusy || this.pinsBusy || this.templateBusy);

  constructor({ bridge, native, observe }: PanelDeps) {
    this.#bridge = bridge;
    this.native = native;
    this.#observe = observe;
    this.starts = new Starts(this, bridge);
    this.favorites = new Favorites(this, bridge, (run) =>
      this.#mutation('pinsBusy', run),
    );
    this.actions = new Actions(this, bridge);
  }

  /** Why the active account has to be chosen (again), in the language in effect. */
  get accountNotice() {
    return accountNoticeText(
      this.#accountIssue,
      this.snapshot?.accounts.length ?? 0,
    );
  }
  /** Native is never labelled demo, not even before its first snapshot. */
  get demo() {
    return this.snapshot ? this.snapshot.mode !== 'live' : !this.native;
  }
  /** Native mode without a deliberately chosen account shows no repository data. */
  get needsAccount() {
    return this.native && !this.accountId;
  }
  /** Selected repositories of the active account. */
  get repos() {
    return (
      this.snapshot?.repos.filter(
        (repo) =>
          repo.selected &&
          (this.native
            ? repo.accountId === this.accountId
            : !this.accountId || repo.accountId === this.accountId),
      ) ?? []
    );
  }
  /** An open run of a repository with write access can be cancelled. */
  canCancel = (run: Run) =>
    isActive(run) &&
    this.repos.some(
      (repo) => repo.id === run.repoId && repo.permission === 'write',
    );
  /** Expanded repositories; shared by the overview and the Repositories page. */
  expandedRepos = $state.raw(new Set<string>());
  toggleRepo = (repoId: string) => {
    const next = new Set(this.expandedRepos);
    if (!next.delete(repoId)) next.add(repoId);
    this.expandedRepos = next;
  };
  /** The run whose details are open in the Verlauf, if any. */
  expandedRun = $state<number | null>(null);
  toggleRun = (runId: number) => {
    this.expandedRun = this.expandedRun === runId ? null : runId;
  };
  /** Whether this account's runs appear in the Verlauf right now. */
  showsAccount = (accountId: string) =>
    this.native
      ? accountId === this.accountId
      : !this.accountId || accountId === this.accountId;
  /** Native views stay empty until an account is chosen deliberately. */
  get viewSnapshot() {
    return this.snapshot && (!this.native || this.accountId)
      ? this.snapshot
      : null;
  }

  /** The one general notice; start results keep their own per target. */
  showNotice(text: string, tone: NoticeTone = 'subtle') {
    this.notices.show({ key: PANEL_NOTICE, text, tone });
  }

  /**
   * Takes a snapshot, unless the panel already shows a newer one. Its revision
   * alone decides that, whichever operation, push or view it comes from; a
   * ticket only says whether a notice or error still belongs to the view.
   */
  accept(value: Snapshot) {
    if ((value.revision ?? Infinity) < (this.snapshot?.revision ?? 0)) return;
    this.starts.retain(value);
    this.snapshot = value;
    this.actions.settle();
    if (!this.native) return;
    if (!this.#accountReady) {
      const restored = restoreActiveAccount(
        value.accounts,
        readActiveAccount(),
      );
      this.accountId = restored.id;
      this.#accountIssue = restored.missing ? 'savedGone' : null;
      if (restored.missing) rememberActiveAccount('');
      this.#accountReady = true;
    } else if (
      this.accountId &&
      !value.accounts.some((account) => account.id === this.accountId)
    ) {
      this.changeAccount('');
      this.#accountIssue = 'removed';
    }
  }

  /** Loads the first snapshot and follows pushed ones; returns the cleanup. */
  load(onLoaded?: () => void) {
    const ticket = this.#viewEpoch.next();
    let disposed = false;
    this.#bridge
      .snapshot()
      .then((value) => {
        if (disposed) return;
        this.accept(value);
        onLoaded?.();
      })
      .catch((cause) => {
        if (this.#viewEpoch.current(ticket)) this.error = errorMessage(cause);
      });
    let unsubscribe: (() => void) | undefined;
    void this.#observe((value) => {
      if (!disposed) this.accept(value);
    }).then((stop) => {
      if (disposed) stop();
      else unsubscribe = stop;
    });
    return () => {
      disposed = true;
      unsubscribe?.();
      this.supersedeReads();
    };
  }

  changeAccount(value: string) {
    this.supersedeReads();
    // The expanded run and open repositories belong to the previous view.
    this.expandedRun = null;
    this.expandedRepos = new Set();
    this.actions.clear();
    this.accountId =
      this.native &&
      value &&
      !this.snapshot?.accounts.some((account) => account.id === value)
        ? ''
        : value;
    this.#accountIssue =
      this.native && !rememberActiveAccount(this.accountId) ? 'notSaved' : null;
    this.error = '';
    this.notices.clear(PANEL_NOTICE);
    // „Rückgängig“ belongs to the previous account's view.
    this.favorites.clearUndo();
  }

  /**
   * Reads in flight have nothing left to report, as a newer answer follows or
   * their view is gone; the refresh button is free again.
   */
  supersedeReads() {
    this.#viewEpoch.invalidate();
    this.refreshing = false;
  }

  /**
   * Resolves to null when the refresh failed or a newer view change won; what
   * it read counts for every view, only its notice does not.
   */
  async refresh(): Promise<Snapshot | null> {
    if (this.refreshing) return null;
    const ticket = this.#viewEpoch.next();
    this.refreshing = true;
    this.error = '';
    this.notices.clear(PANEL_NOTICE);
    try {
      const value = await this.#bridge.refreshSnapshot();
      const current = this.#viewEpoch.current(ticket);
      this.accept(value);
      if (!current) return null;
      if (!value.stale) this.showNotice(m().shell.refreshed(this.demo));
      return value;
    } catch (cause) {
      if (this.#viewEpoch.current(ticket)) this.error = errorMessage(cause);
      return null;
    } finally {
      if (this.#viewEpoch.current(ticket)) this.refreshing = false;
    }
  }

  // Dialog mutations reject with a user-facing error for the dialog.
  /** Resolves to false when another template save is still running. */
  saveTemplate = async (pin: Pin) =>
    !!(await this.#mutation('templateBusy', async () => {
      this.accept(await this.#bridge.savePin(pin));
      this.favorites.saved(pin);
      return true;
    }));

  disconnectAccount = (accountId: string) =>
    this.#mutation('accountBusy', async () => {
      this.accept(await call('disconnect_account', { accountId }));
    });

  refreshAccess = () =>
    this.#mutation('accessBusy', async () => {
      this.accept(await call('refresh_repositories'));
    });

  manageInstallation = () => call('open_browser_installation');

  // The native settings offer no scenario or reset; both stay no-ops there.
  changeScenario = async (value: DemoScenario) => {
    if (!this.#bridge.setDemoScenario) return;
    this.supersedeReads();
    this.scenario = value;
    this.accept(await this.#bridge.setDemoScenario(value));
  };

  resetDemo = () =>
    this.#mutation('resetBusy', async () => {
      if (!this.#bridge.resetDemo) return;
      this.accept(await this.#bridge.resetDemo());
      this.accountId = '';
      this.scenario = 'normal';
      this.starts.clearQuarantine();
      this.showNotice(m().shell.demoReset);
    });

  async #mutation<T>(flag: BusyFlag, run: () => Promise<T>): Promise<T | null> {
    if (this[flag]) return null;
    this[flag] = true;
    this.supersedeReads();
    try {
      return await run();
    } finally {
      this[flag] = false;
    }
  }
}
