import { expect, it } from 'vitest';
import { createDemoBridge } from './demo';
import type { PreferenceStorage } from './demo';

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
