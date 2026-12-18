import { describe, expect, it } from 'vitest';
import type { PreferenceStorage } from './bridgeTypes';
import {
  LAST_REFS_KEY,
  LAST_REFS_LIMIT,
  lastRef,
  rememberRef,
} from './lastRefs';

function memory(): PreferenceStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

const workflow = { accountId: 'demo-a', repoId: 'demo-kit', workflowId: 7 };

describe('last refs', () => {
  it('remembers the ref of the last start per workflow', () => {
    const storage = memory();
    expect(lastRef(workflow, storage)).toBeUndefined();
    rememberRef({ ...workflow, ref: 'develop' }, storage);
    rememberRef({ ...workflow, ref: 'v1.2.0' }, storage);
    rememberRef({ ...workflow, workflowId: 8, ref: 'main' }, storage);
    expect(lastRef(workflow, storage)).toBe('v1.2.0');
    expect(lastRef({ ...workflow, workflowId: 8 }, storage)).toBe('main');
    expect(lastRef({ ...workflow, accountId: 'demo-b' }, storage)).toBe(
      undefined,
    );
    expect(JSON.parse(storage.values.get(LAST_REFS_KEY) ?? '[]')).toHaveLength(
      2,
    );
  });

  it('keeps only the newest entries', () => {
    const storage = memory();
    for (let id = 0; id <= LAST_REFS_LIMIT; id += 1)
      rememberRef({ ...workflow, workflowId: id, ref: `b${id}` }, storage);
    expect(lastRef({ ...workflow, workflowId: 0 }, storage)).toBeUndefined();
    expect(lastRef({ ...workflow, workflowId: LAST_REFS_LIMIT }, storage)).toBe(
      `b${LAST_REFS_LIMIT}`,
    );
  });

  it('ignores broken storage and never throws', () => {
    const storage = memory();
    storage.values.set(LAST_REFS_KEY, '{not json');
    expect(lastRef(workflow, storage)).toBeUndefined();
    storage.values.set(
      LAST_REFS_KEY,
      JSON.stringify([
        ['x'],
        [1, 'a'],
        [JSON.stringify(['demo-a', 'demo-kit', 7]), ''],
      ]),
    );
    expect(lastRef(workflow, storage)).toBeUndefined();
    rememberRef({ ...workflow, ref: 'main' }, storage);
    expect(lastRef(workflow, storage)).toBe('main');
    const refusing = {
      ...memory(),
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(() =>
      rememberRef({ ...workflow, ref: 'main' }, refusing),
    ).not.toThrow();
    expect(lastRef(workflow, undefined)).toBeUndefined();
  });
});
