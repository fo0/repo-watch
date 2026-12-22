import { m } from './i18n/index.svelte';
import { fullRepo } from './model';
import type { Notice } from './notices.svelte';
import type { StartResult } from './starts.svelte';
import type { DispatchTarget, Snapshot } from './types';

/**
 * What the banner says about a start; `label` names it, else its workflow
 * does. A question leads with the repository, as a favorite's name does: its
 * button starts something, and every workflow is called „Release“.
 */
export function startNotice(
  snapshot: Snapshot | null,
  { accountId, repoId, workflowId }: DispatchTarget,
  label: string | undefined,
  result: StartResult,
): Pick<Notice, 'text' | 'tone' | 'runId' | 'accountId'> {
  const workflow = snapshot?.workflows.find(
    (item) => item.id === workflowId && item.repoId === repoId,
  );
  const name = label ?? workflow?.name ?? 'Workflow';
  if ('error' in result)
    return { text: `${name}: ${result.error}`, tone: 'danger' };
  const { state, message, runId, leftOut } = result.outcome;
  if (leftOut?.length) {
    const repo = snapshot?.repos.find((item) => item.id === repoId);
    // A fork is called like its original.
    const twin = snapshot?.repos.some(
      (item) =>
        item.id !== repoId &&
        item.accountId === accountId &&
        item.name === repo?.name,
    );
    const start = repo
      ? `${twin ? fullRepo(repo) : repo.name} · ${name}`
      : name;
    return { text: `${start}: ${message}`, tone: 'warning', accountId };
  }
  const refused = state === 'rejected';
  return {
    text: refused
      ? m().dispatch.outcome.rejectedNotice(name, message)
      : `${name}: ${message}`,
    tone: refused ? 'danger' : state === 'accepted' ? 'subtle' : 'warning',
    runId,
    accountId,
  };
}
