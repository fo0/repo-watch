import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from '../../fixtures/demo.json';
import {
  SHOWN_REFRESH_AFTER,
  scheduleShownRefresh,
  shownRefreshDue,
  type ShownRefreshPort,
} from './shownRefresh';
import type { Snapshot } from './types';

// Synthetic fixtures only.
const START = Date.UTC(2026, 11, 7, 8, 0);
const LATER = START + SHOWN_REFRESH_AFTER;

describe('shownRefreshDue', () => {
  it('reads again once both the data and the last read are old enough', () => {
    expect(shownRefreshDue(START, START, LATER)).toBe(true);
    expect(shownRefreshDue(START + 1, START, LATER)).toBe(false);
    expect(shownRefreshDue(START, START + 1, LATER)).toBe(false);
  });

  it('reads data without a time, and after the clock was set back', () => {
    expect(shownRefreshDue(NaN, START, LATER)).toBe(true);
    expect(shownRefreshDue(LATER, LATER, START)).toBe(true);
  });
});

describe('scheduleShownRefresh', () => {
  const page = () => ({
    document: Object.assign(new EventTarget(), {
      visibilityState: 'visible' as DocumentVisibilityState,
    }),
    window: new EventTarget(),
  });
  const setUp = (patch: Partial<ShownRefreshPort> = {}) => {
    const snapshot = {
      ...(structuredClone(fixture) as Snapshot),
      updatedAt: new Date(START).toISOString(),
    };
    const panel = {
      snapshot,
      accountId: 'demo-personal',
      refreshing: false,
      mutating: false,
      accept: vi.fn<(value: Snapshot) => void>(),
      ...patch,
    };
    const refreshSnapshot = vi.fn(() => Promise.resolve(snapshot));
    const at = page();
    const stop = scheduleShownRefresh(panel, { refreshSnapshot }, at);
    const focus = () => at.window.dispatchEvent(new Event('focus'));
    return { panel, refreshSnapshot, at, stop, focus, snapshot };
  };

  beforeEach(() => void vi.useFakeTimers({ now: START }));
  afterEach(() => void vi.useRealTimers());

  it('leaves the start to the worker, then reads once per opening', async () => {
    const { panel, refreshSnapshot, focus, at, snapshot } = setUp();
    vi.setSystemTime(LATER - 1);
    focus();
    expect(refreshSnapshot).not.toHaveBeenCalled();
    vi.setSystemTime(LATER);
    // A panel that is shown also gets the focus.
    at.document.dispatchEvent(new Event('visibilitychange'));
    focus();
    expect(refreshSnapshot).toHaveBeenCalledOnce();
    await vi.waitFor(() =>
      expect(panel.accept).toHaveBeenCalledExactlyOnceWith(snapshot),
    );
  });

  it('follows the time of the account in view, not the oldest one', () => {
    const { panel, snapshot, refreshSnapshot, focus } = setUp();
    snapshot.accountStates = [
      {
        accountId: 'demo-personal',
        stale: false,
        connectivity: 'online',
        updatedAt: new Date(LATER - 1000).toISOString(),
      },
    ];
    vi.setSystemTime(LATER);
    focus();
    expect(refreshSnapshot).not.toHaveBeenCalled();
    panel.accountId = 'demo-work';
    focus();
    expect(refreshSnapshot).toHaveBeenCalledOnce();
  });

  it('reads when the network comes back, but never for a hidden panel', () => {
    const { refreshSnapshot, at } = setUp();
    vi.setSystemTime(LATER);
    at.document.visibilityState = 'hidden';
    at.window.dispatchEvent(new Event('online'));
    at.document.dispatchEvent(new Event('visibilitychange'));
    expect(refreshSnapshot).not.toHaveBeenCalled();
    at.document.visibilityState = 'visible';
    at.window.dispatchEvent(new Event('online'));
    expect(refreshSnapshot).toHaveBeenCalledOnce();
  });

  it('waits after a failed read like after any other', async () => {
    const { panel, refreshSnapshot, focus } = setUp();
    refreshSnapshot.mockRejectedValueOnce(new Error('offline'));
    vi.setSystemTime(LATER);
    focus();
    await Promise.resolve();
    vi.setSystemTime(LATER + SHOWN_REFRESH_AFTER - 1);
    focus();
    expect(refreshSnapshot).toHaveBeenCalledOnce();
    vi.setSystemTime(LATER + SHOWN_REFRESH_AFTER);
    focus();
    expect(refreshSnapshot).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(panel.accept).toHaveBeenCalledOnce());
  });

  it.each([
    ['before the first snapshot', { snapshot: null }],
    ['during a refresh', { refreshing: true }],
    ['during a change', { mutating: true }],
  ])('reads nothing %s', (_, patch) => {
    const { refreshSnapshot, focus } = setUp(patch);
    vi.setSystemTime(LATER);
    focus();
    expect(refreshSnapshot).not.toHaveBeenCalled();
  });

  it('reads nothing without an account', () => {
    const { snapshot, refreshSnapshot, focus } = setUp();
    snapshot.accounts = [];
    vi.setSystemTime(LATER);
    focus();
    expect(refreshSnapshot).not.toHaveBeenCalled();
  });

  it('stops with the panel and drops what is still on its way', async () => {
    const { panel, refreshSnapshot, focus, stop } = setUp();
    vi.setSystemTime(LATER);
    focus();
    stop();
    await Promise.resolve();
    await Promise.resolve();
    expect(panel.accept).not.toHaveBeenCalled();
    vi.setSystemTime(LATER + SHOWN_REFRESH_AFTER);
    focus();
    expect(refreshSnapshot).toHaveBeenCalledOnce();
  });
});
