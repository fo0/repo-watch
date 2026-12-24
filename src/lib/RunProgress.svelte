<script lang="ts">
  import { progressClock } from './clock';
  import { runStart } from './runs';
  import type { Run } from './types';
  import { runProgress } from './usualDuration';

  let {
    run,
    usual,
    demo,
    upright = false,
  }: {
    run: Run;
    /** How long the workflow usually takes (ms); null while unknown. */
    usual: number | null;
    demo: boolean;
    /** Fills its box from the bottom instead of lying on its lower edge. */
    upright?: boolean;
  } = $props();

  const progress = $derived(runProgress(run, usual, $progressClock, !demo));
</script>

<!-- Elapsed against usual time, on the lower edge of the positioned box around
     it: a faint track, and a fill while the usual time is known. A run that has
     not started has nothing to compare. Another run, or a new attempt, is drawn
     anew: its fill must not run backwards. -->
{#if run.status === 'in_progress'}{#key `${run.id} ${runStart(run)}`}<span
      class="run-progress"
      class:upright
      aria-hidden="true"
    >
      {#if progress !== null}<span
          class="run-progress-fill"
          style:--fill={progress}
        ></span>{/if}
    </span>{/key}{/if}
