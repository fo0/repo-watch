import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_UPDATE_DEFAULT,
  AUTO_UPDATE_KEY,
  type Activity,
  autoInstallAllowed,
  demoAutoUpdate,
  isIdle,
  newerVersion,
  validAutoUpdate,
} from './autoUpdate';
import type { PreferenceStorage } from './bridgeTypes';
import { Updater } from './updater.svelte';

// Labelled IPC mock: the updater reaches the shell only through ipc.ts.
const ipc = vi.hoisted(() => ({
  call: vi.fn<(command: string, args?: unknown) => Promise<unknown>>(),
}));
vi.mock('./ipc', () => ({
  call: ipc.call,
  channel: <T>(onMessage: (message: T) => void) => ({ onMessage }),
}));

const IDLE: Activity = {
  panelShown: false,
  focused: false,
  dialogOpen: false,
  operating: false,
};
const VERSION = '2026.1101.905';
const UPDATE = { version: VERSION, notes: '', date: null };

describe('isIdle', () => {
  it('is idle only when nobody looks, nothing is open and nothing runs', () => {
    expect(isIdle(IDLE)).toBe(true);
    for (const key of Object.keys(IDLE) as (keyof Activity)[])
      expect(isIdle({ ...IDLE, [key]: true }), key).toBe(false);
  });
});

describe('the loop guard', () => {
  it('compares stable versions numerically and never trusts anything else', () => {
    expect(newerVersion(VERSION, null)).toBe(true);
    expect(newerVersion(VERSION, VERSION)).toBe(false);
    expect(newerVersion('2026.1101.1000', VERSION)).toBe(true);
    expect(newerVersion('2026.1102.0', VERSION)).toBe(true);
    expect(newerVersion('2026.1101.904', VERSION)).toBe(false);
    expect(newerVersion('2025.1231.2359', VERSION)).toBe(false);
    for (const bad of ['v2026.1.1', '2026.01.1', '2026.1.1-rc.1', '', 'x'])
      expect(newerVersion(bad, null), bad).toBe(false);
    // A corrupt record blocks nothing, like the shell's.
    expect(newerVersion(VERSION, 'garbage')).toBe(true);
  });

  it('allows an automatic install when on and newer than the last attempt', () => {
    expect(
      autoInstallAllowed({ enabled: true, attempted: null }, VERSION),
    ).toBe(true);
    expect(
      autoInstallAllowed({ enabled: false, attempted: null }, VERSION),
    ).toBe(false);
    const tried = { enabled: true, attempted: VERSION };
    expect(autoInstallAllowed(tried, VERSION)).toBe(false);
    expect(autoInstallAllowed(tried, '2026.1101.906')).toBe(true);
  });

  it('reads only a well-formed setting', () => {
    expect(validAutoUpdate({ enabled: true, attempted: VERSION })).toEqual({
      enabled: true,
      attempted: VERSION,
    });
    expect(validAutoUpdate({ enabled: false })).toEqual({
      enabled: false,
      attempted: null,
    });
    for (const bad of [null, undefined, 'on', {}, { enabled: 'yes' }])
      expect(validAutoUpdate(bad)).toBeNull();
  });
});

describe('the demo setting', () => {
  function memory(initial: Record<string, string> = {}): PreferenceStorage {
    const items = new Map(Object.entries(initial));
    return {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
      removeItem: (key) => void items.delete(key),
    };
  }

  it('defaults on, keeps a choice and survives corrupt storage', async () => {
    expect(AUTO_UPDATE_DEFAULT).toBe(true);
    const storage = memory();
    const demo = demoAutoUpdate(storage);
    expect(await demo.autoUpdate()).toEqual({ enabled: true, attempted: null });
    await demo.setAutoUpdate(false);
    expect(storage.getItem(AUTO_UPDATE_KEY)).toBe('false');
    expect((await demoAutoUpdate(storage).autoUpdate()).enabled).toBe(false);
    const corrupt = demoAutoUpdate(memory({ [AUTO_UPDATE_KEY]: '{' }));
    expect((await corrupt.autoUpdate()).enabled).toBe(true);
  });
});

