// „Rückgängig“ for a removed favorite whose restoring the shell refuses.
import { describe, expect, it } from 'vitest';
import { createDemoBridge } from './demo';
import { UNDO_TIMEOUT } from './favorites.svelte';
import { Panel } from './panel.svelte';

const flush = () => new Promise((done) => setTimeout(done, 0));

/** A browser-demo panel with its favorite removed; saves fail until told. */
async function refusing() {
  const bridge = createDemoBridge(undefined, 0);
  const mock = { refuse: true, answer: Promise.resolve() };
  const save = bridge.savePin;
  bridge.savePin = async (pin) => {
    await mock.answer;
    if (mock.refuse) throw 'Mock: gesperrt';
    return save(pin);
  };
  const panel = new Panel({
    bridge,
    native: false,
    observe: async () => () => {},
  });
  panel.load();
  await flush();
  const pin = panel.snapshot!.pins[0]!;
  await panel.favorites.remove(pin.id);
  const offer = () =>
    panel.notices.items.find((item) => item.action?.label === 'Rückgängig');
  return { panel, pin, mock, offer };
}

describe('Favorite undo that fails', () => {
  it('stays offered next to the error until a second try restores it', async () => {
    const { panel, pin, mock, offer } = await refusing();
    offer()!.action!.run();
    await flush();
    expect(panel.error).toBe('Mock: gesperrt');
    expect(offer()?.timeout).toBe(UNDO_TIMEOUT);
    mock.refuse = false;
    offer()!.action!.run();
    await flush();
    expect(panel.snapshot!.pins).toEqual([pin]);
    expect(panel.error).toBe('');
    expect(offer()).toBeUndefined();
  });

  it('ends with an account change, also one made while it was saving', async () => {
    const settled = await refusing();
    settled.offer()!.action!.run();
    await flush();
    expect(settled.offer()).toBeDefined();
    settled.panel.changeAccount('demo-work');
    expect(settled.offer()).toBeUndefined();

    const saving = await refusing();
    let answer!: () => void;
    saving.mock.answer = new Promise((done) => (answer = done));
    saving.offer()!.action!.run();
    saving.panel.changeAccount('demo-work');
    answer();
    await flush();
    expect(saving.offer()).toBeUndefined();
    // Nothing else says that the favorite is gone for good.
    expect(saving.panel.error).toBe('');
    expect(saving.panel.notices.items).toMatchObject([
      { text: `${saving.pin.label}: Mock: gesperrt`, tone: 'warning' },
    ]);
  });
});
