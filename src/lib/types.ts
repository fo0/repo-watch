export type InputValue = string | number | boolean;
export interface Account {
  id: string;
  login: string;
  label: string;
}
export interface Repo {
  id: string;
  accountId: string;
  owner: string;
  name: string;
  defaultBranch: string;
  /** GitHub's last push (ISO 8601); ranks the automatic selection. */
  pushedAt: string | null;
  /** One of the account's newest repositories or of a favorite: shown in the tray. */
  selected: boolean;
  /**
   * Selected, but its workflows or runs were not read since; absent once both
   * were. It loads next, unless access is denied (`permission`).
   */
  unread?: boolean;
  permission: 'write' | 'read' | 'denied';
}
export interface InputSpec {
  name: string;
  label: string;
  type: 'string' | 'boolean' | 'choice' | 'number' | 'environment';
  required: boolean;
  default?: InputValue;
  options: string[];
  /** Set when the service could not offer options (e.g. too many environments). */
  note?: string;
}
export interface Workflow {
  id: number;
  repoId: string;
  name: string;
  path: string;
  dispatch: boolean;
  inputs: InputSpec[];
  refs: string[];
  /**
   * Start (ISO 8601) of the workflow's latest run as GitHub lists it, looked
   * up for workflows without a run in `Snapshot.runs`; null or absent when
   * unknown. The newest of both is what the panel shows.
   */
  lastRunAt?: string | null;
}
export interface Run {
  id: number;
  repoId: string;
  workflowId: number;
  name: string;
  branch: string;
  /**
   * `stuck`: GitHub still reports the run queued or requested, but it was
   * created more than 24 h ago. It never starts and refuses cancellation, so
   * it is not open: it belongs with the finished history.
   */
  status: 'queued' | 'in_progress' | 'completed' | 'waiting' | 'stuck';
  conclusion: 'success' | 'failure' | 'cancelled' | null;
  createdAt: string;
  /**
   * Start (ISO 8601) of the latest attempt: a re-run keeps `createdAt`. Absent
   * in older cached snapshots; read it through `runStart`.
   */
  startedAt?: string;
  updatedAt: string;
  htmlUrl: string;
}
export interface Pin {
  id: string;
  label: string;
  accountId: string;
  repoId: string;
  workflowId: number;
  ref: string;
  inputs: Record<string, InputValue>;
  /**
   * Legacy opt-in, kept for compatibility with stored favorites and the
   * service; the panel ignores it: every favorite starts at once when complete.
   */
  quickStart: boolean;
}
export interface Snapshot {
  accounts: Account[];
  repos: Repo[];
  workflows: Workflow[];
  runs: Run[];
  pins: Pin[];
  mode: 'demo' | 'live';
  connectivity: 'online' | 'offline' | 'forbidden';
  /** When the shown data was read; empty while an account was never read. */
  updatedAt: string;
  stale: boolean;
  message?: string | undefined;
  /** Targets locked after a start with unknown outcome; omitted when none. */
  uncertainStarts?: UncertainStart[];
  /** Repositories the user hid from the lists; omitted when none. */
  hiddenRepos?: HiddenRepo[];
  /** Owners watched per account; omitted or empty when every owner is. */
  ownerFilters?: OwnerFilter[];
  /**
   * Freshness per account, one entry each from the native service. `stale`,
   * `connectivity` and `updatedAt` above stay the summary over all accounts
   * and apply to an account without an entry; read them through `accountState`.
   */
  accountStates?: AccountState[];
  /**
   * Order of this session's snapshots: a higher one never shows older state.
   * Absent in labelled mocks, which are taken as they come.
   */
  revision?: number;
}
/**
 * Mirrors `AccountState` in src-tauri/src/models.rs: a failing or held
 * account is stale alone, the others keep refreshing and starting.
 */
export interface AccountState {
  accountId: string;
  /** Last known data: the account's last refresh failed or has not run yet. */
  stale: boolean;
  connectivity: Snapshot['connectivity'];
  /** The account's last refresh without a failure (RFC 3339); absent before one. */
  updatedAt?: string;
  /**
   * GitHub lists more repositories than the service reads; the rest is
   * unknown to the panel and its search. Absent means complete.
   */
  reposTruncated?: boolean;
}
/**
 * Mirrors `OwnerFilter` in src-tauri/src/models.rs: the owners of an
 * account's repositories that are watched; the others behave as hidden.
 */
