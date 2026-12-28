import { tick } from 'svelte';
import type { Bridge } from './demo';
import { focusLost, hasDom, landing, neighbourRow, rowToggle } from './focus';
import { errorMessage } from './format';
import { m } from './i18n/index.svelte';
import { validateDispatch } from './model';
import type { Panel } from './panel.svelte';
import { favoriteDraft, findFavorite, pinRequest } from './pins';
import type { DispatchRequest, Pin, Snapshot, Workflow } from './types';

/** How long „Rückgängig“ stays offered after a favorite was removed. */
export const UNDO_TIMEOUT = 8000;
/**
 * How long a favorite refuses another direct start after its last one
 * settled: a held key or a late second click must not send it again. Other
 * favorites, also of the same workflow and ref, stay startable.
 */
export const RESTART_COOLDOWN = 1500;
/** Runs a pin change under the panel's pin busy flag and view epoch. */
export type PinMutation = (run: () => Promise<void>) => Promise<void | null>;

const UNDO_PREFIX = 'pin:';

/** The same favorite in effect: same target and the same inputs. */
export function samePin(a: Pin, b: Pin) {
  const keys = Object.keys(a.inputs);
  return (
    a.accountId === b.accountId &&
    a.repoId === b.repoId &&
    a.workflowId === b.workflowId &&
    a.ref === b.ref &&
    keys.length === Object.keys(b.inputs).length &&
    keys.every((key) => key in b.inputs && a.inputs[key] === b.inputs[key])
  );
}

// Focus moves only where a removed or restored card would otherwise drop it
// to <body>.
const pinCard = (id: string) =>
  document.querySelector<HTMLElement>(`[data-pin-id="${CSS.escape(id)}"]`);
const enabled = (card: HTMLElement | null, selector = 'button') =>
  [...(card?.querySelectorAll<HTMLButtonElement>(selector) ?? [])].find(
    (button) => !button.disabled,
  );
/**
 * Where focus lands when no card is left: the favorites section's maximize
 * button on the overview, else the page's landing (the Favoriten title).
 */
const noCardLeft = () =>
  document.querySelector<HTMLElement>('[data-maximize="favorites"]') ??
  landing();
/** The „Rückgängig“ of an offer, while it is shown. */
const undoButton = (key: string) =>
  document.querySelector<HTMLElement>(
    `[data-notice="${CSS.escape(key)}"] .text-button`,
  );
/** The nearest other card in one direction, by its pin id. */
function sibling(card: HTMLElement, forward: boolean) {
  let next = forward ? card.nextElementSibling : card.previousElementSibling;
  while (next && !next.hasAttribute('data-pin-id'))
    next = forward ? next.nextElementSibling : next.previousElementSibling;
  return next?.getAttribute('data-pin-id') ?? null;
}

/**
 * Favorite changes from the views: heart toggles, removal with undo and
 * direct starts. They report in the banner, never in a dialog.
 */
export class Favorites {
  /** Saved or brought back lately: the overview shows them beyond its cap. */
  added = $state.raw(new Set<string>());
  #panel: Panel;
  #bridge: Bridge;
  #mutate: PinMutation;
  /**
   * Removed favorites that still offer „Rückgängig“, by notice key, with the
   * ids of the favorites kept at removal: only one added later re-adds it.
   */
  #removed = new Map<string, { pin: Pin; kept: Set<string> }>();
  /**
   * Favorite id → `performance.now()` until which its direct start stays
   * refused; monotonic, so a wall-clock jump never extends the wait.
   */
  #cooldown = new Map<string, number>();

  constructor(panel: Panel, bridge: Bridge, mutate: PinMutation) {
    this.#panel = panel;
    this.#bridge = bridge;
    this.#mutate = mutate;
  }

  /** The heart favorite of a workflow, matched by target and default inputs. */
  find = (workflow: Workflow) => findFavorite(this.#panel.snapshot, workflow);

  /** Resolves to 'incomplete' when the favorite needs input in the dialog. */
  toggle = async (workflow: Workflow): Promise<'incomplete' | void> => {
    const panel = this.#panel;
    if (!panel.snapshot || panel.pinsBusy) return;
    const existing = this.find(workflow);
    // Only the favorite's own target is locked while it starts.
    if (existing && panel.starts.isRunning(existing)) return;
    if (existing) return void (await this.remove(existing.id));
    const pin = favoriteDraft(panel.snapshot, workflow);
    if (!pin || panel.starts.isRunning(pin)) return;
    if (validateDispatch(panel.snapshot, { ...pin, requestId: 'favorite' }))
      return 'incomplete';
    await this.#change(
      () => this.#bridge.savePin(pin),
      () => {
        this.saved(pin);
        panel.showNotice(m().favorites.notices.saved(pin.label));
      },
      pin,
    );
  };

  /**
   * Removes at once and offers „Rückgängig“ for a few seconds. Focus on the
   * removed card moves to the next card, else to the favorites section; on a
   * heart that goes with its repository's workflows, to the repository's row
   * while a search still lists it, else to the next one.
   */
  remove = async (pinId: string) => {
    const pin = this.#panel.snapshot?.pins.find((item) => item.id === pinId);
    const card = hasDom() ? pinCard(pinId) : null;
    const active = hasDom() ? document.activeElement : null;
    const owned = !!card?.contains(active);
    const row = active?.closest('[data-repo-id]')?.getAttribute('data-repo-id');
    const nextRow = row ? neighbourRow(row) : null;
    const neighbours =
      card && owned ? [sibling(card, true), sibling(card, false)] : [];
    const done = await this.#change(
      () => this.#bridge.deletePin(pinId),
      () =>
        pin
          ? this.#offerUndo(pin)
          : this.#panel.showNotice(m().favorites.notices.removed),
      pin,
    );
    if (!(owned || row) || done === null) return;
    await tick();
    if (!focusLost()) return;
    if (row)
      return (rowToggle(row) ?? rowToggle(nextRow) ?? landing())?.focus();
    if (this.#panel.snapshot?.pins.some((item) => item.id === pinId))
      return enabled(pinCard(pinId), '[data-pin-remove]')?.focus();
    for (const id of neighbours) {
      const next = id ? pinCard(id) : null;
      const target = enabled(next, '[data-pin-remove]') ?? enabled(next);
      if (target) return target.focus();
    }
    noCardLeft()?.focus();
  };

