import { describe, expect, it } from 'vitest';
import { createDemoBridge, type Bridge } from './demo';
import { Panel } from './panel.svelte';
import { repositoryActivity } from './repoActivity';
import type { Snapshot } from './types';

const flush = () => new Promise((done) => setTimeout(done, 0));

/** A browser-demo panel whose bridge calls the test can override. */
async function setup(overrides: Partial<Bridge> = {}) {
  const bridge = { ...createDemoBridge(undefined, 0), ...overrides };
  let push: (snapshot: Snapshot) => void = () => {};
  const panel = new Panel({
    bridge,
    native: false,
    observe: async (callback) => {
      push = callback;
      return () => {};
    },
  });
  panel.load();
  await flush();
  return { panel, bridge, push: (value: Snapshot) => push(value) };
}
const rows = (panel: Panel) =>
  repositoryActivity(panel.snapshot!, '', '').map((group) => group.repo.id);

describe('An older pushed snapshot', () => {
  it('does not undo a hidden repository, a favorite change or an owner filter', async () => {
    const { panel, bridge, push } = await setup();
    // The worker read it before the change and emits it after its answer.
    let older = panel.snapshot!;
    const repo = panel.repos[0]!;
    await panel.actions.setHidden(repo, true);
    push(older);
    expect(rows(panel)).not.toContain(repo.id);

    older = panel.snapshot!;
    const pin = older.pins[0]!;
    await panel.favorites.remove(pin.id);
    push(older);
    expect(panel.snapshot!.pins).toEqual([]);

    older = panel.snapshot!;
    await panel.saveTemplate(pin);
    push(older);
    expect(panel.snapshot!.pins).toEqual([pin]);

    older = panel.snapshot!;
    await panel.actions.setOwners('demo-work', ['team-demo']);
    push(older);
    expect(panel.snapshot!.ownerFilters).toHaveLength(1);

    // The worker's next read is newer again.
    const newer = await bridge.refreshSnapshot();
    push(newer);
    expect(panel.snapshot).toBe(newer);
  });

  it('does not drop an account connected meanwhile', async () => {
    const { panel, push } = await setup();
    const older = panel.snapshot!;
    const account = { id: 'demo-new', login: 'demo-new', label: 'Demo' };
    const connected = {
      ...older,
      accounts: [...older.accounts, account],
      revision: older.revision! + 1,
    };
    panel.accept(connected);
    push(older);
    expect(panel.snapshot).toBe(connected);
  });

  it('without a revision, as in a labelled mock, is taken as it comes', async () => {
    const { panel, push } = await setup();
    const { revision, ...mock } = panel.snapshot!;
    expect(revision).toBeTypeOf('number');
    push(mock);
    expect(panel.snapshot).toBe(mock);
    const next = { ...mock, updatedAt: 'next' };
    push(next);
    expect(panel.snapshot).toBe(next);
  });
});
