<script lang="ts">
  import Icon from './Icon.svelte';
  import RunProgress from './RunProgress.svelte';
  import RunState from './RunState.svelte';
  import RunStop from './RunStop.svelte';
  import { ignoreHeld } from './focus';
  import { m } from './i18n/index.svelte';
  import { fullRepo } from './model';
  import { workflowRun } from './repoActivity';
  import type { RunAccess } from './runAccess';
  import type { StartGate } from './startReason';
  import type { Pin, Repo, Run, Workflow } from './types';

  let {
    workflow,
    repo,
    runs,
    pin,
    can,
    locked,
    access,
    demo,
    onOpen,
    onFavorite,
  }: {
    workflow: Workflow;
    repo: Repo;
    /** Every known run of the repository. */
    runs: Run[];
    /** The favorite the heart stands for, if any. */
    pin: Pin | undefined;
    /** What the workflow's controls may do right now (`Starts.gate`). */
    can: StartGate;
    /** Refs with a locked start. */
    locked: string[];
    access: RunAccess;
    demo: boolean;
    /** Opens the start dialog. */
    onOpen: () => void;
    /** Saves the workflow as a favorite, or removes it. */
    onFavorite: () => void;
  } = $props();

  const text = $derived(m().repos.list);
  const unavailable = $derived(
    !workflow.dispatch || repo.permission !== 'write',
  );
  const last = $derived(workflowRun(runs, workflow));
  /** The only open run: the row shows its progress and stops it. */
  const open = $derived(last?.open === 1 ? last.run : undefined);
  /** Its branch when that is not the default one. */
  const elsewhere = $derived(
    open && open.branch !== repo.defaultBranch ? open.branch : undefined,
  );
  /**
   * Beside a stop stands the branch of the run it ends, never the default one
   * or a reason in its place.
   */
  const detail = $derived(
    elsewhere ??
      (!workflow.dispatch
        ? text.noManualStart
        : repo.permission === 'denied'
          ? text.noAccess
          : repo.permission !== 'write'
            ? text.readOnly
            : repo.defaultBranch),
  );
</script>

<!-- What the workflow does sits before the heart, so heart and start keep
     their place when a run comes or goes. A stop that goes while its key is
     held leaves focus to the run state or the name: neither takes the key. -->
<div class="repository-action">
  <div class="run-line">
    <button
      class="action-copy"
      onclick={onOpen}
      onkeydown={ignoreHeld}
      aria-label={`${workflow.name} · ${detail}${locked.length ? ` · ${text.uncertain} (${locked.join(', ')})` : ''}`}
      title={can.openReason ?? `${workflow.name} · ${detail}`}
      disabled={!can.canOpen}
    >
      <span class="action-dot"></span>
      <span>
        <strong>
          {workflow.name}{#if locked.length}<span
              class="row-warning"
              role="img"
              aria-label={`${text.uncertain} · ${locked.join(', ')}`}
              title={`${text.uncertain} · ${locked.join(', ')}`}
            >
              <Icon name="warning" size={12} />
            </span>{/if}
        </strong><small>{detail}</small>
      </span>
    </button>
    {#if last}<RunState
        {last}
        repo={fullRepo(repo)}
        {access}
        focusKey={`workflow-run:${repo.id}:${workflow.id}`}
        several={last.open > 1 ? last.open : 0}
        branch={elsewhere}
        {demo}
      />{/if}
  </div>
  {#if open}<RunStop run={open} repo={fullRepo(repo)} {access} />{/if}
  <button
    class="icon-button favorite-button"
    aria-pressed={!!pin}
    aria-label={pin
      ? text.removeFavorite(workflow.name)
      : text.saveFavorite(workflow.name)}
    title={unavailable
      ? text.favoriteUnavailable
      : (can.openReason ??
        (pin ? text.removeFavoriteTitle(pin.label) : text.saveFavoriteTitle))}
    disabled={unavailable}
    aria-disabled={can.canRemove ? undefined : 'true'}
    onclick={() => can.canRemove && onFavorite()}
  >
    <Icon name="heart" size={17} />
  </button>
  <button
    class="action-start"
    onclick={onOpen}
    aria-label={text.startLabel(workflow.name)}
    title={can.reason ?? text.startTitle}
    disabled={!can.canStart}
  >
    <Icon name="play" size={12} /><span class="action-start-label">
      {text.start}
    </span>
  </button>
  {#if open}<RunProgress run={open} usual={access.usual(open)} {demo} />{/if}
</div>