  /**
   * Starts a favorite at once with its stored target and inputs. Resolves
   * nothing while its start is refused (`Starts.favoriteGate`: offline, the
   * uncertain lock, a running start …) or for `RESTART_COOLDOWN` after the
   * favorite's last direct start settled, and 'incomplete' when the stored
   * request would not pass validation: the start dialog completes it then.
   */
  launch = (pin: Pin): 'incomplete' | void => {
    const panel = this.#panel;
    if (!panel.snapshot || !panel.starts.favoriteGate(pin).canStart) return;
    const now = performance.now();
    for (const [id, until] of this.#cooldown)
      if (until <= now) this.#cooldown.delete(id);
    // Shortly after its last direct start settled, the favorite refuses quietly.
    if (this.#cooldown.has(pin.id)) return;
    const request = pinRequest(pin);
    if (validateDispatch(panel.snapshot, request)) return 'incomplete';
    this.#start(pin, request);
  };

  /** Sends one direct start, or the one that answers its question. */
  #start(pin: Pin, request: DispatchRequest) {
    void this.#panel.starts
      .dispatch(request, {
        label: pin.label,
        answer: (next) => this.#start(pin, next),
      })
      .finally(() =>
        this.#cooldown.set(pin.id, performance.now() + RESTART_COOLDOWN),
      );
  }

  /** A favorite was saved: an undo offer for the same favorite is moot. */
  saved(pin: Pin) {
    this.added = new Set(this.added).add(pin.id);
    for (const [key, removed] of this.#removed)
      if (this.#readds(removed, pin)) this.#forget(key);
  }

  /** Whether `pin` brings a removed favorite back: same id, or new and alike. */
  #readds(removed: { pin: Pin; kept: Set<string> }, pin: Pin) {
    return (
      pin.id === removed.pin.id ||
      (!removed.kept.has(pin.id) && samePin(pin, removed.pin))
    );
  }

  /** Drops every undo offer, e.g. when the active account changes. */
  clearUndo() {
    for (const key of this.#removed.keys()) this.#forget(key);
  }

  #forget(key: string) {
    this.#removed.delete(key);
    this.#panel.notices.clear(key);
  }

  #offerUndo(pin: Pin) {
    const panel = this.#panel;
    const key = `${UNDO_PREFIX}${pin.id}`;
    // Offers that closed on their own need no clearing any more.
    for (const known of this.#removed.keys())
      if (!panel.notices.get(known)) this.#removed.delete(known);
    const kept = new Set(panel.snapshot?.pins.map((item) => item.id));
    this.#offer(key, { pin, kept });
  }

  #offer(key: string, removed: { pin: Pin; kept: Set<string> }) {
    this.#removed.set(key, removed);
    this.#panel.notices.show({
      key,
      text: m().favorites.notices.removedNamed(removed.pin.label),
      tone: 'subtle',
      timeout: UNDO_TIMEOUT,
      action: { label: m().common.undo, run: () => void this.#undo(key) },
    });
  }

  async #undo(key: string) {
    const panel = this.#panel;
    const removed = this.#removed.get(key);
    if (panel.pinsBusy || !removed) return;
    const { pin } = removed;
    this.#forget(key);
    // Saved again meanwhile: a second save would duplicate it.
    const existing = panel.snapshot?.pins.find((item) =>
      this.#readds(removed, item),
    );
    if (existing) {
      panel.showNotice(m().favorites.notices.alreadySaved);
      return this.#focusAfterUndo(key, existing.id);
    }
    // A second try replaces the error of the first one.
    panel.error = '';
    // The identical favorite: same id, label and inputs.
    const done = await this.#change(
      () => this.#bridge.savePin(pin),
      () => {
        this.saved(pin);
        panel.showNotice(m().favorites.notices.restored(pin.label));
      },
      pin,
      () => this.#offer(key, removed),
    );
    if (done !== null) await this.#focusAfterUndo(key, pin.id);
  }

  /**
   * Focus left with the undo button goes back to it when it is offered again
   * after a failure, else to the card, else the section.
   */
  async #focusAfterUndo(key: string, pinId: string) {
    if (!hasDom()) return;
    await tick();
    if (focusLost())
      (undoButton(key) ?? enabled(pinCard(pinId)) ?? noCardLeft())?.focus();
  }

  /**
   * A mutation always accepts its own answer; it reports only in the view of
   * the account it was made in. A failure is told in any view, as nothing else
   * shows it: elsewhere by a notice that names the favorite.
   */
  #change = (
    run: () => Promise<Snapshot>,
    report: () => void,
    pin: Pin | undefined,
    failed?: () => void,
  ) =>
    this.#mutate(async () => {
      const panel = this.#panel;
      const account = panel.accountId;
      try {
        panel.accept(await run());
        if (panel.accountId === account) report();
      } catch (cause) {
        const message = errorMessage(cause);
        if (panel.accountId === account) {
          panel.error = message;
          failed?.();
        } else if (pin)
          panel.notices.show({
            key: `${UNDO_PREFIX}${pin.id}`,
            text: `${pin.label}: ${message}`,
            tone: 'warning',
          });
      }
    });
}
