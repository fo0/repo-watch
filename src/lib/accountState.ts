import type { AccountState, Snapshot } from './types';

/**
 * One account's freshness, connection and list completeness. The native
 * service sends a state per account, so a failing account no longer blocks
 * the others. Without one — the demo's „Alle Konten“ (''), no active
 * account, a snapshot that carries none — the snapshot's summary applies
 * and the list counts as complete. An account that never refreshed without
 * a failure has no time, and neither has a summary over one.
 */
export function accountState(
  snapshot: Snapshot,
  accountId: string,
): Required<Omit<AccountState, 'accountId' | 'updatedAt'>> & {
  updatedAt: string | undefined;
} {
  const own = snapshot.accountStates?.find(
    (state) => state.accountId === accountId,
  );
  return {
    stale: own ? own.stale : snapshot.stale,
    connectivity: own ? own.connectivity : snapshot.connectivity,
    updatedAt: (own ? own.updatedAt : snapshot.updatedAt) || undefined,
    reposTruncated: !!own?.reposTruncated,
  };
}
