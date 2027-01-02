// Run lists, status and duration for the activity and repository views.
import type { IconName } from './Icon.svelte';
import { isHidden } from './hiddenRepos';
import { isFilteredOut } from './ownerFilter';
import { m } from './i18n/index.svelte';
import { fullRepo } from './model';
import { matchesTerms, searchTerms } from './search';
import type { Run, Snapshot } from './types';

export type ActivityFilter = 'all' | 'active' | 'failed' | 'recent';
/** Open runs: queued, running or waiting. A stuck run is history, not open. */
export const isActive = (run: Run) =>
  run.status === 'queued' ||
  run.status === 'in_progress' ||
  run.status === 'waiting';
export const HISTORY_LIMIT = 50;
/** When a run's latest attempt started: a re-run keeps its `createdAt`. */
export const runStart = (run: Pick<Run, 'createdAt' | 'startedAt'>) =>
  run.startedAt ?? run.createdAt;
/** Orders runs by `runStart`, newest first. */
export const byStart = (a: Run, b: Run) =>
  Date.parse(runStart(b)) - Date.parse(runStart(a));

/** Of several open runs one in progress speaks first, a queued one last. */
const LEADING: readonly Run['status'][] = ['in_progress', 'waiting', 'queued'];
/**
 * The open runs in the order they speak for a row: by status as in `LEADING`,
 * then the newest, of two that started together the higher number.
 */
export const openRuns = (runs: readonly Run[]): Run[] =>
  runs
    .filter(isActive)
    .sort(
      (a, b) =>
        LEADING.indexOf(a.status) - LEADING.indexOf(b.status) ||
        byStart(a, b) ||
        b.id - a.id,
    );
/** The open run that speaks for several. */
export const leadingRun = (runs: readonly Run[]): Run | undefined =>
  openRuns(runs)[0];

/** Keep every open run visible, with a bounded chronological completed history. */
export function historyRuns(
  snapshot: Snapshot,
  accountId: string,
  query: string,
  filter: ActivityFilter,
) {
  let completed = 0;
  return visibleRuns(snapshot, accountId, query, filter).filter(
    (run) => isActive(run) || ++completed <= HISTORY_LIMIT,
  );
}

/** A repository's name without its owner, as run rows show it. */
export const shortRepo = (repo: string) =>
  repo.slice(repo.lastIndexOf('/') + 1);

/**
 * How a run row is named, repository first: every repository may call its
 * workflow „Release“, so the repository tells the rows apart, e.g.
 * `example-org/runner-tools-demo · Runner health #8403`.
 */
export const runLabel = (run: Run, repo: string) =>
  `${repo} · ${run.name} #${run.id}`;

export function statusLabel(run: Run): string {
  const status = m().runs.status;
  if (run.status !== 'completed') return status[run.status];
  return status[run.conclusion ?? 'cancelled'];
}

/**
 * How a run reads at a glance: one colour and one icon per class, in the
 * same classes as `statusLabel`. The service already folds GitHub's
 * timed-out, startup-failure and action-required outcomes into `failure`, and
 * skipped, neutral and stale ones into `cancelled`; a run queued for more
 * than 24 h arrives as `stuck`.
 */
export type RunTone =
  'run' | 'wait' | 'queue' | 'ok' | 'fail' | 'cancel' | 'stuck';

export function runTone(run: Run): RunTone {
  if (run.status === 'in_progress') return 'run';
  if (run.status === 'waiting') return 'wait';
  if (run.status === 'queued') return 'queue';
  if (run.status === 'stuck') return 'stuck';
  if (run.conclusion === 'success') return 'ok';
  return run.conclusion === 'failure' ? 'fail' : 'cancel';
}

/** The status icon of each tone, as the Verlauf rows draw it. */
export const TONE_ICON: Record<RunTone, IconName> = {
  run: 'activity',
  wait: 'pause',
  queue: 'clock',
  ok: 'check',
  fail: 'close',
  cancel: 'close',
  stuck: 'warning',
};

/**
 * The status line of a repository row. Open runs come first, so a running
 * build is never hidden behind a later update: more than one reads
 * „2 aktiv“ in the tone of the leading one, one names its own status and comes
 * along as `open`; otherwise the latest run's status.
 */
export function repositoryStatus(
  runs: readonly Run[],
  latest: Run | undefined,
): { tone: RunTone; label: string; open?: Run } | null {
  const count = runs.filter(isActive).length;
  const open = leadingRun(runs);
  if (open && count > 1)
    return { tone: runTone(open), label: m().runs.active(count) };
  if (open) return { tone: runTone(open), label: statusLabel(open), open };
  return latest ? { tone: runTone(latest), label: statusLabel(latest) } : null;
}

/** Cells of the run strip: how many runs each repository row shows. */
export const STRIP_CELLS = 8;

