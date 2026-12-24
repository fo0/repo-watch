<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import { startupNote, type Autostart } from './autostart.svelte';
  import { focusLost } from './focus';
  import { m } from './i18n/index.svelte';

  // The switch stages a choice; the dialog's „Speichern“ writes it.
  let { native, autostart }: { native: boolean; autostart: Autostart } =
    $props();
  const note = $derived(startupNote(autostart.current, autostart.busy));
  const status = $derived(autostart.current?.status);
  /** Windows itself blocks or hides RepoWatch's entry. */
  const vetoed = $derived(
    status === 'disabledByWindows' || status === 'unknownApproval',
  );
  onMount(() => void autostart.read());

  let checkbox = $state<HTMLInputElement>();
  let actions = $state<HTMLElement>();
  /** The repair buttons held the focus when they went. */
  let refocus = $state(false);
  // A repair that lets the switch work again removes its button, so focus
  // would fall to <body> (WCAG 2.4.3): it moves to the switch instead.
  $effect(() => {
    const area = actions;
    if (!area) return;
    return () => {
      if (area.contains(document.activeElement) || focusLost()) refocus = true;
    };
  });
  $effect(() => {
    if (!refocus || !checkbox || autostart.busy || !autostart.editable) return;
    refocus = false;
    if (focusLost()) checkbox.focus();
  });
</script>

<svelte:window onfocus={() => void autostart.read()} />

<section
  class="setting startup-panel"
  aria-labelledby="startup-heading"
  aria-busy={autostart.busy}
>
  {#if !native || status === 'unsupported'}
    <h3 id="startup-heading">{m().settings.startup.heading}</h3>
    <p class="setting-note">{native ? note : m().settings.startup.demo}</p>
  {:else}
    <h3 id="startup-heading" class="sr-only">
      {m().settings.startup.heading}
    </h3>
    <!-- The input repeats the label's tooltip: only its own title becomes the
         switch's accessible description. A status note takes its place. -->
    <label
      class="switch-row setting-wide"
      title={m().settings.startup.withWindowsHint}
    >
      <span>{m().settings.startup.withWindows}</span>
      <!-- A running read turns the switch off via aria-disabled, like the
           repair buttons below: it keeps focus when the panel comes back. -->
      <input
        type="checkbox"
        title={m().settings.startup.withWindowsHint}
        bind:this={checkbox}
        checked={autostart.checked}
        disabled={!autostart.editable}
        aria-disabled={autostart.busy ? 'true' : undefined}
        aria-describedby={note ? 'startup-status' : undefined}
        onclick={(event) => autostart.busy && event.preventDefault()}
        onchange={(event) => {
          autostart.stage(event.currentTarget.checked);
          event.currentTarget.checked = autostart.checked;
        }}
      /><span class="switch" aria-hidden="true"></span>
    </label>
    {#if note}<p
        id="startup-status"
        class="startup-status setting-wide"
        role="status"
      >
        {note}
      </p>{/if}
    {#if autostart.loaded && !autostart.editable}
      <div class="startup-actions setting-wide" bind:this={actions}>
        <!-- The repair buttons are off via aria-disabled while Windows is
             read, so the button pressed last keeps focus — also when the
             return from the Windows settings re-reads on window focus. -->
        <button
          class="secondary-button"
          aria-disabled={autostart.busy ? 'true' : undefined}
          onclick={autostart.read}
        >
          <Icon name="refresh" size={14} />{m().settings.startup.checkStatus}
        </button>
        {#if vetoed}
          <button
            class="secondary-button"
            aria-disabled={autostart.busy ? 'true' : undefined}
            onclick={() => !autostart.busy && autostart.openWindowsSettings()}
          >
            {m().settings.startup.openWindows}
          </button>
          {#if autostart.current?.registered}<button
              class="text-button"
              aria-disabled={autostart.busy ? 'true' : undefined}
              onclick={() => !autostart.busy && autostart.remove()}
            >
              {m().settings.startup.removeEntry}
            </button>{/if}
        {/if}
      </div>
    {/if}
    {#if autostart.error}<div class="alert danger setting-wide" role="alert">
        <Icon name="warning" size={16} /><span>{autostart.error}</span>
      </div>{/if}
  {/if}
</section>
