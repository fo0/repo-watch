import { describe, expect, it } from 'vitest';
import type { Run } from './types';
import {
  expectedEnd,
  overtime,
  runProgress,
  usualDurations,
} from './usualDuration';

// Synthetic runs only.
const MINUTE = 60_000;
const START = Date.parse('2026-11-01T08:00:00Z');
const iso = (time: number) => new Date(time).toISOString();
/** A successful run that started `index` hours before START. */
const run = (index: number, minutes: number, patch: Partial<Run> = {}): Run => {
  const start = START - index * 60 * MINUTE;
  return {
    id: 1000 - index,
    repoId: 'usual-repo',
    workflowId: 1,
    name: 'Build',
    branch: 'main',
    status: 'completed',
    conclusion: 'success',
    createdAt: iso(start),
    updatedAt: iso(start + minutes * MINUTE),
    htmlUrl: '',
    ...patch,
  };
};
const scope = { repoId: 'usual-repo', workflowId: 1 };
const minutes = (runs: Run[], of = scope) => {
  const usual = usualDurations(runs)(of);
  return usual === null ? null : usual / MINUTE;
};

describe('usual duration', () => {
  it('is the median of odd and even counts, in any order and on any branch', () => {
    const runs = [run(3, 30), run(1, 12), run(2, 10, { branch: 'v1' })];
    expect(minutes(runs)).toBe(12);
    expect(minutes([...runs, run(4, 14)])).toBe(13);
  });

  it('is unknown below three runs', () => {
    expect(minutes([])).toBeNull();
    expect(minutes([run(1, 12), run(2, 12)])).toBeNull();
  });

  it('counts finished, successful runs only', () => {
    const others = [
      run(1, 99, { conclusion: 'failure' }),
      run(2, 99, { conclusion: 'cancelled' }),
      run(3, 99, { conclusion: null }),
      run(4, 99, { status: 'in_progress', conclusion: null }),
      run(5, 99, { status: 'stuck', conclusion: null }),
    ];
    const good = [run(6, 5), run(7, 6)];
    expect(minutes([...others, ...good])).toBeNull();
    expect(minutes([...others, ...good, run(8, 7)])).toBe(6);
  });

  it('keeps repositories and workflows apart', () => {
    const runs = [run(1, 5), run(2, 5), run(3, 5)];
    const other = { repoId: 'other-repo', workflowId: 1 };
    const checks = { repoId: 'usual-repo', workflowId: 2 };
    runs.push(run(4, 9, other), run(5, 9, checks));
    expect(minutes(runs)).toBe(5);
    expect(minutes(runs, other)).toBeNull();
    expect(minutes(runs, checks)).toBeNull();
  });

  it('looks at the ten newest runs by start', () => {
    const newest = Array.from({ length: 10 }, (_, index) => run(index, 4));
    const older = Array.from({ length: 11 }, (_, index) => run(20 + index, 60));
    expect(minutes([...older, ...newest])).toBe(4);
  });

  it('counts a re-run from its latest attempt', () => {
    // First created three days ago, run again for 8 minutes today.
    const rerun = run(1, 8, {
      createdAt: iso(START - 72 * 60 * MINUTE),
      startedAt: iso(START - 60 * MINUTE),
    });
    expect(minutes([rerun, run(2, 8), run(3, 8)])).toBe(8);
  });

  it('leaves out unreadable and non-positive times, also for the cap', () => {
    const broken = [
      run(1, 5, { updatedAt: 'kein Datum' }),
      run(2, 5, { createdAt: '' }),
      run(3, 5, { startedAt: 'kein Datum' }),
      run(4, 0),
      run(5, -5),
      ...Array.from({ length: 6 }, (_, index) => run(6 + index, 0)),
    ];
    expect(minutes([...broken, run(20, 5), run(21, 5)])).toBeNull();
    expect(minutes([...broken, run(20, 5), run(21, 6), run(22, 7)])).toBe(6);
  });
});

describe('run progress', () => {
  const open = run(0, 0, { status: 'in_progress', conclusion: null });
  const after = (elapsed: number, usual: number | null) =>
    runProgress(open, usual && usual * MINUTE, START + elapsed * MINUTE, true);

  it('is the share of the usual time, never below none or above all', () => {
    expect(after(6, 12)).toBe(0.5);
    expect(after(12, 12)).toBe(1);
    expect(after(40, 12)).toBe(1);
    // GitHub's clock may be ahead of this one.
    expect(after(-1, 12)).toBe(0);
  });

  it('is unknown without a usual time', () => {
    expect(after(6, null)).toBeNull();
    expect(after(6, 0)).toBeNull();
  });

  it('is unknown while the run’s start is unreadable', () => {
    const unreadable = { ...open, createdAt: 'kein Datum' };
    expect(runProgress(unreadable, 12 * MINUTE, START, true)).toBeNull();
  });
});

describe('expected end', () => {
  const running = run(0, 0, { status: 'in_progress', conclusion: null });
  const end = (elapsed: number, usual: number | null, open = running) => {
    const at = expectedEnd(
      open,
      usual && usual * MINUTE,
      START + elapsed * MINUTE,
      true,
    );
    return at === null ? null : (at - START) / MINUTE;
  };

  it('is the usual time after the start of the latest attempt', () => {
    expect(end(6, 12)).toBe(12);
    const rerun = { ...running, startedAt: iso(START + 5 * MINUTE) };
    expect(end(6, 12, rerun)).toBe(17);
  });

  it('is unknown once the usual time is over', () => {
    expect(end(12, 12)).toBeNull();
    expect(end(40, 12)).toBeNull();
  });

  it('is unknown before the run runs, without a usual time or a start', () => {
    expect(end(6, 12, { ...running, status: 'queued' })).toBeNull();
    expect(end(6, 12, { ...running, status: 'waiting' })).toBeNull();
    expect(end(6, null)).toBeNull();
    expect(end(6, 12, { ...running, createdAt: 'kein Datum' })).toBeNull();
  });
});

describe('overtime', () => {
  const running = run(0, 0, { status: 'in_progress', conclusion: null });
  const over = (elapsed: number, usual: number | null, open = running) => {
    const time = overtime(
      open,
      usual && usual * MINUTE,
      START + elapsed * MINUTE,
      true,
    );
    return time === null ? null : time / MINUTE;
  };

  it('is the difference of the minutes shown, from one on', () => {
    expect(over(20, 12)).toBe(8);
    expect(over(13, 12)).toBe(1);
    // „16 min“ against „12 min“ reads as 4, though 3:40 min have passed.
    expect(over(16.33, 12.66)).toBe(4);
    expect(over(12.9, 12.1)).toBeNull();
  });

  it('never stands beside an expected end', () => {
    for (let elapsed = 0; elapsed < 30; elapsed += 0.25) {
      const now = START + elapsed * MINUTE;
      const usual = 12.6 * MINUTE;
      const both = [expectedEnd, overtime].map((of) =>
        of(running, usual, now, true),
      );
      expect(both).toContain(null);
    }
  });

  it('counts from the latest attempt', () => {
    const rerun = { ...running, startedAt: iso(START + 5 * MINUTE) };
    expect(over(20, 12, rerun)).toBe(3);
  });

  it('is unknown before the run runs, without a usual time or a start', () => {
    expect(over(20, 12, { ...running, status: 'queued' })).toBeNull();
    expect(over(20, 12, { ...running, status: 'waiting' })).toBeNull();
    expect(over(20, null)).toBeNull();
    expect(over(20, 12, { ...running, createdAt: 'kein Datum' })).toBeNull();
  });
});
