// How many rows a section of the overview shows.

/** Rows per section before „+N weitere“ leads to its page. */
export const CAPS = { favorites: 6, repos: 10 } as const;

/**
 * The rows a capped section shows: the first `cap`, and every later one that
 * is `open` (it has an open run), all in their own order. An open run is never
 * behind „+N weitere“, and running gives no row another place.
 */
export const capped = <T>(
  rows: readonly T[],
  cap: number,
  open: (row: T) => boolean,
): T[] => rows.filter((row, index) => index < cap || open(row));
