import { describe, expect, it } from 'vitest';
import fixture from '../../fixtures/demo.json';
import { defaultInputs, inputOptions, inputProblem } from './model';
import type { Snapshot, Workflow } from './types';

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
