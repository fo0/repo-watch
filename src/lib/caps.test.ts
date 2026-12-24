import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GUARD_MS } from './armedConfirm.svelte';
import { SteadyCap, capped } from './caps';

const letters = (text: string) => [...text];
/** Upper case stands for a row with an open run. */
const open = (row: string) => row !== row.toLowerCase();
const shown = (rows: string, cap: number) =>
  capped(letters(rows), cap, open).join('');

describe('capped', () => {
  it('keeps the first rows up to the cap', () => {
    expect(shown('abcdef', 4)).toBe('abcd');
    expect(shown('abc', 4)).toBe('abc');
    expect(shown('', 4)).toBe('');
  });
  it('adds later rows with an open run on top of the cap, in their place', () => {
    expect(shown('abcdefGhI', 4)).toBe('abcdGI');
    expect(shown('abCdefG', 4)).toBe('abCdG');
  });
  it('gives a row with an open run below the cap no other place', () => {
    expect(shown('abCdef', 4)).toBe('abCd');
    expect(shown('ABCDef', 4)).toBe('ABCD');
  });
  it('shows a single row left over instead of „+1 weitere“', () => {
    expect(shown('abcde', 4)).toBe('abcde');
    expect(shown('abcdeF', 4)).toBe('abcdeF');
  });
});

describe('SteadyCap', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const id = (row: string) => row.toLowerCase();
  const setup = () => {
    const cap = new SteadyCap<string>(2, id, open);
    const show = (rows: string, held = false) =>
      cap.show(letters(rows), held).join('');
    return { cap, show };
  };

  it('goes by the runs at first and after the hold, by what was shown during it', () => {
    const { show } = setup();
    expect(show('abcdE', true)).toBe('abE');
    expect(show('abCde', true)).toBe('abe');
    expect(show('abCde')).toBe('abC');
  });

  it('shows at once what the user removes, adds or brings back', () => {
    const { show } = setup();
    show('abcdeF');
    expect(show('abcdF', true)).toBe('abF');
    // One left over is shown as well.
    expect(show('bcdF', true)).toBe('bcdF');
    expect(show('bcdeFG', true)).toBe('bcFG');
  });

  /** The rows a press does not count on yet. */
  const moving = (cap: SteadyCap<string>) =>
    letters('abcdefg')
      .filter((row) => !cap.settled(row))
      .join('');

  it('is unsettled for a while where a run moved a row, not above it', () => {
    const { cap, show } = setup();
    show('abcdefG');
    expect(moving(cap)).toBe('');
    // A run in view or a refresh without one moves nothing.
    show('aBcdefG');
    show('abcdefG');
    expect(moving(cap)).toBe('');
    expect(show('abcDefG')).toBe('abDG');
    expect(moving(cap)).toBe('dg');
    vi.advanceTimersByTime(GUARD_MS - 1);
    expect(moving(cap)).toBe('dg');
    vi.advanceTimersByTime(1);
    expect(moving(cap)).toBe('');
    expect(show('abcdefG')).toBe('abG');
    expect(moving(cap)).toBe('g');
  });

  it('is unsettled below a row that went without the user', () => {
    const { cap } = setup();
    const show = (rows: string, own: string) =>
      cap.show(letters(rows), false, own).join('');
    expect(show('abcDefg', 'mine')).toBe('abD');
    expect(show('acDefg', 'mine')).toBe('acD');
    expect(moving(cap)).toBe('c');
    vi.advanceTimersByTime(GUARD_MS);
    expect(show('cDefg', 'mine without a')).toBe('cD');
    expect(moving(cap)).toBe('');
  });

  it('stays settled when the user removes a row or searches', () => {
    const { cap, show } = setup();
    show('abcDe');
    show('acDe');
    expect(cap.all(letters('acDe')).join('')).toBe('acDe');
    // After a search the runs count anew, also during a hold.
    expect(show('Acdef', true)).toBe('Ac');
    expect(moving(cap)).toBe('');
  });
});
