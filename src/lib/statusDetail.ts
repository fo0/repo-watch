// The tooltip of a repository row's status: which runs it speaks of.
import { runDuration } from './format';
import { m } from './i18n/index.svelte';
import { openRuns, statusLabel, STRIP_CELLS } from './runs';
import type { Run } from './types';

/** Runs the tooltip lists before it counts the rest. */
const LISTED = STRIP_CELLS;

/**
 * The open runs, one per line in the order they speak for the row, else the
 * latest one: its workflow, number, status and branch. A stuck one also says
 * why it stays. Undefined while no run is known.
 */
export function statusDetail(
  runs: readonly Run[],
  latest: Run | undefined,
  now: number,
  live: boolean,
): string | undefined {
  const text = m().runs.row;
  const line = (run: Run, since = '') =>
    `${run.name} #${run.id} · ${statusLabel(run)}${since} · ${run.branch}`;
  const open = openRuns(runs);
  if (open.length) {
    // „+1 weitere“ would take the line of the run it stands for.
    const listed = open.length === LISTED + 1 ? open.length : LISTED;
    const lines = open
      .slice(0, listed)
      .map((run) => line(run, ` ${text.since(runDuration(run, now, live))}`));
    const rest = open.length - lines.length;
    return [...lines, ...(rest ? [m().shell.sections.more(rest)] : [])].join(
      '\n',
    );
  }
  if (!latest) return undefined;
  return latest.status === 'stuck'
    ? `${line(latest)}\n${text.stuckHint}`
    : line(latest);
}
