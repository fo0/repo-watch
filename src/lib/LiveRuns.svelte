<script lang="ts">
  import { onDestroy } from 'svelte';
  import Icon from './Icon.svelte';
  import { ArmedConfirm } from './armedConfirm.svelte';
  import { minuteClock } from './clock';
  import { runDuration, runElapsed, runningTime } from './format';
  import { m } from './i18n/index.svelte';
  import { runLabel, runTone, shortRepo, statusLabel, TONE_ICON } from './runs';
  import type { Run } from './types';
  import type { UsualDuration } from './usualDuration';

  let {
    runs,
    demo,
    repoName,
    usual = () => null,
    canCancel = () => false,
    isCancelling = () => false,
    onCancel,
    onShow,
  }: {
    /** Open runs (running, queued, waiting), newest first. */
    runs: Run[];
    demo: boolean;
    /** Full repository name, e.g. `owner/name`. */
    repoName: (repoId: string) => string;
    /** How long the run's workflow usually takes. */
    usual?: UsualDuration;
    /** The run is open and its repository grants write access. */
    canCancel?: (run: Run) => boolean;
    /** A cancel request for the run is pending or accepted. */
    isCancelling?: (run: Run) => boolean;
    onCancel?: (run: Run) => void;
    /** Opens the run in the Verlauf with its details. */
    onShow: (runId: number) => void;
  } = $props();

  /** The stop button asks „Abbrechen?“ first; a second click cancels. */
  const confirm = new ArmedConfirm<number>();
  function press(run: Run, detail: number) {
    if (!isCancelling(run))
      confirm.press(run.id, detail, () => onCancel?.(run));
  }
  onDestroy(confirm.disarm);
</script>

<!-- Deliberately not a live region: the demo polls every second, and the
     rows only repeat what the Verlauf lists in full. -->
<ul class="live-runs">
  {#each runs as run (`${run.repoId}:${run.id}`)}
    {@const repo = repoName(run.repoId)}
    {@const elapsed = runDuration(run, $minuteClock, !demo)}
    {@const tone = runTone(run)}
    {@const stopping = isCancelling(run)}
    {@const text = m().runs.cancel}
    <!-- A queued or waiting run has not started: nothing to compare yet. -->
    {@const usually = run.status === 'in_progress' ? usual(run) : null}
    <li class="live-row" data-run={`${run.repoId}:${run.id}`}>
      <!-- The key finds the rebuilt row when focus comes back from the Verlauf. -->
      <button
        class="live-run"
        data-focus-key={`run:${run.repoId}:${run.id}`}
        aria-label={`${runLabel(run, repo)} · ${stopping ? text.pending : statusLabel(run)} · ${elapsed}${usually ? ` · ${m().runs.usual.spoken(runningTime(usually))}` : ''}`}
        title={m().common.showInHistory}
        onclick={() => onShow(run.id)}
      >
        <span class="status-tile" data-tone={tone}>
          <Icon name={TONE_ICON[tone]} size={13} />
        </span>
        <!-- The repository leads: every repository may name its workflow
             „Release“. The owner is in its tooltip and the accessible name. -->
        <span class="live-title">
          <strong title={repo}>{shortRepo(repo)}</strong><span
            class="live-workflow"
            title={`${run.name} #${run.id}`}
          >
            <span class="live-name">· {run.name}</span><span
              class="live-number"
            >
              #{run.id}
            </span>
          </span>
        </span>
        <span class="branch-chip">
          <Icon name="branch" size={11} /><span>{run.branch}</span>
        </span>
        <span
          class="live-elapsed"
          title={usually
            ? m().runs.usual.title(runningTime(usually))
            : undefined}
        >
          {elapsed}
        </span>
      </button>
      {#if canCancel(run)}<button
          class="live-cancel"
          class:armed={confirm.is(run.id)}
          data-cancel-run={run.id}
          aria-label={stopping
            ? text.pendingLabel(runLabel(run, repo))
            : confirm.is(run.id)
              ? text.armedLabel(runLabel(run, repo))
              : text.label(runLabel(run, repo))}
          aria-disabled={stopping ? 'true' : undefined}
          title={stopping
            ? text.pendingTitle
            : confirm.is(run.id)
              ? text.confirmTitle
              : text.run}
          onclick={(event) => press(run, event.detail)}
          onblur={() => confirm.is(run.id) && confirm.disarm()}
          onkeydown={(event) => confirm.keydown(event, run.id)}
        >
          {#if stopping}<Icon
              name="spinner"
              size={13}
              class="cancel-spinner"
            />{:else if confirm.is(run.id)}{text.armed}{:else}<Icon
              name="stop"
              size={20}
              class="live-stop"
            />{/if}
        </button>{/if}
      <!-- Elapsed against usual time, full once that is over. -->
      {#if usually}<span
          class="live-progress"
          aria-hidden="true"
          style:width={`${Math.min(1, Math.max(0, runElapsed(run, $minuteClock, !demo) / usually)) * 100}%`}
        ></span>{/if}
    </li>
  {/each}
</ul>
