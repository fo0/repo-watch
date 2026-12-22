import { tick } from 'svelte';
import { focusLost, hasDom, landing } from './focus';
import { m } from './i18n/index.svelte';
import { targetKey, validateDispatch } from './model';
import type { Notice } from './notices.svelte';
import type { Panel } from './panel.svelte';
import type { StartOptions } from './starts.svelte';
import type { DispatchRequest, DispatchTarget, Snapshot } from './types';

/** The favorites of one target, to notice when one is saved or removed. */
function favoritesOf(snapshot: Snapshot | null, target: DispatchTarget) {
  const key = targetKey(target);
  const pins = snapshot?.pins.filter((pin) => targetKey(pin) === key);
  return JSON.stringify(pins ?? []);
}

/**
 * Whether the target's favorites are still those of `asked`. The answer to a
 * question sends that start's request again, so it is off once a favorite of
 * the target was saved, removed or restored.
 */
export function sameFavorites(asked: Snapshot, target: DispatchTarget) {
  const favorites = favoritesOf(asked, target);
  return (now: Snapshot | null) => favoritesOf(now, target) === favorites;
}

/**
 * The banner's answer to a start that asks: one press sends it again as a
 * new start without those inputs, and the service checks everything anew.
 */
export function startQuestion(
  panel: Panel,
  leaveOut: string[],
  payload: DispatchRequest,
  options: StartOptions,
  same: ReturnType<typeof sameFavorites>,
): NonNullable<Notice['action']> {
  /**
   * As the start button: also off while a favorite is saved, maybe with other
   * values, after that, and once the request cannot go out, e.g. its
   * repository left. The text stays: it says that nothing was started.
   */
  const off = () =>
    panel.starts.gate(payload, 'favorite').reason ??
    (panel.templateBusy ? m().dispatch.dialog.savingFavorite : null) ??
    (same(panel.snapshot) ? null : m().dispatch.outcome.favoriteChanged) ??
    (panel.snapshot && validateDispatch(panel.snapshot, payload));
  const run = () => {
    if (off()) return;
    const next = { ...payload, leaveOut, requestId: crypto.randomUUID() };
    // Either way the start closes this notice first, so it is sent once.
    if (options.answer) options.answer(next);
    else
      void panel.starts.dispatch(
        next,
        options.label ? { label: options.label } : {},
      );
    if (hasDom()) void tick().then(() => focusLost() && landing()?.focus());
  };
  const label = m().dispatch.outcome.startWithout(leaveOut.length);
  return { label, off, run };
}
