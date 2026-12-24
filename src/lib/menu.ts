import { focusLost } from './focus';

/**
 * Keyboard and pointer behaviour of a popup menu (WAI-ARIA menu button
 * pattern): arrow keys, Home and End move focus between the items, Escape
 * closes and returns focus to the menu button, Tab closes and lets focus move
 * on from the button, and a click or focus outside closes the menu.
 */

/** Where focus goes when the menu opens. */
export type MenuFocus = 'first' | 'last';

/**
 * The item index a key moves focus to, wrapping at both ends, or null for a
 * key the menu leaves alone. `current` is -1 while no item has focus.
 */
export function menuIndex(
  key: string,
  current: number,
  count: number,
): number | null {
  if (count < 1) return null;
  switch (key) {
    case 'ArrowDown':
      return current < 0 ? 0 : (current + 1) % count;
    case 'ArrowUp':
      return current < 0 ? count - 1 : (current - 1 + count) % count;
    case 'Home':
    case 'PageUp':
      return 0;
    case 'End':
    case 'PageDown':
      return count - 1;
    default:
      return null;
  }
}

/** Arrow keys on the closed menu button open it; Enter and Space click it. */
export function openingFocus(key: string): MenuFocus | null {
  return key === 'ArrowDown' ? 'first' : key === 'ArrowUp' ? 'last' : null;
}

export interface MenuOptions {
  /** The menu button, or the row: Escape and Tab return focus to it. */
  trigger: HTMLElement | undefined;
  /** The item that receives focus when the menu opens. */
  initial?: MenuFocus;
  /** Closes the menu; called at most once per opening. */
  onClose: () => void;
}

/** Enabled items in document order. */
function items(node: HTMLElement) {
  return [
    ...node.querySelectorAll<HTMLElement>(
      '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]',
    ),
  ].filter(
    (item) =>
      item.getAttribute('aria-disabled') !== 'true' &&
      !(item instanceof HTMLButtonElement && item.disabled),
  );
}

/**
 * Svelte action for an open `role="menu"` element: focuses the first (or
 * last) enabled item, else the menu itself, and handles the keys and outside
 * interaction above. Escape calls `preventDefault`, so the panel's own Escape
 * handling skips that key press.
 */
export function menu(node: HTMLElement, options: MenuOptions) {
  let current = options;
  let closed = false;
  const inside = (target: EventTarget | null) =>
    target instanceof Node &&
    (node.contains(target) || !!current.trigger?.contains(target));
  const close = (refocus: boolean) => {
    if (closed) return;
    if (refocus) current.trigger?.focus();
    current.onClose();
    closed = true;
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
      return;
    }
    // Focus moves back to the button first, so the browser's own Tab step
    // continues from there instead of from an item that is about to vanish.
    if (event.key === 'Tab') {
      close(true);
      return;
    }
    const list = items(node);
    const active = document.activeElement;
    const next = menuIndex(
      event.key,
      list.findIndex((item) => item === active),
      list.length,
    );
    if (next === null) return;
    event.preventDefault();
    list[next]?.focus();
  };
  /**
   * A menu button toggles its menu itself, so a primary press on it is left to
   * it. Any other press on the trigger, a button or a row with its own action,
   * closes the menu, then does what it always does. A middle press moves no
   * focus by itself, so the trigger gets it here, without scrolling away under
   * the pointer.
   */
  const onPointer = ({ target, button }: PointerEvent) => {
    const { trigger } = current;
    const toggles = button === 0 && trigger?.hasAttribute('aria-haspopup');
    if (!toggles && target instanceof Node && trigger?.contains(target)) {
      trigger.focus({ preventScroll: true });
      close(false);
    } else if (!inside(target)) close(false);
  };
  /**
   * A menu whose row moves in its list loses focus in the middle of the page
   * update and gets it back at its end, so only then is it known whether
   * focus really left. Dropped with its item, it goes to the menu button; on
   * its way to another element, which gets it after this, it is left alone.
   */
  const onFocusOut = (event: FocusEvent) => {
    if (inside(event.relatedTarget)) return;
    queueMicrotask(() => {
      if (!document.hasFocus()) close(false);
      else if (!inside(document.activeElement))
        close(!event.relatedTarget && focusLost());
    });
  };
  node.addEventListener('keydown', onKey);
  node.addEventListener('focusout', onFocusOut);
  document.addEventListener('pointerdown', onPointer, true);
  const list = items(node);
  // Without an enabled item the menu itself takes the keys.
  ((current.initial === 'last' ? list.at(-1) : list[0]) ?? node).focus();
  return {
    update(next: MenuOptions) {
      current = next;
    },
    destroy() {
      closed = true;
      node.removeEventListener('keydown', onKey);
      node.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('pointerdown', onPointer, true);
    },
  };
}
