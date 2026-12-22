import type { NoticeTone } from './StatusBanners.svelte';
import type { Snapshot } from './types';

/** Key of the one general panel notice (refresh, settings, links). */
export const PANEL_NOTICE = 'panel';
/** Subtle success notices close on their own after this many milliseconds. */
export const SUCCESS_TIMEOUT = 3000;
const LIMIT = 4;

export interface Notice {
  id: number;
  /**
   * One notice per key: `PANEL_NOTICE` for general messages, a target key
   * per start result, so concurrent starts never overwrite each other.
   */
  key: string;
  text: string;
  tone: NoticeTone;
  /** An accepted start the banner can show in the Verlauf. */
  runId?: number | undefined;
  /** Account it is about: `action` and `runId` are offered only while it is shown. */
  accountId?: string;
  /**
   * One follow-up action, e.g. „Rückgängig“; `off` names why it cannot run
   * right now.
   */
  action?: { label: string; run: () => void; off?: () => string | null };
  /** Whether it still holds; a snapshot that ends it takes the notice along. */
  stands?: (snapshot: Snapshot | null) => boolean;
  /**
   * Closes after this many milliseconds; subtle notices default to
   * `SUCCESS_TIMEOUT`. Only a notice with an action waits while hovered or
   * focused. Warnings and errors stay until they are closed.
   */
  timeout?: number | undefined;
}

/** Banner notices of the panel, oldest first; successes are bounded. */
export class Notices {
  items = $state.raw<Notice[]>([]);
  #next = 0;

  /** Replaces the notice with the same key. */
  show(notice: Omit<Notice, 'id'>) {
    const entry: Notice = {
      ...notice,
      id: ++this.#next,
      timeout:
        notice.tone === 'subtle'
          ? (notice.timeout ?? SUCCESS_TIMEOUT)
          : undefined,
    };
    const items = [
      ...this.items.filter((item) => item.key !== notice.key),
      entry,
    ];
    // Over the limit, the oldest earlier success goes first; warnings and
    // errors stay until they are closed.
    while (items.length > LIMIT) {
      const oldest = items.findIndex(
        (item) => item.tone === 'subtle' && item !== entry,
      );
      if (oldest < 0) break;
      items.splice(oldest, 1);
    }
    this.items = items;
    return entry.id;
  }
  dismiss(id: number) {
    this.items = this.items.filter((item) => item.id !== id);
  }
  clear(key: string) {
    if (this.items.some((item) => item.key === key))
      this.items = this.items.filter((item) => item.key !== key);
  }
  /** Drops the start result that offered to show this run. */
  dismissRun(runId: number | null) {
    this.items = this.items.filter(
      (item) => !item.runId || item.runId !== runId,
    );
  }
  get(key: string) {
    return this.items.find((item) => item.key === key);
  }
}
