import { describe, expect, it } from 'vitest';
import fixture from '../../fixtures/demo.json';
import { runDuration, runMoment } from './format';
import { lastRun } from './repoActivity';
import { duration, historyRuns, openRunFor, recentRuns } from './runs';
import type { Run, Snapshot } from './types';

// Synthetic: first created three days ago, re-run today under the same id.
const NOW = Date.parse('2026-10-31T10:05:00Z');
const REPO = 'demo-personal-kit';
const run = (id: number, createdAt: string, patch: Partial<Run> = {}): Run => ({
  id,
  repoId: REPO,
  workflowId: 101,
  name: 'CI',
  branch: 'main',
  status: 'completed',
  conclusion: 'success',
  createdAt,
  updatedAt: createdAt,
  htmlUrl: '',
  ...patch,
});
const rerun = (patch: Partial<Run> = {}) =>
  run(1, '2026-10-28T10:00:00Z', {
    startedAt: '2026-10-31T10:00:00Z',
    updatedAt: '2026-10-31T10:04:00Z',
    ...patch,
  });
const open = { status: 'in_progress', conclusion: null } as const;

describe('re-runs', () => {
  it('count from the start of their latest attempt', () => {
    expect(runDuration(rerun(open), NOW, true)).toBe('5 min');
    expect(runMoment(rerun(open), NOW).datetime).toBe('2026-10-31T10:00:00Z');
    expect(duration(rerun())).toBe('4:00 min');
  });

  it('are the last run and lead every order of a repository', () => {
    const runs = [run(2, '2026-10-30T10:00:00Z'), rerun()];
    expect(lastRun({ runs, workflows: [] }, REPO)?.at).toBe(
      '2026-10-31T10:00:00Z',
    );
    expect(recentRuns({ runs }, REPO, 2).map((cell) => cell?.id)).toEqual([
      2, 1,
    ]);
    const target = { repoId: REPO, workflowId: 101, ref: 'main' };
    expect(
      openRunFor(
        runs.map((item) => ({ ...item, ...open })),
        target,
      )?.id,
    ).toBe(1);
  });

  it('stay in the capped history ahead of runs that started before them', () => {
    const data = structuredClone(fixture) as Snapshot;
    data.runs = Array.from({ length: 50 }, (_, index) =>
      run(100 + index, new Date(NOW - (index + 60) * 60_000).toISOString()),
    );
    data.runs.push(rerun());
    const history = historyRuns(data, '', '', 'all');
    expect(history).toHaveLength(50);
    expect(history[0]!.id).toBe(1);
  });

  it('read their creation while an older cache names no start', () => {
    const old = rerun();
    delete old.startedAt;
    expect(duration(old)).toBe('4324:00 min');
  });
});
