import { ARM_MS } from './armedConfirm.svelte';

/**
 * How long rows keep their places after the user last did something in them.
 * Longer than „Abbrechen?“ waits, so the confirming press finds the button it
 * was aimed at.
 */
export const STEADY_MS = ARM_MS + 1000;

/** Whether the user is at work in a list: its rows then keep their places. */
export class SteadyRows {
  held = $state(false);
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** `performance.now()` when the hold ends unless the user does more. */
  #until = 0;

  /** One timer that waits for the rest, not a new one with every move. */
  #check = () => {
    const rest = this.#until - performance.now();
    this.held = rest > 0;
    if (this.held) this.#timer = setTimeout(this.#check, rest);
  };
  #hold = () => {
    this.#until = performance.now() + STEADY_MS;
    if (!this.held) this.#check();
  };
  /** These press what has the focus; other keys only move it. */
  #key = ({ key }: KeyboardEvent) => {
    if (key === 'Enter' || key === ' ') this.#hold();
  };
  #release = () => {
    clearTimeout(this.#timer);
    this.held = false;
  };
  /** A finger leaves with every tap, so only the mouse ends the hold. */
  #leave = ({ pointerType }: PointerEvent) => {
    if (pointerType === 'mouse') this.#release();
  };

  /** Action for the element the rows are in. */
  watch = (node: HTMLElement) => {
    const work = ['pointermove', 'pointerdown', 'pointerup', 'wheel'];
    for (const type of work)
      node.addEventListener(type, this.#hold, { passive: true });
    node.addEventListener('keydown', this.#key);
    node.addEventListener('pointerleave', this.#leave);
    return {
      destroy: () => {
        for (const type of work) node.removeEventListener(type, this.#hold);
        node.removeEventListener('keydown', this.#key);
        node.removeEventListener('pointerleave', this.#leave);
        this.#release();
      },
    };
  };
}

/**
 * Sorted rows in the order last shown. One that was not shown then goes behind
 * the row it follows in the sorted list, the first one to the top.
 */
export function keepOrder<T>(
  sorted: T[],
  shown: string[],
  id: (row: T) => string,
): T[] {
  const place = new Map(shown.map((id, index) => [id, index]));
  const at = (row: T) => place.get(id(row));
  const rows = sorted
    .filter((row) => at(row) !== undefined)
    .sort((a, b) => at(a)! - at(b)!);
  sorted.forEach((row, index) => {
    if (at(row) === undefined)
      rows.splice(rows.indexOf(sorted[index - 1]!) + 1, 0, row);
  });
  return rows;
}
