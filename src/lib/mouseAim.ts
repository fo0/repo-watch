// Which button the user brought the mouse onto. Rows come and go with their
// runs: a button that came to stand under a mouse at rest was not aimed at.

/** A hand that only presses moves the mouse less than this, in CSS pixels. */
const STILL = 4;
/** How long the list may go on moving after a turn of the wheel. */
const SCROLL_MS = 1000;
/** The buttons that start or stop a run at once (`RunStop`). */
const BUTTON = '.run-stop-slot > button';

/** What the mouse was last brought onto, null for anything else. */
let aimed: Element | null = null;
/** Where the mouse was then; outside the window at first. */
let x = -1;
let y = -1;
/** `performance.now()` of the last turn of the wheel. */
let scrolled = -Infinity;

function bring(button: Element | null, event: PointerEvent) {
  aimed = button;
  x = event.clientX;
  y = event.clientY;
}

/**
 * For `pointermove` and `pointerover` of the window. The browser sends the
 * second one also when something else comes to stand under a mouse at rest.
 */
export function trackMouse(event: PointerEvent) {
  const { target, clientX, clientY, pointerType } = event;
  if (pointerType !== 'mouse') return;
  const button = target instanceof Element ? target.closest(BUTTON) : null;
  const moved =
    Math.hypot(clientX - x, clientY - y) >= STILL ||
    // A slow mouse crosses the edge of a button in a smaller step: the button
    // is not where the mouse came from.
    (button && !button.contains(document.elementFromPoint(x, y)));
  const scrolling = performance.now() - scrolled < SCROLL_MS;
  if (moved || scrolling || button === aimed) bring(button, event);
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
