<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { minuteClock } from './clock';
  import { runElapsed } from './format';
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

  const progress = $derived(runProgress(run, usual, $minuteClock, !demo));

  // The browser carries the fill on by itself, also while the panel is hidden,
  // so no timer moves it. Every snapshot and every minute set it anew: it never
  // drifts, whether the machine slept or the usual time changed.
  let fill = $state<HTMLElement>();
  $effect(() => {
    void $minuteClock;
    if (!fill || !usual || progress === null) return;
    if (demo || prefersReducedMotion.current) return;
    const scale = upright ? 'scaleY' : 'scaleX';
    const moving = fill.animate(
      { transform: [`${scale}(0)`, `${scale}(1)`] },
      { duration: usual, fill: 'forwards' },
    );
    moving.currentTime = runElapsed(run, Date.now(), true);
    return () => moving.cancel();
  });
</script>

<!-- Elapsed against usual time, on the lower edge of the positioned box around
     it: a faint track, and a fill while the usual time is known. A run that has
     not started has nothing to compare. -->
{#if run.status === 'in_progress'}<span
    class="run-progress"
    class:upright
    aria-hidden="true"
  >
    {#if progress !== null}<span
        class="run-progress-fill"
        bind:this={fill}
        style:--fill={progress}
      ></span>{/if}
  </span>{/if}