export interface OwnerFilter {
  accountId: string;
  owners: string[];
}
/**
 * Mirrors `HiddenRepo` in src-tauri/src/models.rs: a repository hidden from
 * the lists, named by owner and name even after it left the catalog.
 */
export interface HiddenRepo {
  accountId: string;
  repoId: string;
  owner: string;
  name: string;
}
/** One workflow on one ref of one account's repository. */
export interface DispatchTarget {
  accountId: string;
  repoId: string;
  workflowId: number;
  ref: string;
}
/** A persisted start claim; stays locked until released explicitly. */
export interface UncertainStart extends DispatchTarget {
  /** RFC 3339 claim time; null for claims written by older builds. */
  claimedAt: string | null;
}
export interface DispatchRequest {
  accountId: string;
  repoId: string;
  workflowId: number;
  ref: string;
  inputs: Record<string, InputValue>;
  requestId: string;
  /** Untouched inputs the user agreed to start without where the ref lacks them. */
  leaveOut?: string[];
}
export interface DispatchOutcome {
  state: 'accepted' | 'uncertain' | 'rejected';
  runId?: number;
  htmlUrl?: string;
  message: string;
  /**
   * Only on a rejected start that asks: the inputs the ref does not declare.
   * Nothing was sent; a start with them as `leaveOut` goes without them.
   */
  leftOut?: string[];
}
/** The local log's level (`Level` in src-tauri/src/app_log.rs); info is the default. */
export type LogLevel = 'info' | 'debug';
export type DemoScenario = 'normal' | 'offline' | 'forbidden' | 'uncertain';
/** Mirrors `LocalAccount` in src-tauri/src/local_auth.rs; secrets never cross IPC. */
export interface LocalAccount {
  /** `gh` accounts can be imported; `gcm` entries are metadata only. */
  source: 'gh' | 'gcm';
  host: string;
  login: string;
  usable: boolean;
  active: boolean;
  detail: string;
  actionsRead: string;
  actionsWrite: string;
}
/** Mirrors `LocalDiscovery` in src-tauri/src/local_auth.rs. */
export interface LocalDiscovery {
  accounts: LocalAccount[];
  notices: string[];
}
/** Mirrors `BrowserConfig` in src-tauri/src/browser_auth.rs. */
export interface BrowserConfig {
  configured: boolean;
}
/** Mirrors `DeviceFlowStatus` in src-tauri/src/auth.rs; times are Unix seconds. */
export type DeviceFlowStatus =
  | { state: 'idle' | 'completed' | 'cancelled' | 'expired' | 'denied' }
  | {
      state: 'awaitingAuthorization';
      userCode: string;
      verificationUri: string;
      expiresAt: number;
      nextPollAt: number;
    };
/** Mirrors `BrowserReply` in src-tauri/src/desktop_auth.rs; absent values arrive as `null`. */
export interface BrowserReply {
  flowId: number;
  status: DeviceFlowStatus;
  message: string | null;
  snapshot: Snapshot | null;
}
/** Mirrors `StartupStatus` and its `Status` in src-tauri/src/startup.rs. */
export interface StartupStatus {
  status:
    | 'unsupported'
    | 'disabled'
    | 'enabled'
    | 'disabledByWindows'
    | 'unknownApproval'
    | 'conflict';
  registered: boolean;
}
/** Mirrors `UpdateInfo` in src-tauri/src/updates.rs. */
export interface UpdateInfo {
  version: string;
  notes: string;
  /** RFC 3339 UTC publication time, when known. */
  date: string | null;
}
/** Mirrors `AutoUpdate` in src-tauri/src/updates/auto.rs. */
export interface AutoUpdate {
  /** Install a release found in the background without a click; on by default. */
  enabled: boolean;
  /** The version an automatic install last started the installer for. */
  attempted: string | null;
}
/** Mirrors `DownloadProgress` in src-tauri/src/desktop_updates.rs. */
export interface DownloadProgress {
  downloaded: number;
  total: number | null;
  stage: 'downloading' | 'verifying' | 'installing';
}
