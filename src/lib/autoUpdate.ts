import type { PreferenceStorage } from './bridgeTypes';
import { readStored } from './storage';
import type { AutoUpdate } from './types';

/** Automatic updates are on unless the user turned them off (ADR-0011). */
export const AUTO_UPDATE_DEFAULT = true;
export const AUTO_UPDATE_KEY = 'repowatch.demo.autoUpdate.v1';

/** What the panel knows about the user right now, for an automatic install. */
export interface Activity {
  /** The panel window may be on screen (the shell's `panel_shown`). */
  panelShown: boolean;
  /** The page holds the keyboard focus. */
  focused: boolean;
  /** A dialog is open; its form may hold unsaved input. */
  dialogOpen: boolean;
  /** A user operation is in flight: a start, a release, a settings or favorite change. */
  operating: boolean;
}

/**
 * The one rule for „the app is idle“: nobody looks at the panel, it has no
 * focus, no dialog is open and nothing the user started is still running.
 * Only then may an automatic update restart the app.
 */
export function isIdle(activity: Activity): boolean {
  return (
    !activity.panelShown &&
    !activity.focused &&
    !activity.dialogOpen &&
    !activity.operating
  );
}

const STABLE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** A canonical stable `MAJOR.MINOR.PATCH` as numbers, or null. */
function parts(version: string): number[] | null {
  const match = STABLE.exec(version);
  if (!match) return null;
  const numbers = match.slice(1).map(Number);
  return numbers.every(Number.isSafeInteger) ? numbers : null;
}

/** Whether `version` is a stable version newer than `than`; null `than` is older than all. */
export function newerVersion(version: string, than: string | null): boolean {
  const own = parts(version);
  if (!own) return false;
  const other = than === null ? null : parts(than);
  // An unreadable record blocks nothing; the shell decides the same way.
  if (!other) return true;
  for (let index = 0; index < 3; index += 1) {
    const difference = own[index]! - other[index]!;
    if (difference) return difference > 0;
  }
  return false;
}

/**
 * The loop guard: the setting is on and `version` is newer than the last
 * automatic attempt. An attempted version that still is not installed falls
 * back to the manual offer; a newer one may install automatically again.
 */
export function autoInstallAllowed(
  setting: AutoUpdate,
  version: string,
): boolean {
  return setting.enabled && newerVersion(version, setting.attempted);
}

/** The setting as read from the shell; anything else turns it off. */
export function validAutoUpdate(value: unknown): AutoUpdate | null {
  if (typeof value !== 'object' || value === null) return null;
  const { enabled, attempted } = value as Record<string, unknown>;
  if (typeof enabled !== 'boolean') return null;
  return {
    enabled,
    attempted: typeof attempted === 'string' ? attempted : null,
  };
}

/** The browser demo's setting: memory and, when allowed, storage. It never installs. */
export function demoAutoUpdate(storage?: PreferenceStorage) {
  const stored = readStored(storage, AUTO_UPDATE_KEY);
  let enabled = typeof stored === 'boolean' ? stored : AUTO_UPDATE_DEFAULT;
  const current = (): Promise<AutoUpdate> =>
    Promise.resolve({ enabled, attempted: null });
  return {
    autoUpdate: current,
    setAutoUpdate(next: boolean): Promise<AutoUpdate> {
      enabled = next;
      try {
        storage?.setItem(AUTO_UPDATE_KEY, JSON.stringify(enabled));
      } catch {
        /* The value still applies for this session. */
      }
      return current();
    },
  };
}
