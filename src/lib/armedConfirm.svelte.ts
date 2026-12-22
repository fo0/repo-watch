/** How long an armed button waits for the confirming click. */
export const ARM_MS = 4000;
/**
 * How long after arming a click does not count yet: the second one of a
 * double-click comes before anyone could have read the question.
 */
export const CONFIRM_GUARD_MS = 400;

/**
 * Two clicks on the same button for an action that cannot be taken back,
 * such as cancelling a run: the first arms it, the second within `ARM_MS`
 * runs the action. Waiting, another key or leaving the button disarms it.
 * The button wires `press` to its click and `keydown` to its key presses.
 */
export class ArmedConfirm<K> {
  armed = $state<K | null>(null);
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** `performance.now()` of arming; a wall-clock jump never confirms. */
  #armedAt = 0;

  is = (key: K) => this.armed === key;

  press = (key: K, action: () => void) => {
    if (this.armed !== key) {
      clearTimeout(this.#timer);
      this.armed = key;
      this.#armedAt = performance.now();
      this.#timer = setTimeout(this.disarm, ARM_MS);
      return;
    }
    if (performance.now() - this.#armedAt < CONFIRM_GUARD_MS) return;
    this.disarm();
    action();
  };

  /**
   * A held Enter clicks again and again: only its first press counts. Escape
   * disarms the button at once and focus stays; the prevented key never
   * reaches the panel, which would leave the page.
   */
  keydown = (event: KeyboardEvent, key: K) => {
    if (event.key === 'Enter' && event.repeat) event.preventDefault();
    if (event.key !== 'Escape' || !this.is(key)) return;
    event.preventDefault();
    this.disarm();
  };

  disarm = () => {
    clearTimeout(this.#timer);
    this.armed = null;
  };
}
