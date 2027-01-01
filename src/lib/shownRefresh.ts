// A panel that is opened reads GitHub at once instead of after the interval.
import { accountState } from './accountState';
import type { Bridge } from './demo';
import type { Panel } from './panel.svelte';
import type { PageEvents } from './updateSchedule';

/**
 * Data younger than this is current enough, and no read follows another
 * sooner: going back and forth between two windows sends no burst.
 */
export const SHOWN_REFRESH_AFTER = 30_000;

/** What the read needs of the panel. */
export type ShownRefreshPort = Pick<
  Panel,
  'snapshot' | 'accountId' | 'refreshing' | 'mutating' | 'accept'
>;

/** A time in the future, after the clock was set back, is not recent. */
const recent = (at: number, now: number) =>
  now >= at && now - at < SHOWN_REFRESH_AFTER;

/**
 * Whether a shown panel reads GitHub: neither the last such read (`triedAt`)
 * nor the data of the account in view (`readAt`, NaN while it has no time) is
 * recent. A failed read counts as tried, so opening again sends nothing extra.
 */
export const shownRefreshDue = (readAt: number, triedAt: number, now: number) =>
  !recent(triedAt, now) && !recent(readAt, now);

/**
 * Refreshes when the panel is shown or focused and when the network comes
 * back while it is shown. Like the worker's refresh it says nothing of its
 * own: the rows and the footer's time follow. The first one waits
 * `SHOWN_REFRESH_AFTER`, as the worker reads everything right after the start.
 * Returns the cleanup.
 */
export function scheduleShownRefresh(
  panel: ShownRefreshPort,
  bridge: Pick<Bridge, 'refreshSnapshot'>,
  page: PageEvents = { document, window },
): () => void {
  let triedAt = Date.now();
  let disposed = false;
  const check = () => {
    const { snapshot, accountId } = panel;
    if (page.document.visibilityState !== 'visible') return;
    // Each of these answers with a snapshot of its own.
    if (!snapshot?.accounts.length || panel.refreshing || panel.mutating)
      return;
    const readAt = Date.parse(
      accountState(snapshot, accountId).updatedAt ?? '',
    );
    const now = Date.now();
    if (!shownRefreshDue(readAt, triedAt, now)) return;
    triedAt = now;
    bridge.refreshSnapshot().then(
      (value) => !disposed && panel.accept(value),
      () => {
        /* The worker reads again; the refresh button reports errors. */
      },
    );
  };
  page.document.addEventListener('visibilitychange', check);
  page.window.addEventListener('focus', check);
  page.window.addEventListener('online', check);
  return () => {
    disposed = true;
    page.document.removeEventListener('visibilitychange', check);
    page.window.removeEventListener('focus', check);
    page.window.removeEventListener('online', check);
  };
}
