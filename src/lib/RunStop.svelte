<script lang="ts">
  import { onDestroy } from 'svelte';
  import Icon from './Icon.svelte';
  import { ArmedConfirm } from './armedConfirm.svelte';
  import { m } from './i18n/index.svelte';
  import type { RunAccess } from './runAccess';
  import { runLabel } from './runs';
  import type { Run } from './types';

  let {
    run,
    repo,
    access,
  }: {
    run: Run;
    /** Full repository name, e.g. `owner/name`. */
    repo: string;
    access: RunAccess;
  } = $props();

  /** The button asks „Abbrechen?“ first; a second click cancels. */
  const confirm = new ArmedConfirm<number>();
  onDestroy(confirm.disarm);
  const text = $derived(m().runs.cancel);
  const name = $derived(runLabel(run, repo));
  const stopping = $derived(access.isCancelling(run));
  const armed = $derived(!stopping && confirm.is(run.id));
</script>

<!-- The slot keeps its size in every state: „Abbrechen?“ grows out of it to the
     left, over what stands there, so nothing beside it moves. -->
{#if access.canCancel(run)}<span class="run-stop-slot">
    <button
      class="run-stop"
      class:armed
      data-cancel-run={run.id}
      aria-label={stopping
        ? text.pendingLabel(name)
        : armed
          ? text.armedLabel(name)
          : text.label(name)}
      aria-disabled={stopping ? 'true' : undefined}
      title={stopping
        ? text.pendingTitle
        : armed
          ? text.confirmTitle
          : text.run}
      onclick={(event) =>
        !stopping &&
        confirm.press(run.id, event.detail, () => access.cancel(run))}
      onblur={confirm.disarm}
      onkeydown={(event) => confirm.keydown(event, run.id)}
    >
      {#if stopping}<Icon
          name="spinner"
          size={13}
          class="cancel-spinner"
        />{:else if armed}{text.armed}{:else}<Icon name="stop" size={20} />{/if}
    </button>
  </span>{/if}
