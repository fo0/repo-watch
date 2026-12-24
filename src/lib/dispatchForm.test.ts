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
function setup(
  inputs: InputSpec[],
  stored: Record<string, InputValue>,
  dispatch = true,
) {
  const snapshot = structuredClone(fixture) as Snapshot;
  const pin: Pin = { ...snapshot.pins[0]!, inputs: stored };
  snapshot.pins = [pin];
  const workflow = snapshot.workflows.find(({ id }) => id === pin.workflowId)!;
  Object.assign(workflow, { inputs, dispatch });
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
  it('drops inputs the workflow no longer has, and names them', () => {
    const version = input({ name: 'version', type: 'string' });
    const { form } = setup([version], { version: '1', target: 'old' });
    expect(form.inputs).toEqual({ version: '1' });
    expect(form.pin(false).inputs).toEqual({ version: '1' });
    expect(form.dropped).toEqual(['target']);
    expect(form.validation).toBeNull();
    // Another workflow has nothing to do with the favorite's inputs.
    form.selectWorkflow(form.workflowId);
    expect(form.dropped).toEqual([]);
  });
  it('calls no input dropped while the workflow file cannot be used', () => {
    const { form } = setup([], { version: '1' }, false);
    expect(form.dropped).toEqual([]);
  });
  it('takes a stored number as the text its field shows', () => {
    const { form } = setup(
      [
        input({ name: 'version', type: 'string' }),
        input({ name: 'node', type: 'choice', required: true, options: ['3'] }),
      ],
      { version: 1.5, node: 3 },
    );
    expect(form.request('start').inputs).toEqual({ version: '1.5', node: '3' });
    expect(form.validation).toBeNull();
  });
  it('names each stored value that no longer fits until it is set again', () => {
    const cases = [
      [{ type: 'choice' }, ['beta'], 'gone', 'beta'],
      [{ type: 'number', default: 3 }, [], '', 4],
      [{ type: 'number' }, [], 'abc', 4],
      [{ type: 'boolean' }, [], 'yes', true],
    ] as const;
    for (const [declared, options, stored, chosen] of cases) {
      const { form } = setup(
        [input({ name: 'x', ...declared, options: [...options] })],
        { x: stored },
      );
      expect(form.invalidInput).toBe('x');
      expect(form.validation).toContain('x');
      form.setInput('x', chosen);
      expect(form.validation).toBeNull();
    }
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

describe('an uncertain start on a ref the workflow no longer lists', () => {
  /** The favorite's workflow locked on `feature/gone` and on its listed `main`. */
  function locked() {
    const { pin, ...rest } = setup([], {});
    const { accountId, repoId, workflowId } = pin;
    const claims = ['feature/gone', 'main'].map((ref) => ({
      ...{ accountId, repoId, workflowId, ref },
      claimedAt: '2026-11-01T08:00:00Z',
    }));
    const other = { ...claims[0]!, workflowId: 102, ref: 'feature/other' };
    const show = (uncertainStarts = [...claims, other]) =>
      (rest.panel.snapshot = { ...rest.snapshot, uncertainStarts });
    show();
    return { ...rest, claims, show };
  }
  it('offers the ref, but no start on it', () => {
    const { form } = locked();
    expect(form.lockedRefs).toEqual(['feature/gone']);
    form.changeRef('feature/gone');
    expect(form.validation).toBe('Dieser Branch oder Tag ist nicht verfügbar.');
  });
  it('leaves the ref once its lock is released, not before', () => {
    const { form, claims, show } = locked();
    form.changeRef('feature/gone');
    form.leaveReleasedRef();
    expect(form.ref).toBe('feature/gone');
    show([claims[1]!]);
    form.leaveReleasedRef();
    expect(form.lockedRefs).toEqual([]);
    expect(form.ref).toBe('main');
  });
  it('offers a workflow GitHub no longer lists until its last lock is released', () => {
    const { form, claims, show, panel } = locked();
    expect(form.lockedWorkflows).toEqual([]);
    const gone = [
      { ...claims[0]!, workflowId: 999, ref: 'main' },
      { ...claims[0]!, workflowId: 999, ref: 'develop' },
    ];
    // Another repository's locks are not offered here.
    show([...gone, { ...gone[0]!, repoId: 'demo-work-api', workflowId: 998 }]);
    expect(form.lockedWorkflows).toEqual([999]);
    const listed = form.workflowId;
    form.selectWorkflow(999);
    expect(form.ref).toBe('main');
    expect(panel.starts.claimFor(form.target)).toEqual(gone[0]);
    // It can only be released, never started.
    expect(form.validation).toBe('Wähle Repository und Workflow.');
    show([gone[1]!]);
    form.leaveReleasedRef();
    expect([form.workflowId, form.ref]).toEqual([999, 'develop']);
    show([]);
    form.leaveReleasedRef();
    expect([form.workflowId, form.ref]).toEqual([listed, 'main']);
  });
  it('keeps a listed ref after its release', () => {
    const { form, show } = locked();
    form.changeRef('develop');
    show([]);
    form.leaveReleasedRef();
    expect(form.ref).toBe('develop');
  });
});
