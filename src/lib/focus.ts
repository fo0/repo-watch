export interface TrapFocusOptions {
  /**
   * Element that receives focus when the dialog closes. Chained dialogs pass
   * the opener of the first dialog so focus returns there, not to a button of
   * a dialog that no longer exists.
   */
  returnFocus?: (() => HTMLElement | null | undefined) | undefined;
}

/** Focus was dropped (the focused element was removed or made inert). */
export function focusLost() {
  const active = document.activeElement;
  return !active || active === document.body || !active.isConnected;
}

/**
 * Where focus lands when nothing better is left: the search field on the
 * overview, the title of a maximized section page. Exactly one element per
 * page carries `data-focus-landing`.
 */
export function landing() {
  return document.querySelector<HTMLElement>('[data-focus-landing]');
}

/**
 * The close button of the notice next to this one, after it first: never its
 * action, which a press meant for closing would run.
 */
export function neighbourNotice(node: HTMLElement) {
  for (const sibling of [node.nextElementSibling, node.previousElementSibling])
    if (sibling?.matches('.notice-banner'))
      return sibling.querySelector<HTMLElement>('.icon-button');
  return null;
}

/**
 * Where focus goes when the notice holding it closes: the neighbour found
 * while it was still listed, if it is still there, else the page's landing.
 * The search field scrolls with the list: focus alone never pulls the list up.
 */
export function focusAfterNotice(neighbour: HTMLElement | null) {
  if (neighbour?.isConnected) neighbour.focus();
  else landing()?.focus({ preventScroll: true });
}

/** For a notice's buttons: a held key that closed another one leaves this alone. */
export function ignoreHeld(event: KeyboardEvent) {
  if (event.repeat && (event.key === 'Enter' || event.key === ' '))
    event.preventDefault();
}

/**
 * The second click of a double-click on a button that takes its row away (a
 * notice's ×, a favorite's heart): the next row stands there by then. Only
 * that one, so clicking on still takes them all.
 */
export const secondClick = (event: MouseEvent) => event.detail === 2;

/** The repository listed after (else before) a repository, by its id. */
export function neighbourRow(repoId: string) {
  const row = document.querySelector(`[data-repo-id="${CSS.escape(repoId)}"]`);
  return (
    [row?.nextElementSibling, row?.previousElementSibling]
      .map((item) => item?.getAttribute('data-repo-id'))
      .find(Boolean) ?? null
  );
}
/** The toggle of a repository's row. */
export const rowToggle = (repoId: string | null) =>
  repoId
    ? document.querySelector<HTMLElement>(
        `[data-repo-id="${CSS.escape(repoId)}"] .repository-toggle`,
      )
    : null;

/** Focus moves only in the panel; the unit tests run without a DOM. */
export const hasDom = () => typeof document !== 'undefined';

/** Removed or disabled elements cannot take focus back. */
export function usable(target: Element | null | undefined) {
  return (
    !!target?.isConnected &&
    !(target instanceof HTMLButtonElement && target.disabled)
  );
}

/** Whether any part of a control shows in the scrolling page body. */
export function inView(node: HTMLElement) {
  const view = node.closest('.content')?.getBoundingClientRect();
  const box = node.getBoundingClientRect();
  return !view || (box.bottom > view.top && box.top < view.bottom);
}

/**
 * Keeps focus in a list whose rows change: a row that moves leaves the page
 * for a moment, which drops focus to the page, and a button that is switched
 * off drops it a frame later. Called before the update; the result runs after
 * it and focuses what `find` answered with for the focused control. The list
 * scrolls along only if that control was in view: a row the user scrolled away
 * from never pulls the list to it.
 */
export function holdFocus(
  find: (
    active: HTMLElement,
  ) => (() => HTMLElement | null | undefined) | undefined,
): () => void {
  const active = hasDom() ? document.activeElement : null;
  const target = active instanceof HTMLElement ? find(active) : undefined;
  if (!target) return () => {};
  const follow = inView(active as HTMLElement);
  return () => {
    if (focusLost() || !usable(document.activeElement))
      target()?.focus({ preventScroll: !follow });
  };
}

