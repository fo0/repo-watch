import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARM_MS, ArmedConfirm, CONFIRM_GUARD_MS } from './armedConfirm.svelte';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** The part of a key press `keydown` reads; the unit tests have no DOM. */
const press = (key: string, repeat = false) => {
  const event = { key, repeat, preventDefault: vi.fn() };
  return event as typeof event & KeyboardEvent;
};

describe('ArmedConfirm', () => {
  it('runs the action on the second press only and disarms after a while', () => {
    const confirm = new ArmedConfirm<number>();
    let ran = 0;
    confirm.press(1, 1, () => ran++);
    expect(confirm.is(1)).toBe(true);
    vi.advanceTimersByTime(CONFIRM_GUARD_MS);
    // Another key re-arms instead of running.
    confirm.press(2, 1, () => ran++);
    expect([confirm.is(1), confirm.is(2), ran]).toEqual([false, true, 0]);
    vi.advanceTimersByTime(CONFIRM_GUARD_MS);
    confirm.press(2, 1, () => ran++);
    expect([confirm.is(2), ran]).toEqual([false, 1]);
    confirm.press(3, 1, () => ran++);
    vi.advanceTimersByTime(ARM_MS - 1);
    expect(confirm.is(3)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(confirm.is(3)).toBe(false);
  });

  it('ignores a confirming press right after arming, stays armed and keeps its window', () => {
    const confirm = new ArmedConfirm<number>();
    let ran = 0;
    confirm.press(1, 1, () => ran++);
    vi.advanceTimersByTime(CONFIRM_GUARD_MS - 1);
    confirm.press(1, 1, () => ran++);
    expect([confirm.is(1), ran]).toEqual([true, 0]);
    // The ignored press neither shortens nor extends the 4 s.
    vi.advanceTimersByTime(ARM_MS - CONFIRM_GUARD_MS);
    expect(confirm.is(1)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(confirm.is(1)).toBe(false);
  });

  it('ignores the second click of a slow double-click; the next one confirms', () => {
    const confirm = new ArmedConfirm<number>();
    let ran = 0;
    confirm.press(1, 1, () => ran++);
    // Windows' default double-click time is 500 ms.
    vi.advanceTimersByTime(499);
    confirm.press(1, 1, () => ran++);
    expect([confirm.is(1), ran]).toEqual([true, 0]);
    // Set to a longer time, the system still counts this one as the second.
    vi.advanceTimersByTime(300);
    confirm.press(1, 2, () => ran++);
    expect([confirm.is(1), ran]).toEqual([true, 0]);
    vi.advanceTimersByTime(300);
    confirm.press(1, 1, () => ran++);
    expect([confirm.is(1), ran]).toEqual([false, 1]);
  });

  it('takes a confirming key press or assistive click, which reports no count', () => {
    const confirm = new ArmedConfirm<number>();
    let ran = 0;
    confirm.press(1, 0, () => ran++);
    vi.advanceTimersByTime(CONFIRM_GUARD_MS);
    confirm.press(1, 0, () => ran++);
    expect([confirm.is(1), ran]).toEqual([false, 1]);
  });

  it('swallows the repeats of a held Enter and disarms on Escape', () => {
    const confirm = new ArmedConfirm<number>();
    confirm.press(1, 1, () => {});
    const [first, held] = [press('Enter'), press('Enter', true)];
    confirm.keydown(first, 1);
    confirm.keydown(held, 1);
    // Prevented, a key press never becomes a click on its button.
    expect(first.preventDefault).not.toHaveBeenCalled();
    expect(held.preventDefault).toHaveBeenCalled();
    expect(confirm.is(1)).toBe(true);
    const escape = press('Escape');
    // Another button's key leaves this one armed and the key alone.
    confirm.keydown(escape, 2);
    expect(escape.preventDefault).not.toHaveBeenCalled();
    confirm.keydown(escape, 1);
    expect(escape.preventDefault).toHaveBeenCalled();
    expect(confirm.is(1)).toBe(false);
  });
});
