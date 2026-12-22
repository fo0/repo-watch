import { m } from './i18n/index.svelte';
import type { Notice } from './notices.svelte';
import type { StartResult } from './starts.svelte';

/** What the banner says about the start `name` of an account's workflow. */
export function startNotice(
  name: string,
  accountId: string,
  result: StartResult,
): Pick<Notice, 'text' | 'tone' | 'runId' | 'accountId'> {
  if ('error' in result)
    return { text: `${name}: ${result.error}`, tone: 'danger' };
  const { state, message, runId, leftOut } = result.outcome;
  const refused = state === 'rejected' && !leftOut?.length;
  return {
    text: refused
      ? m().dispatch.outcome.rejectedNotice(name, message)
      : `${name}: ${message}`,
    tone: refused ? 'danger' : state === 'accepted' ? 'subtle' : 'warning',
    runId,
    accountId,
  };
}
