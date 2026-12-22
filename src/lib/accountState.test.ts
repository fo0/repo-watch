import { describe, expect, it } from 'vitest';
import { accountState } from './accountState';
import type { Snapshot } from './types';

const SUMMARY_TIME = '2026-11-01T08:00:00Z';
const snapshot = (extra: Partial<Snapshot>): Snapshot =>
  ({
    stale: false,
    connectivity: 'online',
    updatedAt: SUMMARY_TIME,
    ...extra,
  }) as Snapshot;

describe('accountState', () => {
  it('reads the state the service sent for the account', () => {
    const data = snapshot({
      stale: true,
      connectivity: 'offline',
      accountStates: [
        {
          accountId: 'a',
          stale: false,
          connectivity: 'online',
          updatedAt: '2026-11-01T09:30:00Z',
        },
        {
          accountId: 'b',
          stale: true,
          connectivity: 'offline',
          reposTruncated: true,
        },
      ],
    });
    expect(accountState(data, 'a')).toEqual({
      stale: false,
      connectivity: 'online',
      updatedAt: '2026-11-01T09:30:00Z',
      reposTruncated: false,
    });
    // Never refreshed without a failure: no time, not the summary's.
    expect(accountState(data, 'b')).toEqual({
      stale: true,
      connectivity: 'offline',
      updatedAt: undefined,
      reposTruncated: true,
    });
  });

  it('falls back to the summary without a state for the account', () => {
    const summary = {
      stale: true,
      connectivity: 'forbidden',
      updatedAt: SUMMARY_TIME,
      reposTruncated: false,
    };
    // A snapshot without states, e.g. from a labelled IPC mock.
    expect(
      accountState(snapshot({ stale: true, connectivity: 'forbidden' }), 'a'),
    ).toEqual(summary);
    // The demo's „Alle Konten“ and a native panel without an active account.
    const data = snapshot({
      stale: true,
      connectivity: 'forbidden',
      accountStates: [
        {
          accountId: 'a',
          stale: false,
          connectivity: 'online',
          reposTruncated: true,
        },
      ],
    });
    expect(accountState(data, '')).toEqual(summary);
    expect(accountState(data, 'unknown')).toEqual(summary);
    // The service sends an empty time while one of its accounts was never read.
    expect(accountState({ ...data, updatedAt: '' }, '').updatedAt).toBe(
      undefined,
    );
  });
});
