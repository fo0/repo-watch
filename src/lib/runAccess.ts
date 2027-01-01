// What a row that shows a run may do with it: one object for every list.
import { fullRepo } from './model';
import { historyRuns, visibleRuns } from './runs';
import type { Repo, Run, Snapshot } from './types';
import { usualDurations, type UsualDuration } from './usualDuration';

export interface RunAccess {
  /** How long the run's workflow usually takes. */
  usual: UsualDuration;
  /** The run is open and its repository grants write access. */
  canCancel: (run: Run) => boolean;
  /** A cancel request for the run is pending or accepted. */
  isCancelling: (run: Run) => boolean;
  cancel: (run: Run) => void;
  /**
   * Opens the run in the Verlauf with its details; null when the Verlauf does
   * not list it (a hidden repository, a run beyond the kept history).
   */
  show: (run: Run) => (() => void) | null;
  /**
   * Opens the Verlauf searched for the repository; null when the Verlauf lists
   * no run of it (none yet, a hidden repository).
   */
  showRepo: (repo: Repo) => (() => void) | null;
}

/** How a run is named in the page: `data-run`, repository and run id. */
export const runKey = (run: Pick<Run, 'repoId' | 'id'>) =>
  `${run.repoId}:${run.id}`;

/** The access for one snapshot; `data` is null while none may be shown. */
export function runAccess(
  data: Snapshot | null,
  accountId: string,
  actions: Pick<RunAccess, 'canCancel' | 'isCancelling' | 'cancel'> & {
    showRun: (runId: number) => void;
    searchRuns: (query: string) => void;
  },
): RunAccess {
  const { canCancel, isCancelling, cancel, showRun, searchRuns } = actions;
  const listed = new Set(
    data ? historyRuns(data, accountId, '', 'all').map(runKey) : [],
  );
  const repos = new Set(
    data
      ? visibleRuns(data, accountId, '', 'all').map((run) => run.repoId)
      : [],
  );
  return {
    usual: usualDurations(data?.runs ?? []),
    canCancel,
    isCancelling,
    cancel,
    show: (run) => (listed.has(runKey(run)) ? () => showRun(run.id) : null),
    showRepo: (repo) =>
      repos.has(repo.id) ? () => searchRuns(fullRepo(repo)) : null,
  };
}
