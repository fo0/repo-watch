<script lang="ts" module>
  /** How long rows may go on moving after a turn of the wheel. */
  const SCROLL_MS = 1000;
</script>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import Icon from './Icon.svelte';
  import { ArmedConfirm, GUARD_MS } from './armedConfirm.svelte';
  import { ignoreHeld } from './focus';
  import { m } from './i18n/index.svelte';
  import type { RunAccess } from './runAccess';
  import { runLabel } from './runs';
  import type { Run } from './types';

  let {
    run,
    repo,
    access,
    start,
    rowSettled = () => true,
  }: {
    run: Run | undefined;
    /** Full repository name, e.g. `owner/name`. */
    repo: string;
    access: RunAccess;
    /** The button starts while no run can be stopped; without it there is none. */
    start?: {
      /** Accessible name. */
      name: string;
      title: string;
      /** Off via aria-disabled, so it keeps focus. */
      off: boolean;
      act: () => void;
    };
    /** False right after a run moved the row: the pointer meant another one. */
    rowSettled?: () => boolean;
  } = $props();

  /** The button asks „Abbrechen?“ first; a second click cancels. */
  const confirm = new ArmedConfirm<number>();
  onDestroy(() => {
    confirm.disarm();
    clearTimeout(guard);
  });
  const stop = $derived(run && access.canCancel(run) ? run : null);
  const text = $derived(m().runs.cancel);
  const name = $derived(stop ? runLabel(stop, repo) : '');
  const stopping = $derived(!!stop && access.isCancelling(stop));
  const armed = $derived(!!stop && !stopping && confirm.is(stop.id));

  // A refresh may turn stop into start, or into the stop of another run, right
  // under the pointer or a held key: a press meant for the one must never do
  // the other.
  const meaning = $derived(stop ? `stop ${stop.id}` : start ? 'start' : null);
  let known: string | null = null;
  /** For a moment no press counts, and the button looks off. */
  let guarding = $state(false);
  let guard: ReturnType<typeof setTimeout> | undefined;
  /**
   * The user brought mouse and button together, by a move or by the wheel: the
   * button did not just come to stand under a mouse at rest.
   */
  let aimed = false;
  /** `performance.now()` of the last turn of the wheel. */
  let scrolled = -Infinity;
  /** What the button meant when a pointer or a key went down on it. */
  let pointed: { id: number; meaning: string } | undefined;
  let keyed: string | undefined;
  function pause() {
    guarding = true;
    clearTimeout(guard);
    guard = setTimeout(() => (guarding = false), GUARD_MS);
  }
  $effect.pre(() => {
    if (meaning === known) return;
    // A button that was not there has no other meaning to be mistaken for.
    if (known && meaning) pause();
    known = meaning;
    confirm.disarm();
  });
  const settled = () => meaning === known && !guarding;
  /** '' in the guard: that press counts for nothing. */
  const meant = () => (settled() && meaning) || '';

  function pointerdown({ button, pointerId: id, pointerType }: PointerEvent) {
    // Meant for the row that stood here before: the button shows that the
    // press did not count.
    const meantHere = rowSettled() && (aimed || pointerType !== 'mouse');
    if (button === 0 && !meantHere && !guarding) pause();
    aimed = true;
    pointed = { id, meaning: meant() };
  }
  function press(event: MouseEvent) {
    // The click of a finger that went down on another row's button lands here
    // when the rows moved meanwhile: a pointer's click (`detail` above 0) needs
    // its own beginning. Assistive technology clicks without any.
    const { pointerId } = event as PointerEvent;
    const began = !event.detail
      ? (keyed ?? meaning)
      : pointed?.id === pointerId && pointed.meaning;
    pointed = keyed = undefined;
    if (!settled() || began !== meaning) return;
    if (!stop) {
      // The second click of a double-click never starts again.
      if (event.detail <= 1 && !start?.off) start?.act();
    } else if (!stopping) {
      const target = stop;
      confirm.press(target.id, event.detail, () => access.cancel(target));
    }
  }
  function keydown(event: KeyboardEvent) {
    ignoreHeld(event);
    if (!event.repeat && (event.key === 'Enter' || event.key === ' '))
      keyed = meant();
    if (stop) confirm.keydown(event, stop.id);
  }
</script>

<svelte:window onwheel={() => (scrolled = performance.now())} />

<!-- One button in every state, so focus and a pressed key stay on it. The slot
     keeps its size: „Abbrechen?“ grows out of it to the left, over what stands
     there, so nothing beside it moves. -->
{#if stop || start}<span class="run-stop-slot">
    <button
      class={stop ? 'run-stop' : 'pin-start'}
      class:armed
      data-cancel-run={stop?.id}
      aria-label={!stop
        ? start?.name
        : stopping
          ? text.pendingLabel(name)
          : armed
            ? text.armedLabel(name)
            : text.label(name)}
      aria-disabled={guarding || (stop ? stopping : start?.off)
        ? 'true'
        : undefined}
      title={!stop
        ? start?.title
        : stopping
          ? text.pendingTitle
          : armed
            ? text.confirmTitle
            : text.run}
      onclick={press}
      onpointerenter={() => (aimed = performance.now() - scrolled < SCROLL_MS)}
      onpointermove={() => (aimed = true)}
      onpointerleave={() => (aimed = false)}
      onpointerdown={pointerdown}
      onblur={() => {
        keyed = undefined;
        confirm.disarm();
      }}
      onkeydown={keydown}
    >
      {#if !stop}<Icon name="play" size={12} />{:else if stopping}<Icon
          name="spinner"
          size={13}
          class="cancel-spinner"
        />{:else if armed}{text.armed}{:else}<Icon name="stop" size={20} />{/if}
    </button>
  </span>{/if}
