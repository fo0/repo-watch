<script lang="ts">
  import Icon from './Icon.svelte';
  import RunProgress from './RunProgress.svelte';
  import RunStop from './RunStop.svelte';
  import { minuteClock } from './clock';
  import { runDuration, runningTime } from './format';
  import { m } from './i18n/index.svelte';
  import { runKey, type RunAccess } from './runAccess';
  import { runLabel, runTone, shortRepo, statusLabel, TONE_ICON } from './runs';
  import type { Run } from './types';

  let {
    runs,
    demo,
    repoName,
    access,
  }: {
    /** Open runs (running, queued, waiting), newest first. */
    runs: Run[];
    demo: boolean;
    /** Full repository name, e.g. `owner/name`. */
    repoName: (repoId: string) => string;
    access: RunAccess;
  } = $props();
</script>

<!-- Deliberately not a live region: the demo polls every second, and the
     rows only repeat what the Verlauf lists in full. -->
<ul class="live-runs">
  {#each runs as run (runKey(run))}
    {@const repo = repoName(run.repoId)}
    {@const elapsed = runDuration(run, $minuteClock, !demo)}
    {@const tone = runTone(run)}
    <!-- A queued or waiting run has not started: nothing to compare yet. -->
    {@const usually = run.status === 'in_progress' ? access.usual(run) : null}
    <li class="live-row" data-run={runKey(run)}>
      <!-- The key finds the rebuilt row when focus comes back from the Verlauf. -->
      <button
        class="live-run"
        data-focus-key={`run:${runKey(run)}`}
        aria-label={`${runLabel(run, repo)} · ${access.isCancelling(run) ? m().runs.cancel.pending : statusLabel(run)} · ${elapsed}${usually ? ` · ${m().runs.usual.spoken(runningTime(usually))}` : ''}`}
        title={m().common.showInHistory}
        onclick={() => access.show(run)?.()}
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
      <RunStop {run} {repo} {access} />
      <RunProgress {run} usual={access.usual(run)} {demo} />
    </li>
  {/each}
</ul>
