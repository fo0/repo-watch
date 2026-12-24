/** Where a popup menu opens and how it stays there. */

export interface Point {
  x: number;
  y: number;
}
type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

/**
 * The menu's top left corner: at the pointer, else under `owner` with their
 * right edges aligned; upwards when there is no room, always inside `panel`.
 */
export function menuCorner(
  panel: Box,
  owner: Box,
  { width, height }: { width: number; height: number },
  pointer: Point | null,
): { left: number; top: number } {
  const x = pointer?.x ?? owner.right - width;
  const below = pointer?.y ?? owner.bottom + 4;
  const above = (pointer?.y ?? owner.top - 4) - height;
  return {
    left: Math.max(panel.left + 8, Math.min(x, panel.right - 8 - width)),
    top:
      below + height <= panel.bottom - 8
        ? below
        : Math.max(panel.top + 8, above),
  };
}

export interface PlaceOptions {
  /** The menu button: gets focus back when the menu leaves with its owner. */
  trigger: HTMLElement | undefined;
  /** What the menu opens under and follows: the menu button unless given. */
  owner?: HTMLElement | undefined;
  /** Where the right click was; null opens the menu under its owner. */
  pointer: Point | null;
  onClose: () => void;
}

/**
 * Svelte action that places an open menu and keeps it at its owner while the
 * body scrolls or a row changes its place; once the owner is out of sight, or
 * the window changes its size, the menu closes. The menu is fixed to the
 * viewport inside the panel (`.placed-menu`), so the list's clipping and the
 * scrolling body never cut it off.
 */
export function place(
  node: HTMLElement,
  { trigger, owner = trigger, pointer, onClose }: PlaceOptions,
) {
  const position = (at: Point | null) => {
    const panel = node.closest('.tray')?.getBoundingClientRect();
    const box = owner?.getBoundingClientRect();
    if (!panel || !box) return;
    const size = { width: node.offsetWidth, height: node.offsetHeight };
    const { left, top } = menuCorner(panel, box, size, at);
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
  };
  position(pointer);
  const body = owner?.closest('.content');
  let top = owner?.getBoundingClientRect().top;
  /** Focus in the vanishing menu goes to its button, without scrolling the body. */
  const leave = () => {
    if (node.contains(document.activeElement))
      trigger?.focus({ preventScroll: true });
    onClose();
  };
  const follow = () => {
    const view = body?.getBoundingClientRect();
    const box = owner?.getBoundingClientRect();
    if (box?.top === top) return;
    top = box?.top;
    if (!view || !box || box.bottom < view.top || box.top > view.bottom)
      return leave();
    position(null);
  };
  body?.addEventListener('scroll', follow);
  window.addEventListener('resize', leave);
  const rows = new MutationObserver(follow);
  if (body) rows.observe(body, { childList: true, subtree: true });
  return {
    destroy() {
      body?.removeEventListener('scroll', follow);
      window.removeEventListener('resize', leave);
      rows.disconnect();
    },
  };
}
