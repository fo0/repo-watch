import { describe, expect, it } from 'vitest';
import { capped } from './caps';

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
