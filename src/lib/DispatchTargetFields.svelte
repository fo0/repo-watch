<script lang="ts">
  import Icon from './Icon.svelte';
  import { m } from './i18n/index.svelte';
  import { fullRepo } from './model';
  import type { Repo, Workflow } from './types';

  let {
    repos,
    workflows,
    repoId,
    workflowId,
    gitRef,
    lockedWorkflows,
    lockedRefs,
    defaultBranch,
    disabled,
    accountName,
    onRepo,
    onWorkflow,
    onRef,
  }: {
    /** Selected repositories of the active account. */
    repos: Repo[];
    /** Workflows of the chosen repository. */
    workflows: Workflow[];
    repoId: string;
    workflowId: number;
    gitRef: string;
    /** IDs of workflows no longer listed whose uncertain start waits for its release. */
    lockedWorkflows: number[];
    /** Refs the workflow no longer lists whose uncertain start waits for its release. */
    lockedRefs: string[];
    defaultBranch: string | undefined;
    disabled: boolean;
    accountName: (accountId: string) => string;
    onRepo: (repoId: string) => void;
    onWorkflow: (workflowId: number) => void;
    onRef: (ref: string) => void;
  } = $props();
  const workflow = $derived(workflows.find((item) => item.id === workflowId));
  const repoText = (repo: Repo) =>
    `${fullRepo(repo)} · ${accountName(repo.accountId)}`;
  const chosen = $derived(repos.find((item) => item.id === repoId));
</script>

<!-- A closed select cuts a long value: the tooltip gives it whole. It sits on
     the wrapper: on the select it would repeat the value as a description. -->
<label class="field">
  <span>{m().dispatch.target.repository}</span><span
    class="select-box"
    title={chosen && repoText(chosen)}
  >
    <select
      aria-label={m().dispatch.target.repository}
      value={repoId}
      onchange={(event) => onRepo(event.currentTarget.value)}
      {disabled}
    >
      {#if !repos.length}<option value="">
          {m().dispatch.target.noRepositories}
        </option>{/if}{#each repos as repo (repo.id)}<option value={repo.id}>
          {repoText(repo)}
        </option>{/each}
    </select><Icon name="down" size={14} />
  </span>
</label><!-- The title is the select's tooltip and its accessible description. -->
<label class="field">
  <span>{m().dispatch.target.workflow}</span><span class="select-box">
    <select
      aria-label={m().dispatch.target.workflow}
      title={workflow?.path}
      value={workflowId}
      onchange={(event) => onWorkflow(Number(event.currentTarget.value))}
      {disabled}
    >
      {#if !workflows.length && !lockedWorkflows.length}<option value={0}>
          {m().dispatch.target.noWorkflow}
        </option>{/if}{#each workflows as item (item.id)}<option
          value={item.id}
        >
          {item.name}{!item.dispatch ? m().dispatch.target.noManualStart : ''}
        </option>{/each}{#each lockedWorkflows as id (id)}<option value={id}>
          #{id} · {m().dispatch.uncertain.title}
        </option>{/each}
    </select><Icon name="down" size={14} />
  </span>
</label><label class="field">
  <span>{m().dispatch.target.ref}<span class="required">*</span></span><span
    class="select-box"
    title={gitRef || undefined}
  >
    <select
      aria-label={m().dispatch.target.ref}
      aria-required="true"
      value={gitRef}
      onchange={(event) => onRef(event.currentTarget.value)}
      {disabled}
    >
      {#each workflow?.refs ?? [] as branch, index (index)}<option
          value={branch}
        >
          {branch}{branch === defaultBranch
            ? m().dispatch.target.defaultBranch
            : ''}
        </option>{/each}{#each lockedRefs as branch (branch)}<option
          value={branch}
        >
          {branch} · {m().dispatch.uncertain.title}
        </option>{/each}
    </select><Icon name="down" size={14} />
  </span>
</label>