/**
 * The run strip of one repository: its last `n` runs by start time, oldest
 * first and newest last, padded at the start with `null` while it has fewer.
 */
export function recentRuns(
  snapshot: Pick<Snapshot, 'runs'>,
  repoId: string,
  n = STRIP_CELLS,
): (Run | null)[] {
  const recent = snapshot.runs
    .filter((run) => run.repoId === repoId)
    .sort((a, b) => byStart(a, b) || b.id - a.id)
    .slice(0, n)
    .reverse();
  return [...Array<null>(Math.max(0, n - recent.length)).fill(null), ...recent];
}

/** The order in which the summary names the tones. */
const TONE_ORDER: readonly RunTone[] = [
  'ok',
  'fail',
  'cancel',
  'stuck',
  'run',
  'wait',
  'queue',
];

/**
 * What a run strip shows, in words: the strip is colour only, e.g.
 * „Letzte 8 Runs: 6 erfolgreich, 1 fehlgeschlagen, 1 läuft“.
 */
export function recentSummary(cells: readonly (Run | null)[]): string {
  const runs = cells.filter((run): run is Run => run !== null);
  const counts = new Map<RunTone, number>();
  for (const run of runs)
    counts.set(runTone(run), (counts.get(runTone(run)) ?? 0) + 1);
  const text = m().runs.strip;
  const tones = TONE_ORDER.filter((tone) => counts.has(tone));
  if (runs.length === 0) return text.none;
  if (runs.length === 1) return text.last(text.tones[tones[0]!][0]);
  return text.lastN(
    runs.length,
    tones
      .map((tone) => {
        const count = counts.get(tone)!;
        const [one, many] = text.tones[tone];
        return `${count} ${count === 1 ? one : many}`;
      })
      .join(', '),
  );
}

/**
 * Whether a search word names the run by its number: `#84` finds every number
 * that starts so, as it is typed; without the sign only the whole number
 * counts, or „22“ would find a run by any of the digits in it.
 */
const namesRun = (run: Run, term: string) =>
  term.startsWith('#')
    ? `#${run.id}`.startsWith(term)
    : term === String(run.id);

export function visibleRuns(
  snapshot: Snapshot,
  accountId: string,
  query: string,
  filter: ActivityFilter,
): Run[] {
  const terms = searchTerms(query);
  // A hidden repository's runs stay out of every run list (ADR-0008), as do
  // those of an owner the account's filter leaves out (#108).
  const repos = new Map(
    snapshot.repos
      .filter(
        (r) =>
          r.selected &&
          (!accountId || r.accountId === accountId) &&
          !isHidden(snapshot.hiddenRepos, r) &&
          !isFilteredOut(snapshot.ownerFilters, r),
      )
      .map((r) => [r.id, r]),
  );
  return snapshot.runs
    .filter((run) => {
      const repo = repos.get(run.repoId);
      if (
        !repo ||
        (filter === 'active' && !isActive(run)) ||
        (filter === 'failed' && run.conclusion !== 'failure')
      )
        return false;
      if (filter === 'recent' && isActive(run)) return false;
      return matchesTerms(
        `${fullRepo(repo)} ${run.name} ${run.branch}`,
        terms.filter((term) => !namesRun(run, term)),
      );
    })
    .sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || byStart(a, b));
}

/**
 * The newest open run of a start target's workflow on its branch or tag: a
 * second start would run the same workflow twice.
 */
export function openRunFor(
  runs: readonly Run[],
  target: { repoId: string; workflowId: number; ref: string },
): Run | undefined {
  let newest: Run | undefined;
  for (const run of runs)
    if (
      isActive(run) &&
      run.repoId === target.repoId &&
      run.workflowId === target.workflowId &&
      run.branch === target.ref &&
      (!newest || byStart(run, newest) < 0)
    )
      newest = run;
  return newest;
}

/** Run time (ms) of the latest attempt, up to the last update. */
export const runTime = (run: Run) =>
  Date.parse(run.updatedAt) - Date.parse(runStart(run));

/**
 * A run time (ms) from an hour on, e.g. `2:05 h`, and from a day on in whole
 * hours, e.g. `25 h` (the same in every language); null below an hour.
 */
export function hours(time: number): string | null {
  const minutes = Math.floor(time / 60_000);
  if (!(minutes >= 60)) return null;
  const whole = Math.floor(minutes / 60);
  return whole < 24
    ? `${whole}:${String(minutes % 60).padStart(2, '0')} h`
    : `${whole} h`;
}

/** Run time as `m:ss min`, e.g. `0:42 min`, from an hour on as `hours`. */
export function duration(run: Run): string {
  const seconds = Math.max(0, Math.round(runTime(run) / 1000));
  const long = hours(seconds * 1000);
  if (long) return long;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} min`;
}
