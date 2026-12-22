import { describe, expect, it, vi } from 'vitest';
import fixture from '../../fixtures/demo.json';
import type { Bridge } from './demo';
import { DispatchForm } from './dispatchForm.svelte';
import { Panel } from './panel.svelte';
import { findFavorite } from './pins';
import type { InputSpec, InputValue, Pin, Snapshot } from './types';

const input = (value: Partial<InputSpec> & Pick<InputSpec, 'name' | 'type'>) =>
  ({
    label: value.name,
    required: false,
    options: [],
    ...value,
  }) satisfies InputSpec;

/** The fixture's favorite with `stored` inputs, its workflow declaring `inputs`. */
function setup(inputs: InputSpec[], stored: Record<string, InputValue>) {
  const snapshot = structuredClone(fixture) as Snapshot;
  const pin: Pin = { ...snapshot.pins[0]!, inputs: stored };
  snapshot.pins = [pin];
  const workflow = snapshot.workflows.find(({ id }) => id === pin.workflowId)!;
  workflow.inputs = inputs;
  const panel = new Panel({
    bridge: {} as Bridge,
    native: true,
    observe: vi.fn(async () => () => {}),
  });
  panel.snapshot = snapshot;
  panel.accountId = pin.accountId;
  const form = new DispatchForm(panel, { pin }, () => {});
  return { form, panel, pin, snapshot, workflow };
}

describe('a favorite saved before its workflow changed', () => {
  it('shows, sends and saves the defaults of inputs added since', () => {
    const { form } = setup(
      [
        input({ name: 'version', type: 'string', default: '1.0' }),
        input({ name: 'publish', type: 'boolean', default: true }),
        input({ name: 'retries', type: 'number', default: 3 }),
      ],
      { version: '2.0' },
    );
    const current = { version: '2.0', publish: true, retries: 3 };
    expect(form.inputs).toEqual(current);
    expect(form.request('start').inputs).toEqual(current);
    expect(form.pin(false).inputs).toEqual(current);
    expect(form.validation).toBeNull();
    form.setInput('publish', false);
    expect(form.request('start').inputs).toEqual({
      ...current,
      publish: false,
    });
  });
  it('shows the default of an input a refresh adds to the open form', () => {
    const { form, panel, snapshot, workflow } = setup([], {});
    const publish = input({ name: 'publish', type: 'boolean', default: true });
    panel.snapshot = {
      ...snapshot,
      workflows: snapshot.workflows.map((item) =>
        item.id === workflow.id ? { ...item, inputs: [publish] } : item,
      ),
    };
    expect(form.inputs).toEqual({ publish: true });
  });
  it('stays the heart favorite while it starts with the defaults', () => {
    const inputs = [
      input({ name: 'version', type: 'string', default: '1.0' }),
      input({ name: 'publish', type: 'boolean', default: true }),
    ];
    for (const [stored, found] of [
      [{ version: '1.0' }, true],
      [{ version: '1.0', publish: true }, true],
      [{ version: '1.0', publish: false }, false],
      [{ version: '1.0', gone: 'x' }, false],
    ] as const) {
      const { pin, snapshot, workflow } = setup(inputs, stored);
      expect(findFavorite(snapshot, workflow)).toEqual(found ? pin : undefined);
    }
  });
});
