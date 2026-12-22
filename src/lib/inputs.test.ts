import { describe, expect, it } from 'vitest';
import fixture from '../../fixtures/demo.json';
import vectors from '../../fixtures/dispatch-inputs.json';
import {
  defaultInputs,
  inputOptions,
  inputProblem,
  isSecretName,
  validateDispatch,
} from './model';
import type { InputSpec, InputValue, Snapshot, Workflow } from './types';

const base = (fixture as Snapshot).workflows[0]!;

describe('environment options', () => {
  const workflow = (required: boolean): Workflow => ({
    ...base,
    inputs: [
      {
        name: 'target',
        label: 'Target',
        type: 'environment',
        required,
        default: 'production',
        options: [],
        note: 'Fixture-Hinweis.',
      },
    ],
  });
  it('keep the declared default while the list is unavailable, nothing else', () => {
    for (const required of [true, false]) {
      const cut = workflow(required);
      expect(inputOptions(cut.inputs[0]!)).toEqual(['production']);
      expect(inputProblem(cut, defaultInputs(cut))).toBeNull();
      expect(inputProblem(cut, { target: 'staging' })?.message).toBe(
        'Target: Wähle einen verfügbaren Wert.',
      );
    }
  });
  it('list a default the repository does not list once', () => {
    const [input] = workflow(true).inputs;
    expect(inputOptions({ ...input!, options: ['staging'] })).toEqual([
      'production',
      'staging',
    ]);
    const listed = ['staging', 'production'];
    expect(inputOptions({ ...input!, options: listed })).toEqual(listed);
  });
});

describe('vectors shared with the service (workflow.rs)', () => {
  it.each(vectors.inputs)('$name', ({ input, supplied, sent }) => {
    const snapshot = structuredClone(fixture) as Snapshot;
    snapshot.workflows[0]!.inputs = [input as InputSpec];
    const problem = validateDispatch(snapshot, {
      accountId: 'demo-personal',
      repoId: 'demo-personal-kit',
      workflowId: 101,
      ref: 'main',
      inputs: supplied as unknown as Record<string, InputValue>,
      requestId: 'vector',
    });
    // The service refuses exactly the inputs the panel blocks.
    expect(problem === null).toBe(sent !== null);
  });
  it('names the same inputs as secret', () => {
    expect(vectors.secretNames.filter((name) => !isSecretName(name))).toEqual(
      [],
    );
    expect(vectors.otherNames.filter(isSecretName)).toEqual([]);
  });
});