/**
 * For `holdFocus` in a list whose rows carry `key`, as a row's open menu does:
 * the focused control while it can take focus, else `control` of its row, also
 * when that is drawn anew, else of the nearest row left, the next ones first,
 * else the page's landing. Undefined while focus is in none of the rows.
 */
export function nearestRow(
  active: HTMLElement,
  key: 'data-run' | 'data-repo-id' | 'data-pin-id',
  control: string,
) {
  const id = (row: Element) => row.getAttribute(key);
  // Another list may show the same run: only rows with this control count.
  const listed = () =>
    [...document.querySelectorAll(`[${key}]`)].filter((row) =>
      row.querySelector(control),
    );
  const own = active.closest(`[${key}]`);
  const ids = listed().map(id);
  const at = own ? ids.indexOf(id(own)) : -1;
  if (at < 0) return undefined;
  const near = [...ids.slice(at), ...ids.slice(0, at).reverse()];
  return () => {
    if (usable(active)) return active;
    const left = new Map(listed().map((row) => [id(row), row]));
    const next = near.find((id) => left.has(id)) ?? null;
    return left.get(next)?.querySelector<HTMLElement>(control) ?? landing();
  };
}

/**
 * Restores focus once the page behind the dialog is interactive again: the
 * dialog's `destroy()` runs while the background is still `inert`, where
 * `focus()` is silently ignored. An opener that was removed or disabled
 * meanwhile (e.g. by a running start) hands focus to the page's landing.
 * Never steals focus that was placed deliberately in the meantime, and
 * leaves it to a dialog that replaced this one.
 */
function restoreFocus(target: HTMLElement | null | undefined, frames = 3) {
  if (!focusLost()) return;
  if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
  const next = usable(target) ? target : landing();
  if (!next) return;
  if (next.closest('[inert]')) {
    if (frames > 0)
      requestAnimationFrame(() => restoreFocus(target, frames - 1));
    return;
  }
  next.focus();
}

/**
 * After „Im Verlauf anzeigen“: focuses the expanded run's toggle, or the
 * page's landing while the run is not listed yet. Its details and actions,
 * below the toggle, come into view too.
 */
export function focusRevealedRun() {
  const toggle = document.querySelector<HTMLElement>(
    '.run button[aria-expanded="true"]',
  );
  (toggle ?? landing())?.focus();
  toggle?.closest('.run')?.scrollIntoView({ block: 'nearest' });
}

/** A small modal focus loop, including focus restoration when the dialog closes. */
export function trapFocus(node: HTMLElement, options: TrapFocusOptions = {}) {
  const active = document.activeElement;
  const previous = active instanceof HTMLElement ? active : null;
  let returnFocus = options.returnFocus;
  const focusable = () =>
    [
      ...node.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, a[href], [tabindex="0"]',
      ),
    ].filter(
      (item) =>
        !item.closest('details:not([open])') || item.tagName === 'SUMMARY',
    );
  queueMicrotask(() => (focusable()[0] ?? node).focus());
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Tab') return;
    const items = focusable();
    const first = items[0];
    const last = items.at(-1);
    if (!first || !last) {
      event.preventDefault();
      node.focus();
      return;
    }
    if (
      event.shiftKey &&
      (document.activeElement === first || document.activeElement === node)
    ) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  node.addEventListener('keydown', onKey);
  return {
    update(next: TrapFocusOptions = {}) {
      returnFocus = next.returnFocus;
    },
    destroy() {
      node.removeEventListener('keydown', onKey);
      const target = returnFocus?.() ?? previous;
      // Runs after the current flush, when `inert` has been lifted.
      queueMicrotask(() => restoreFocus(target));
    },
  };
}
