import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARM_MS } from './armedConfirm.svelte';
import { STEADY_MS, SteadyRows, keepOrder } from './steadyRows.svelte';

describe('SteadyRows', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** The unit tests have no DOM: an event target stands in for the list. */
  function setup() {
    const rows = new SteadyRows();
    const node = new EventTarget();
    const { destroy } = rows.watch(node as HTMLElement);
    const does = (type: string, patch: object = { pointerType: 'mouse' }) =>
      node.dispatchEvent(Object.assign(new Event(type), patch));
    return { rows, destroy, does };
  }

  it('holds for longer than „Abbrechen?“ waits', () => {
    expect(STEADY_MS).toBeGreaterThan(ARM_MS);
  });

  for (const type of ['pointermove', 'pointerdown', 'pointerup', 'wheel'])
    it(`holds from a ${type} on until the pointer rested, with one timer`, () => {
      const { rows, does } = setup();
      expect(rows.held).toBe(false);
      does(type);
      expect(rows.held).toBe(true);
      vi.advanceTimersByTime(STEADY_MS - 1);
      for (let again = 0; again < 5; again++) does(type);
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(STEADY_MS - 1);
      expect(rows.held).toBe(true);
      vi.advanceTimersByTime(1);
      expect(rows.held).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

  it('ends at once when the mouse leaves, not with a finger or a pen', () => {
    const { rows, does } = setup();
    for (const type of ['touch', 'pen']) {
      does('pointerdown', { pointerType: type });
      does('pointerleave', { pointerType: type });
      expect(rows.held).toBe(true);
    }
    does('pointerleave');
    expect([rows.held, vi.getTimerCount()]).toEqual([false, 0]);
    does('pointermove');
    vi.advanceTimersByTime(STEADY_MS - 1);
    expect(rows.held).toBe(true);
  });

  it('holds with a key that presses, not with one that moves on', () => {
    for (const [key, held] of [
      ['Enter', true],
      [' ', true],
      ['Tab', false],
      ['F5', false],
    ] as const) {
      const { rows, destroy, does } = setup();
      does('keydown', { key });
      expect([key, rows.held]).toEqual([key, held]);
      destroy();
    }
  });

  it('leaves neither a hold nor a timer behind', () => {
    const { rows, destroy, does } = setup();
    does('pointermove');
    destroy();
    does('pointermove');
    does('keydown', { key: 'Enter' });
    expect([rows.held, vi.getTimerCount()]).toEqual([false, 0]);
  });
});

describe('keepOrder', () => {
  const keep = (sorted: string, shown: string) =>
    keepOrder([...sorted], [...shown], (row) => row).join('');

  it('keeps the rows in the order last shown, without those that left', () => {
    expect(keep('dbca', 'abcd')).toBe('abcd');
    expect(keep('dba', 'abcd')).toBe('abd');
    expect(keep('', 'abcd')).toBe('');
  });
  it('puts a new row behind the one it follows in the sorted list', () => {
    expect(keep('dxba', 'abcd')).toBe('abdx');
    expect(keep('dxyba', 'abcd')).toBe('abdxy');
    expect(keep('xdba', 'abcd')).toBe('xabd');
    expect(keep('cab', '')).toBe('cab');
  });
  it('leaves the sorted list as it is', () => {
    const sorted = ['b', 'x', 'a'];
    keepOrder(sorted, ['a', 'b'], (row) => row);
    expect(sorted).toEqual(['b', 'x', 'a']);
  });
});
