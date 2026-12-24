<script lang="ts">
  import RunProgress from './RunProgress.svelte';
  import { minuteClock } from './clock';
  import { runDuration, runMoment } from './format';
  import { m } from './i18n/index.svelte';
  import { isActive, recentSummary, runTone, statusLabel } from './runs';
  import type { Run } from './types';
  import type { UsualDuration } from './usualDuration';

  let {
    cells,
    usual,
    demo,
  }: {
    /** `recentRuns`: oldest left, newest right, `null` where there is none. */
    cells: (Run | null)[];
    /** What a running cell fills up against. */
    usual: UsualDuration;
    demo: boolean;
  } = $props();

  const label = $derived(recentSummary(cells));
  /** One run, dated as in the Verlauf: „Checks … · Erfolgreich · vor 3 Std.“. */
  function describe(run: Run, now: number) {
    const when = isActive(run)
      ? m().runs.row.since(runDuration(run, now, !demo))
      : runMoment(run, now, demo).relative;
    return `${run.name} #${run.id} · ${statusLabel(run)} · ${when}`;
  }
</script>

<!-- A run in progress is a battery: an outline that fills up as time passes.
     Colour alone says nothing: the label sums the cells up in words, and the
     repository row names its status as text. A cell's own tooltip is for the
     pointer only. Neither focusable nor a live region; the demo changes runs
     every second. -->
<span class="run-strip" role="img" aria-label={label} title={label}>
  {#each cells as run, index (index)}<span
      class="strip-cell"
      data-tone={run ? runTone(run) : 'none'}
      title={run ? describe(run, $minuteClock) : undefined}
    >
      {#if run}<RunProgress {run} usual={usual(run)} {demo} upright />{/if}
    </span>{/each}
</span>
