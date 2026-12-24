// How many rows a section of the overview shows.
import { GUARD_MS } from './armedConfirm.svelte';

/** Rows per section before „+N weitere“ leads to its page. */
export const CAPS = { favorites: 6, repos: 10 } as const;

/**
 * The rows a capped section shows: the first `cap`, and every later one that
 * is `open` (it has an open run), all in their own order. An open run is never
 * behind „+N weitere“, and running gives no row another place. A single row
 * left over is shown as well: „+1 weitere“ would take the same room.
 */
export function capped<T>(
  rows: T[],
  cap: number,
  open: (row: T) => boolean,
): T[] {
  const shown = rows.filter((row, index) => index < cap || open(row));
  return rows.length - shown.length === 1 ? rows : shown;
}

/** A capped section whose rows come and go with their runs, but not at once. */
export class SteadyCap<T> {
  #cap: number;
  #id: (row: T) => string;
  #open: (row: T) => boolean;
  /** Which rows were lifted over the cap when last shown. */
  #lifted = new Map<string, boolean>();
  /** What the user made of the section, and the rows last shown by place. */
  #own = '';
  #places: string[] = [];
  /** `performance.now()` when a refresh last put a row in another place. */
  #movedAt = new Map<string, number>();

  constructor(cap: number, id: (row: T) => string, open: (row: T) => boolean) {
    this.#cap = cap;
    this.#id = id;
    this.#open = open;
  }

  /**
   * The rows to show (`capped`). While `held`, a row stays lifted, or not, as
   * it was; one that was not there yet goes by its run. `own` changes with
   * what the user makes of the section: where a row goes then is no surprise.
   */
  show(rows: T[], held: boolean, own = rows.map(this.#id).join()): T[] {
    const known = held ? this.#lifted : null;
    this.#lifted = new Map(
      rows.map((row) => {
        const id = this.#id(row);
        return [id, known?.get(id) ?? this.#open(row)];
      }),
    );
    const shown = capped(
      rows,
      this.#cap,
      (row) => !!this.#lifted.get(this.#id(row)),
    );
    const places = shown.map(this.#id);
    if (own === this.#own)
      places.forEach((id, place) => {
        if (id !== this.#places[place])
          this.#movedAt.set(id, performance.now());
      });
    this.#own = own;
    this.#places = places;
    return shown;
  }

  /** Every row, as a search shows them; afterwards the section starts anew. */
  all(rows: T[]): T[] {
    this.#lifted.clear();
    this.#own = '';
    this.#places = [];
    return rows;
  }

  /**
   * Whether a row has stood long enough for a press to be aimed at it: right
   * after it moved, its button may stand where the pointer meant another one.
   */
  settled = (row: T) =>
    performance.now() - (this.#movedAt.get(this.#id(row)) ?? -Infinity) >=
    GUARD_MS;
}
