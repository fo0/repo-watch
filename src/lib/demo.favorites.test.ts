import { expect, it } from 'vitest';
import { createDemoBridge } from './demo';
import type { PreferenceStorage } from './demo';
import type { Snapshot } from './types';

const memory = (): PreferenceStorage => {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
};

it('keeps the order favorites were added in, also after an edit', async () => {
  const storage = memory();
  const bridge = createDemoBridge(storage, 0);
  const first = (await bridge.snapshot()).pins[0]!;
  await bridge.savePin({ ...first, id: 'a-second' });
  const edited = await bridge.savePin({ ...first, label: 'Renamed' });
  expect(edited.pins.map((pin) => pin.id)).toEqual([first.id, 'a-second']);
  expect(edited.pins[0]!.label).toBe('Renamed');
  const reloaded = await createDemoBridge(storage, 0).snapshot();
  expect(reloaded.pins).toEqual(edited.pins);
});

it('shows the repository of a restored favorite again', async () => {
  const bridge = createDemoBridge(undefined, 0);
  const first = (await bridge.snapshot()).pins[0]!;
  // Outside the account's 10 newest: only the favorite keeps it shown.
  const pin = {
    ...first,
    id: 'extra',
    accountId: 'demo-work',
    repoId: 'demo-extra',
    workflowId: 401,
    inputs: {},
  };
  const shown = (snapshot: Snapshot) =>
    snapshot.repos.find((repo) => repo.id === 'demo-extra')!.selected;
  expect(shown(await bridge.savePin(pin))).toBe(true);
  await bridge.deletePin(pin.id);
  expect(
    shown(await bridge.setRepoHidden('demo-work', 'demo-extra', true)),
  ).toBe(false);
  const restored = await bridge.savePin(pin);
  expect(restored.pins.at(-1)).toEqual(pin);
  expect(shown(restored)).toBe(true);
});

it('drops a repository only the removed favorite kept at once', async () => {
  const bridge = createDemoBridge(undefined, 0);
  const first = (await bridge.snapshot()).pins[0]!;
  const target = { accountId: 'demo-work', repoId: 'demo-extra' };
  const pin = { ...first, ...target, id: 'x', workflowId: 401, inputs: {} };
  const shown = (snapshot: Snapshot) =>
    snapshot.repos.find((repo) => repo.id === 'demo-extra')!.selected;
  await bridge.savePin(pin);
  await bridge.savePin({ ...pin, id: 'y' });
  expect(shown(await bridge.deletePin('x'))).toBe(true);
  expect(shown(await bridge.deletePin('y'))).toBe(false);
  expect(shown(await bridge.savePin(pin))).toBe(true);
  expect(shown(await bridge.deletePin('x'))).toBe(false);
  // One opened from the search stays for the session, until it is hidden.
  await bridge.openRepository('demo-extra');
  await bridge.savePin(pin);
  expect(shown(await bridge.deletePin('x'))).toBe(true);
  await bridge.savePin(pin);
  await bridge.setRepoHidden('demo-work', 'demo-extra', true);
  expect(shown(await bridge.deletePin('x'))).toBe(false);
});

it('keeps what the search opened after it was among the newest for a while', async () => {
  const bridge = createDemoBridge(undefined, 0);
  const { repos } = await bridge.openRepository('demo-extra');
  const others = repos.filter(
    (repo) => repo.accountId === 'demo-work' && repo.id !== 'demo-extra',
  );
  const shown = (snapshot: Snapshot) =>
    snapshot.repos.find((repo) => repo.id === 'demo-extra')!.selected;
  // The others give up their places, so the automatic rule selects it too,
  // until they are back.
  for (const hide of [true, false])
    for (const { accountId, id } of others)
      expect(shown(await bridge.setRepoHidden(accountId, id, hide))).toBe(true);
});
