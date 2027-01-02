// How long a workflow usually runs, from the runs the panel already holds.
import { MINUTE } from './clock';
import { runElapsed } from './format';
import { byStart, runStart, runTime } from './runs';
import type { Run } from './types';

/** Fewer runs say nothing about a usual time; older ones say less and less. */
const MIN_RUNS = 3;
const MAX_RUNS = 10;

/** The usual run time (ms) of a run's workflow; null while unknown. */
export type UsualDuration = (
  run: Pick<Run, 'repoId' | 'workflowId'>,
) => number | null;

const scope = (run: Pick<Run, 'repoId' | 'workflowId'>) =>
  `${run.repoId}:${run.workflowId}`;

function median(times: number[]) {
  const sorted = [...times].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * The usual duration of every workflow in one snapshot: the median run time
 * of its newest successful runs on any branch. Worked out once here, so the
 * rows only look it up.
 */
export function usualDurations(runs: readonly Run[]): UsualDuration {
  const times = new Map<string, number[]>();
  // An unreadable time makes the run time NaN, which is not positive either.
  const finished = runs
    .filter(
      (run) =>
        run.status === 'completed' &&
        run.conclusion === 'success' &&
        runTime(run) > 0,
    )
    .sort(byStart);
  for (const run of finished) {
    const known = times.get(scope(run)) ?? [];
    if (known.length < MAX_RUNS)
      times.set(scope(run), [...known, runTime(run)]);
  }
  const usual = new Map(
    [...times]
      .filter(([, known]) => known.length >= MIN_RUNS)
      .map(([key, known]) => [key, median(known)]),
  );
  return (run) => usual.get(scope(run)) ?? null;
}

/**
 * How far an open run is, against the usual time (ms) of its workflow: 0 to
 * 1, full once that is over; null while the usual time, or the run's own, is
 * unknown.
 */
export function runProgress(
  run: Run,
  usual: number | null,
  now: number,
  live: boolean,
): number | null {
  const elapsed = runElapsed(run, now, live);
  if (!usual || Number.isNaN(elapsed)) return null;
  return Math.min(1, Math.max(0, elapsed / usual));
}

/**
 * When a running run should end (ms), by the usual time of its workflow; null
 * before it runs, once the usual time is over and while either is unknown.
 */
export function expectedEnd(
  run: Run,
  usual: number | null,
  now: number,
  live: boolean,
): number | null {
  const progress = runProgress(run, usual, now, live);
  if (run.status !== 'in_progress' || !usual || progress === null) return null;
  return progress < 1 ? Date.parse(runStart(run)) + usual : null;
}

/**
 * How far a running run is beyond the usual time of its workflow (ms), in the
 * whole minutes both are shown in, so the three times add up; null until that
 * is one, before the run runs and while either is unknown.
 */
export function overtime(
  run: Run,
  usual: number | null,
  now: number,
  live: boolean,
): number | null {
  if (run.status !== 'in_progress' || !usual) return null;
  const minutes = (time: number) => Math.floor(time / MINUTE);
  const over = minutes(runElapsed(run, now, live)) - minutes(usual);
  return over > 0 ? over * MINUTE : null;
}
