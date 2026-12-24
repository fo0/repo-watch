// Which button the user brought the mouse onto. Rows come and go with their
// runs: a button that came to stand under a mouse at rest was not aimed at.

/** A hand that only presses moves the mouse less than this, in CSS pixels. */
const STILL = 4;
/** How long the list may go on moving after a turn of the wheel. */
const SCROLL_MS = 1000;

/**
 * What a mouse on `target` aims at: the whole button that starts or stops a run
 * (`RunStop`), else the very element.
 */
const aimOf = (target: EventTarget | null) =>
  target instanceof Element
    ? (target.closest('.run-stop-slot > button') ?? target)
    : null;

/** What the mouse was last brought onto. */
let aimed: Element | null = null;
/** Where the mouse was then; outside the window at first. */
let x = -1;
let y = -1;
/** `performance.now()` of the last turn of the wheel. */
let scrolled = -Infinity;

function bring(onto: Element | null, event: PointerEvent) {
  aimed = onto;
  x = event.clientX;
  y = event.clientY;
}

/**
 * For `pointermove` and `pointerover` of the window. The mouse is followed in
 * its smallest steps, over the edge of a button too, while what it was brought
 * onto still stands there. Once something else does, a row moved and not the
 * mouse: then only a clear move or the wheel counts.
 */
export function trackMouse(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return;
  if (
    Math.hypot(event.clientX - x, event.clientY - y) >= STILL ||
    performance.now() - scrolled < SCROLL_MS ||
    aimOf(document.elementFromPoint(x, y)) === aimed
  )
    bring(aimOf(event.target), event);
}

export const trackWheel = () => void (scrolled = performance.now());

/**
 * Whether a press was aimed at its button. After one that was not, the button
 * shows that it did not count: whoever presses again means it.
 */
export function aimedAt(event: PointerEvent & { currentTarget: Element }) {
  if (event.pointerType !== 'mouse') return true;
  const meant = event.currentTarget === aimed;
  bring(event.currentTarget, event);
  return meant;
}
