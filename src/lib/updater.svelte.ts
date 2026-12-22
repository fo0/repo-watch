import {
  type Activity,
  autoInstallAllowed,
  isIdle,
  newerVersion,
  validAutoUpdate,
} from './autoUpdate';
import { errorMessage } from './format';
import { call, channel } from './ipc';
import type { DownloadProgress, UpdateInfo } from './types';
import {
  type CheckHistory,
  type ScheduledChecks,
  checkDue,
  checkDueOnShow,
  retryDueOnline,
} from './updateSchedule';
import type { UpdatePhase } from './updates';

const BUSY_PHASES: UpdatePhase[] = [
  'checking',
  'downloading',
  'verifying',
  'installing',
];
const INSTALL_PHASES: UpdatePhase[] = [
  'downloading',
  'verifying',
  'installing',
];

/** What the panel itself knows about the user; the shell adds `panelShown`. */
export type PanelActivity = () => Omit<Activity, 'panelShown'>;
/** Without a panel to ask (unit tests), nobody counts as active. */
const NO_ACTIVITY: PanelActivity = () => ({
  focused: false,
  dialogOpen: false,
  operating: false,
});

/**
 * In-app update flow; only the native shell reaches the updater commands.
 * State is read-only from outside: only `check` and `install` change it.
 * `scheduleUpdateChecks` drives the scheduled checks below, and with them
 * the automatic install (ADR-0011) of a release a background check found.
 */
export class Updater implements ScheduledChecks {
  #info = $state<UpdateInfo | null>(null);
  #phase = $state<UpdatePhase>('idle');
  #progress = $state<DownloadProgress>({
    downloaded: 0,
    total: null,
    stage: 'downloading',
  });
  #message = $state('');
  /** When the last check succeeded (epoch ms); formatted where it shows. */
  #checkedAt = $state<number | null>(null);
  #busy = $derived(BUSY_PHASES.includes(this.#phase));
  #enabled: boolean;
  /** Every check counts, the manual one too; plain fields, nothing renders them. */
  #history: CheckHistory = {
    startedAt: Date.now(),
    attemptedAt: null,
    succeededAt: null,
    failures: 0,
  };

  /** The known update came from a background check, not from „Nach Updates suchen“. */
  #background = false;
  /** A version whose automatic install failed this session; never retried automatically. */
  #autoFailed: string | null = null;
  /** The running check, if any. */
  #checking: Promise<void> | null = null;
  /** „Installieren“ was pressed during a check; it starts when that ends. */
  #queued = $state(false);
  /** An automatic install is being considered; one at a time. */
  #considering = false;
  #activity: PanelActivity;

  constructor(enabled: boolean, activity: PanelActivity = NO_ACTIVITY) {
    this.#enabled = enabled;
    this.#activity = activity;
  }

  get info() {
    return this.#info;
  }
  get phase() {
    return this.#queued ? 'downloading' : this.#phase;
  }
  get progress() {
    return this.#progress;
  }
  get message() {
    return this.#message;
  }
  get checkedAt() {
    return this.#checkedAt;
  }
  get busy() {
    return this.#busy;
  }

  /**
   * A background check (`silent`) goes on while an update is known: only a
   * newer release replaces it. The same or an older answer, or a failure,
   * leaves the offer as it is, an install error included, and the shell keeps
   * its installer (`keepOffer`). A manual check always shows its own answer.
   */
  check = async (silent = false) => {
    if (!this.#enabled || this.#busy) return;
    this.#checking = this.#check(silent);
    await this.#checking;
  };

  async #check(silent: boolean) {
    const known = silent ? this.#info : null;
    this.#phase = 'checking';
    if (!known) this.#message = '';
    this.#history.attemptedAt = Date.now();
    try {
      const found = await call('check_update', { keepOffer: known !== null });
      this.#history.succeededAt = Date.now();
      this.#history.failures = 0;
      this.#checkedAt = Date.now();
      if (known && !(found && newerVersion(found.version, known.version))) {
        this.#phase = 'available';
        return;
      }
      this.#info = found;
      this.#message = '';
      this.#phase = this.#info ? 'available' : 'current';
      // A manual check keeps the manual offer; only a background find installs by itself.
      this.#background = silent;
      if (this.#info && silent) void this.installIfIdle();
    } catch (cause) {
      this.#history.failures += 1;
      if (known) {
        this.#phase = 'available';
        return;
      }
      this.#info = null;
      this.#phase = 'idle';
      if (!silent) this.#message = errorMessage(cause);
    }
  }

  /**
   * The startup check, once: after the schedule's fallback (no first
   * snapshot in time) or any other check it sends nothing.
   */
  checkAtStartup = () => {
    if (this.#history.attemptedAt === null) void this.check(true);
  };

  checkIfDue = () => {
    if (checkDue(this.#history, Date.now())) void this.check(true);
  };

  checkIfStale = () => {
    if (checkDueOnShow(this.#history, Date.now())) void this.check(true);
  };

  retryIfFailed = () => {
    if (retryDueOnline(this.#history, Date.now())) void this.check(true);
  };

  /**
   * The automatic install: a release a background check found installs when
   * the setting allows it (the loop guard included) and the app is idle
   * (`isIdle`). Otherwise it waits for the next tick or the panel to hide.
   * Every unreadable answer counts against installing.
   */
  installIfIdle = async () => {
    const info = this.#info;
    if (!this.#enabled || this.#busy || this.#considering) return;
    if (!info || !this.#background || this.#autoFailed === info.version) return;
    this.#considering = true;
    try {
      const setting = validAutoUpdate(
        await call('auto_update').catch(() => null),
      );
      if (!setting || !autoInstallAllowed(setting, info.version)) return;
      const shown = await call('panel_shown').catch(() => true);
      const activity = { ...this.#activity(), panelShown: shown !== false };
      // The panel may have moved on while the shell answered.
      if (!isIdle(activity) || this.#busy || this.#info !== info) return;
      await this.install(true);
    } finally {
      this.#considering = false;
    }
  };

  /**
   * Downloads, verifies and starts the installer in one native call; on
   * success RepoWatch exits and the installer restarts it. A failure returns
   * to `available` with its message, so the same button retries. An
   * automatic install runs silently; one the shell did not start returns to
   * `available` quietly, and a failed one is not retried automatically.
   * Pressed during a check, it waits for the answer: the shell does one at a
   * time, and a newer release found then is the one to install.
   */
  install = async (automatic = false) => {
    if (this.#phase === 'checking' && this.#info && !this.#queued) {
      this.#progress = { downloaded: 0, total: null, stage: 'downloading' };
      this.#queued = true;
      await this.#checking;
      this.#queued = false;
    }
    if (!this.#enabled || this.#busy || !this.#info) return;
    const version = this.#info.version;
    this.#phase = 'downloading';
    this.#message = '';
    this.#progress = { downloaded: 0, total: null, stage: 'downloading' };
    const onProgress = channel<DownloadProgress>((progress) => {
      // Stages only move forward, and never once the call has failed.
      const current = INSTALL_PHASES.indexOf(this.#phase);
      if (current < 0 || INSTALL_PHASES.indexOf(progress.stage) < current)
        return;
      this.#phase = progress.stage;
      if (progress.stage === 'downloading') this.#progress = progress;
    });
    try {
      const started = await call('install_update', { onProgress, automatic });
      this.#phase = automatic && started === false ? 'available' : 'installing';
    } catch (cause) {
      if (automatic) this.#autoFailed = version;
      this.#phase = 'available';
      this.#message = errorMessage(cause);
    }
  };
}
