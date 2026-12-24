// How many rows a section of the overview shows.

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
