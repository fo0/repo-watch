import type { PreferenceStorage } from './bridgeTypes';
import { localStore, readStored } from './storage';
import type { DispatchTarget } from './types';

/**
 * The branch or tag of each workflow's last accepted start, on this device:
 * the start dialog preselects it instead of the default branch. Nonsecret
 * (account ID, repository ID, workflow ID, ref), newest first, bounded.
 */
export const LAST_REFS_KEY = 'repowatch.lastRefs.v1';
export const LAST_REFS_LIMIT = 100;

type Workflow = Omit<DispatchTarget, 'ref'>;
type Entry = [workflow: string, ref: string];

const workflowKey = ({ accountId, repoId, workflowId }: Workflow) =>
  JSON.stringify([accountId, repoId, workflowId]);

const isEntry = (value: unknown): value is Entry =>
  Array.isArray(value) &&
  value.length === 2 &&
  typeof value[0] === 'string' &&
  typeof value[1] === 'string' &&
  value[1] !== '';

function entries(storage: Pick<PreferenceStorage, 'getItem'> | undefined) {
  const value = readStored(storage, LAST_REFS_KEY);
  return Array.isArray(value) ? value.filter(isEntry) : [];
}

/** The ref this workflow was last started on here, if any. */
export function lastRef(
  workflow: Workflow,
  storage: Pick<PreferenceStorage, 'getItem'> | undefined = localStore(),
): string | undefined {
  const key = workflowKey(workflow);
  return entries(storage).find(([item]) => item === key)?.[1];
}

/** Records an accepted start's ref; storage that refuses keeps the old state. */
export function rememberRef(
  target: DispatchTarget,
  storage: PreferenceStorage | undefined = localStore(),
) {
  if (!storage || !target.ref) return;
  const key = workflowKey(target);
  const rest = entries(storage).filter(([item]) => item !== key);
  try {
    storage.setItem(
      LAST_REFS_KEY,
      JSON.stringify([[key, target.ref], ...rest].slice(0, LAST_REFS_LIMIT)),
    );
  } catch {
    /* Blocked or full storage: the dialog falls back to the default branch. */
  }
}
