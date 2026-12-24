import { describe, expect, it, vi } from 'vitest';
import fixture from '../../fixtures/demo.json';
import { runAccess, runKey } from './runAccess';
import type { Snapshot } from './types';

// Synthetic fixtures only.
const ACCOUNT = 'demo-personal';
const setUp = (patch: Partial<Snapshot> = {}, data = true) => {
  const snapshot = { ...(structuredClone(fixture) as Snapshot), ...patch };
  const showRun = vi.fn();
  const access = runAccess(data ? snapshot : null, ACCOUNT, {
    canCancel: () => true,
    isCancelling: () => false,
    cancel: () => {},
    showRun,
  });
  return { access, showRun, run: snapshot.runs[0]! };
};

describe('runAccess', () => {
  it('opens a run that the Verlauf lists, whatever it was filtered by', () => {
    const { access, showRun, run } = setUp();
    access.show(run)!();
    expect(showRun).toHaveBeenCalledExactlyOnceWith(run.id);
  });

  it('has nothing to open for a run the Verlauf does not list', () => {
    const { access, run } = setUp();
    // The same number in another repository is another run.
    expect(access.show({ ...run, repoId: 'demo-extra' })).toBeNull();
    expect(runKey(run)).toBe('demo-personal-kit:8401');
    const hidden = setUp({
      hiddenRepos: [
        {
          accountId: ACCOUNT,
          repoId: run.repoId,
          owner: 'demo-dev',
          name: 'launch-kit-demo',
        },
      ],
    });
    expect(hidden.access.show(run)).toBeNull();
    expect(setUp({}, false).access.show(run)).toBeNull();
  });
});
