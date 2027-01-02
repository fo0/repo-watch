import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from './i18n/index.svelte';
import { statusDetail } from './statusDetail';
import type { Run } from './types';

// Synthetic runs only.
const NOW = Date.parse('2026-11-01T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
/** A run that started `minutes` ago and was last updated a minute later. */
const run = (id: number, minutes: number, patch: Partial<Run> = {}): Run => ({
  id,
  repoId: 'repo',
  workflowId: 7,
  name: 'Release',
  branch: 'main',
  status: 'completed',
  conclusion: 'success',
  createdAt: ago(minutes),
  updatedAt: ago(minutes - 1),
  htmlUrl: '',
  ...patch,
});
const open = (status: Run['status']) => ({ status, conclusion: null });
const detail = (runs: Run[], latest = runs[0], live = true) =>
  statusDetail(runs, latest, NOW, live);

describe('status detail', () => {
  afterEach(() => setLocale('de'));

  it('names the run that ended last, whatever started after it', () => {
    const failed = run(1, 90, { conclusion: 'failure', branch: 'v2' });
    expect(detail([run(2, 30), failed], failed)).toBe(
      'Release #1 · Fehlgeschlagen · v2',
    );
    setLocale('en');
    expect(detail([failed])).toBe('Release #1 · Failed · v2');
  });

  it('lists the open runs in the order they speak for the row, before any ended one', () => {
    const runs = [
      run(1, 1),
      run(2, 3, open('queued')),
      run(3, 6, { ...open('in_progress'), name: 'Build', branch: 'v2' }),
    ];
    expect(detail(runs)).toBe(
      'Build #3 · Läuft seit 6 min · v2\nRelease #2 · Eingereiht seit 3 min · main',
    );
    // The demo's runs stand still.
    expect(detail(runs, runs[0], false)).toMatch(
      /^Build #3 · Läuft seit 1 min/,
    );
  });

  it('counts the open runs beyond eight, a single one is listed as well', () => {
    const queued = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        run(index + 1, 5, open('queued')),
      );
    const lines = (count: number) => detail(queued(count))!.split('\n');
    expect(lines(9)).toHaveLength(9);
    expect(lines(9).at(-1)).toContain('#1 ');
    expect(lines(11)).toHaveLength(9);
    expect(lines(11).at(-1)).toBe('+3 weitere');
  });

  it('says why a stuck run stays, and nothing without a run', () => {
    expect(detail([run(1, 3000, open('stuck'))])).toMatch(
      /^Release #1 · Hängt · main\nSeit über 24 h eingereiht/,
    );
    expect(detail([])).toBeUndefined();
  });
});
