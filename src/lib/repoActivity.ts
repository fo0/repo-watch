// Repository rows: activity, search reach and when each last ran.
import { accountState } from './accountState';
import { MINUTE } from './clock';
import { isHidden } from './hiddenRepos';
import { isFilteredOut } from './ownerFilter';
import { fullRepo } from './model';
import {
  byStart,
  isActive,
  leadingRun,
  recentRuns,
  repositoryStatus,
  runStart,
} from './runs';
import { matchesTerms, searchTerms } from './search';
import type { Pin, Repo, Run, Snapshot, Workflow } from './types';

/**
 * The repository browser includes selected repos even before their first
 * run, most recently active first (`lastActivity`), recomputed with every
 * snapshot. A search matches a workflow also by the branch of its open runs.
 * It also reaches the account's other repositories by
 * `owner/name`, after every selected match and newest push first: they carry
 * no workflows or runs until opened (`loaded: false`). A hidden repository
 * shows only in a search (ADR-0008), marked `hidden`; so does one whose
 * owner the account's filter leaves out (#108), unmarked.
 */
export function repositoryActivity(
  snapshot: Snapshot,
  accountId: string,
  query: string,
) {
  const terms = searchTerms(query);
  const searching = terms.length > 0;
  const ofAccount = snapshot.repos.filter(
    (repo) => !accountId || repo.accountId === accountId,
  );
  const hidden = (repo: Repo) => isHidden(snapshot.hiddenRepos, repo);
  /** Nothing loads without access, or before its account is reconnected. */
  const paused = (repo: Repo) =>
    repo.permission === 'denied' ||
    accountState(snapshot, repo.accountId).connectivity === 'forbidden';
  const listed = (repo: Repo) =>
    !hidden(repo) && !isFilteredOut(snapshot.ownerFilters, repo);
  const loaded = ofAccount
    .filter((repo) => repo.selected && (searching || listed(repo)))
    .map((repo) => {
      const runs = snapshot.runs.filter((run) => run.repoId === repo.id);
      const latest = [...runs].sort(
        (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
      )[0];
      const all = snapshot.workflows.filter(
        (workflow) => workflow.repoId === repo.id,
      );
      const branches = (workflow: Workflow) =>
        runs
          .filter((run) => run.workflowId === workflow.id && isActive(run))
          .map((run) => run.branch);
      const workflows = all.filter((workflow) =>
        matchesTerms(
          [fullRepo(repo), workflow.name, ...branches(workflow)].join(' '),
          terms,
        ),
      );
      return {
        repo,
        hidden: hidden(repo),
        paused: paused(repo),
        loaded: true,
        runs,
        workflows,
        latest,
        last: lastRun({ runs, workflows: all }, repo.id),
        status: repositoryStatus(runs, latest),
        recent: recentRuns({ runs }, repo.id),
      };
    })
    .filter(
      ({ repo, workflows }) =>
        matchesTerms(fullRepo(repo), terms) || workflows.length > 0,
    )
    .sort(
      (a, b) =>
        lastActivity(b) - lastActivity(a) ||
        fullRepo(a.repo).localeCompare(fullRepo(b.repo)),
    );
  if (!searching) return loaded;
  const found = ofAccount
    .filter((repo) => !repo.selected && matchesTerms(fullRepo(repo), terms))
    .sort(
      (a, b) =>
        (Date.parse(b.pushedAt ?? '') || 0) -
          (Date.parse(a.pushedAt ?? '') || 0) ||
        fullRepo(a).localeCompare(fullRepo(b)),
    )
    .map((repo) => ({
      repo,
      hidden: hidden(repo),
      paused: paused(repo),
      loaded: false,
      runs: [] as Run[],
      workflows: [] as Workflow[],
      latest: undefined as Run | undefined,
      last: null,
      status: null,
      recent: [] as (Run | null)[],
    }));
  return [...loaded, ...found];
}

/**
 * A loaded repository's most recent activity (ms since the epoch): the
 * newest of its latest run's update, its last run start (`lastRun`, which
 * knows `Workflow.lastRunAt`) and its last push. Missing or unreadable
 * times count as absent; a repository with none sorts last.
 */
export function lastActivity(group: {
  repo: Pick<Repo, 'pushedAt'>;
  latest: Pick<Run, 'updatedAt'> | undefined;
  last: LastRun | null;
}): number {
  return Math.max(
    -Infinity,
    ...[group.latest?.updatedAt, group.last?.at, group.repo.pushedAt]
      .map((value) => Date.parse(value ?? ''))
      .filter((time) => !Number.isNaN(time)),
  );
}

/** When a repository or one workflow last ran, and whether it runs now. */
export interface LastRun {
  /** Start (ISO 8601) of the latest known run. */
  at: string;
  /** A run of this scope is open right now. */
  active: boolean;
  /** That run itself; absent when only `Workflow.lastRunAt` knows of it. */
  run?: Run;
}

/**
 * The latest run start of a repository, or of one of its workflows: the
 * newer of the snapshot's runs and `Workflow.lastRunAt`, which the core
 * looks up for workflows the run history no longer holds. Null while no run
 * is known.
 */
export function lastRun(
  snapshot: Pick<Snapshot, 'runs' | 'workflows'>,
  repoId: string,
  workflowId?: number,
): LastRun | null {
  const inScope = (itemRepo: string, itemWorkflow: number) =>
    itemRepo === repoId &&
    (workflowId === undefined || itemWorkflow === workflowId);
  let at: string | null = null;
  let newest = -Infinity;
  let latest: Run | undefined;
  let active = false;
  const consider = (value: string | null | undefined, run?: Run) => {
    const time = Date.parse(value ?? '');
    // Of two runs that started together the higher number is the last one,
    // as in the run strip.
    const later = time === newest && run && latest && run.id > latest.id;
    if (time > newest || later) [newest, at, latest] = [time, value!, run];
  };
  for (const run of snapshot.runs)
    if (inScope(run.repoId, run.workflowId)) {
      consider(runStart(run), run);
      active ||= isActive(run);
    }
  for (const workflow of snapshot.workflows)
    if (inScope(workflow.repoId, workflow.id)) consider(workflow.lastRunAt);
  if (at === null) return null;
  return latest ? { at, active, run: latest } : { at, active };
}

/**
 * What one workflow does or last did, on any branch: the leading open run and
 * how many are open, else its last run. Null while no run is known.
 */
export function workflowRun(
  runs: Run[],
  workflow: Workflow,
): (LastRun & { open: number }) | null {
  const open = runs.filter(
    (run) =>
      isActive(run) &&
      run.repoId === workflow.repoId &&
      run.workflowId === workflow.id,
  );
  const run = leadingRun(open);
  if (run) return { at: runStart(run), active: true, run, open: open.length };
  const last = lastRun(
    { runs, workflows: [workflow] },
    workflow.repoId,
    workflow.id,
  );
  return last && { ...last, open: 0 };
}

/**
 * What a favorite's own target, its workflow on its branch or tag, does or
 * last did: the leading open run, else the newest known one. The bare time of
 * `Workflow.lastRunAt` names no branch, so it speaks only while no run of the
 * workflow is known at all. Null when nothing is known of the target.
 */
export function favoriteRun(
  snapshot: Pick<Snapshot, 'runs' | 'workflows'>,
  pin: Pick<Pin, 'repoId' | 'workflowId' | 'ref'>,
): LastRun | null {
  const ofWorkflow = snapshot.runs.filter(
    (run) => run.repoId === pin.repoId && run.workflowId === pin.workflowId,
  );
  if (!ofWorkflow.length) return lastRun(snapshot, pin.repoId, pin.workflowId);
  const own = ofWorkflow.filter((run) => run.branch === pin.ref);
  const run =
    leadingRun(own) ?? own.sort((a, b) => byStart(a, b) || b.id - a.id)[0];
  return run ? { at: runStart(run), active: isActive(run), run } : null;
}

/** How long a favorite's result counts as fresh after its run ended. */
export const FRESH_MS = 10 * MINUTE;

/** The run is open or ended just now; a stuck one is neither. */
export const isCurrent = ({ active, run }: LastRun, now: number) =>
  active ||
  (run?.status === 'completed' && now - Date.parse(run.updatedAt) < FRESH_MS);