describe('Updater: automatic install', () => {
  type Shell = {
    setting: unknown;
    shown: unknown;
    install: () => Promise<unknown>;
  };
  let shell: Shell;
  beforeEach(() => {
    shell = {
      setting: { enabled: true, attempted: null },
      shown: false,
      install: () => Promise.resolve(true),
    };
    ipc.call.mockReset();
    ipc.call.mockImplementation((command) => {
      if (command === 'check_update') return Promise.resolve(UPDATE);
      if (command === 'auto_update') return Promise.resolve(shell.setting);
      if (command === 'panel_shown') return Promise.resolve(shell.shown);
      if (command === 'install_update') return shell.install();
      return Promise.resolve(null);
    });
  });
  const installs = () =>
    ipc.call.mock.calls.filter(([command]) => command === 'install_update');

  it('installs a background find silently while the app is idle', async () => {
    const updater = new Updater(true);
    await updater.check(true);
    await vi.waitFor(() => expect(updater.phase).toBe('installing'));
    expect(installs()).toHaveLength(1);
    expect(installs()[0]?.[1]).toMatchObject({ automatic: true });
  });

  it('keeps the manual offer for a find of „Nach Updates suchen“', async () => {
    const updater = new Updater(true);
    await updater.check();
    await updater.installIfIdle();
    expect(updater.phase).toBe('available');
    expect(installs()).toHaveLength(0);
  });

  it('waits while the user is active and installs once idle', async () => {
    let activity = { focused: false, dialogOpen: true, operating: false };
    const updater = new Updater(true, () => activity);
    shell.shown = true;
    await updater.check(true);
    await updater.installIfIdle();
    shell.shown = false;
    await updater.installIfIdle();
    activity = { ...activity, dialogOpen: false, focused: true };
    await updater.installIfIdle();
    activity = { ...activity, focused: false, operating: true };
    await updater.installIfIdle();
    expect(installs()).toHaveLength(0);
    activity = { ...activity, operating: false };
    await updater.installIfIdle();
    expect(installs()).toHaveLength(1);
  });

  it('counts an unreadable shell answer against installing', async () => {
    const updater = new Updater(true);
    shell.setting = null;
    await updater.check(true);
    await updater.installIfIdle();
    shell.setting = { enabled: true, attempted: null };
    shell.shown = null;
    await updater.installIfIdle();
    expect(installs()).toHaveLength(0);
  });

  it('never retries an attempted version, but tries a newer one', async () => {
    const updater = new Updater(true);
    shell.setting = { enabled: true, attempted: VERSION };
    await updater.check(true);
    await updater.installIfIdle();
    expect(installs()).toHaveLength(0);
    expect(updater.phase).toBe('available');
    shell.setting = { enabled: false, attempted: null };
    await updater.installIfIdle();
    expect(installs()).toHaveLength(0);
    shell.setting = { enabled: true, attempted: '2026.1101.904' };
    await updater.installIfIdle();
    expect(installs()).toHaveLength(1);
  });

  it('installs a newer release found while an older one is known', async () => {
    const newer = { ...UPDATE, version: '2026.1102.0' };
    let latest = UPDATE;
    const answer = ipc.call.getMockImplementation()!;
    ipc.call.mockImplementation((command) =>
      command === 'check_update' ? Promise.resolve(latest) : answer(command),
    );
    // An attempted version, and one of a manual check, both stay offers.
    for (const [attempted, silent] of [
      [VERSION, true],
      [null, false],
    ] as const) {
      ipc.call.mockClear();
      shell.setting = { enabled: true, attempted };
      latest = UPDATE;
      const updater = new Updater(true);
      await updater.check(silent);
      await updater.check(true);
      await updater.installIfIdle();
      expect(installs()).toHaveLength(0);
      latest = newer;
      await updater.check(true);
      await vi.waitFor(() => expect(installs()).toHaveLength(1));
      expect(updater.info).toEqual(newer);
    }
  });

  it('shows a failure like a manual one and does not retry it this session', async () => {
    const updater = new Updater(true);
    shell.install = () => Promise.reject('Download fehlgeschlagen.');
    await updater.check(true);
    await vi.waitFor(() => expect(updater.message).not.toBe(''));
    expect(updater.phase).toBe('available');
    await updater.installIfIdle();
    await updater.installIfIdle();
    expect(installs()).toHaveLength(1);
    // The manual button still works.
    shell.install = () => Promise.resolve(true);
    await updater.install();
    expect(updater.phase).toBe('installing');
    expect(installs()[1]?.[1]).toMatchObject({ automatic: false });
  });

  it('returns quietly to the offer when the shell defers, and tries again later', async () => {
    const updater = new Updater(true);
    shell.install = () => Promise.resolve(false);
    await updater.check(true);
    await vi.waitFor(() => expect(installs()).toHaveLength(1));
    await vi.waitFor(() => expect(updater.phase).toBe('available'));
    expect(updater.message).toBe('');
    shell.install = () => Promise.resolve(true);
    await updater.installIfIdle();
    expect(updater.phase).toBe('installing');
  });
});
