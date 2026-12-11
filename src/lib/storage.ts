import type { PreferenceStorage } from './bridgeTypes';

/** The page's localStorage; undefined where reading it throws (blocked site data). */
export function localStore(): PreferenceStorage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * The JSON value stored under `key`: null when missing, undefined when the
 * storage cannot be read or holds no valid JSON. Callers validate the result.
 */
export function readStored(
  storage: Pick<PreferenceStorage, 'getItem'> | undefined,
  key: string,
): unknown {
  try {
    return JSON.parse(storage?.getItem(key) ?? 'null');
  } catch {
    return undefined;
  }
}
