import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { minuteClock, MINUTE, PROGRESS_TICK, progressClock } from './clock';

const START = Date.parse('2026-11-01T12:00:00Z');

describe('progressClock', () => {
  beforeEach(() => void vi.useFakeTimers({ now: START }));
  afterEach(() => void vi.useRealTimers());

  it('ticks once per step for all its readers and stops with the last', () => {
    const seen: number[] = [];
    const first = progressClock.subscribe((value) => seen.push(value));
    const second = progressClock.subscribe(() => {});
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(2 * PROGRESS_TICK);
    expect(seen.slice(-2)).toEqual([
      START + PROGRESS_TICK,
      START + 2 * PROGRESS_TICK,
    ]);
    first();
    expect(vi.getTimerCount()).toBe(1);
    second();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('runs apart from the minute clock, which keeps its own pace', () => {
    const minutes: number[] = [];
    const stopMinutes = minuteClock.subscribe((value) => minutes.push(value));
    const before = minutes.length;
    const stop = progressClock.subscribe(() => {});
    vi.advanceTimersByTime(MINUTE - 1);
    expect(minutes).toHaveLength(before);
    vi.advanceTimersByTime(1);
    expect(minutes.at(-1)).toBe(START + MINUTE);
    stop();
    expect(vi.getTimerCount()).toBe(1);
    stopMinutes();
  });
});
