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
 * Whether the question of a start still stands in a later snapshot. Its
 * answer sends the request of that start again, so the question ends once a
 * favorite of the target was saved, removed or restored, and with its account.
 */
export function questionStands(
  asked: Snapshot,
  target: DispatchTarget,
): NonNullable<Notice['stands']> {
  const favorites = favoritesOf(asked, target);
  return (now) =>
    !!now?.accounts.some((account) => account.id === target.accountId) &&
    favoritesOf(now, target) === favorites;
}

/**
 * The banner's answer to a start that asks: one press sends it again as a
 * new start without those inputs, and the service checks everything anew.
 */
export function startQuestion(
  panel: Panel,
  leaveOut: string[],
  payload: DispatchRequest,
  { label, answer }: StartOptions,
  stands: NonNullable<Notice['stands']>,
): Pick<Notice, 'action' | 'stands'> {
  /**
   * As the start button: also off while a favorite is saved, maybe with other
   * values, and once the request cannot go out, e.g. its repository left.
   */
  const off = () =>
    panel.starts.gate(payload, 'favorite').reason ??
    (panel.templateBusy ? m().dispatch.dialog.savingFavorite : null) ??
    (panel.snapshot && validateDispatch(panel.snapshot, payload));
  const run = () => {
    if (off() || !stands(panel.snapshot)) return;
    const next = { ...payload, leaveOut, requestId: crypto.randomUUID() };
    // Either way the start closes this notice first, so it is sent once.
    if (answer) answer(next);
    else void panel.starts.dispatch(next, label ? { label } : {});
    if (hasDom()) void tick().then(() => focusLost() && landing()?.focus());
  };
  return {
    stands,
    action: {
      label: m().dispatch.outcome.startWithout(leaveOut.length),
      off,
      run,
    },
  };
}
