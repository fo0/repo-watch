<script lang="ts">
  import { onMount } from 'svelte';
  import { m } from './i18n/index.svelte';
  import {
    formatRefresh,
    presetIndex,
    REFRESH_DEFAULT,
    REFRESH_MAX,
    REFRESH_MIN,
    REFRESH_PRESETS,
    refreshError,
  } from './refresh';
  import type { RefreshChoice } from './refresh.svelte';

  // Slider and own value stage a choice; the dialog's „Speichern“ writes it.
  // Enter in the own value presses that „Speichern“ (`onSubmit`).
  let {
    choice,
    onSubmit = () => {},
  }: { choice: RefreshChoice; onSubmit?: () => void } = $props();
  const LAST = REFRESH_PRESETS.length - 1;
  const RECOMMENDED = presetIndex(REFRESH_DEFAULT);
  const valid = $derived(!choice.invalid);
  /** Until the interval was read, no value shows and none can be staged. */
  const unread = $derived(choice.saved === null);
  /** An invalid own value leaves the slider where the setting stands. */
  const shown = $derived(
    valid ? choice.value : (choice.saved ?? REFRESH_DEFAULT),
  );
  const label = $derived(unread ? undefined : formatRefresh(shown));
  onMount(() => void choice.read());
</script>

<section class="setting refresh-setting" aria-labelledby="refresh-heading">
  <div class="refresh-head">
    <h3 id="refresh-heading">{m().settings.refresh.heading}</h3>
    <output for="refresh-slider refresh-custom">{label}</output>
  </div>
  <div class="refresh-track">
    <input
      id="refresh-slider"
      type="range"
      min="0"
      max={LAST}
      step="1"
      value={presetIndex(shown)}
      aria-labelledby="refresh-heading"
      aria-valuetext={label}
      disabled={unread}
      title={m().settings.refresh.recommendedHint}
      oninput={(event) =>
        choice.stage(
          REFRESH_PRESETS[event.currentTarget.valueAsNumber] ?? REFRESH_DEFAULT,
        )}
    />
    <span
      class="refresh-tick"
      style:--at={RECOMMENDED / LAST}
      title={m().settings.refresh.recommended}
      aria-hidden="true"
    ></span>
  </div>
  <!-- The tooltip sits on the wrapper: on the input it would repeat the
       accessible name as a description. -->
  <div class="refresh-custom" title={m().settings.refresh.custom}>
    <input
      id="refresh-custom"
      type="number"
      min={REFRESH_MIN}
      max={REFRESH_MAX}
      step="1"
      inputmode="numeric"
      aria-label={m().settings.refresh.customLabel}
      value={unread || Number.isNaN(choice.value) ? '' : choice.value}
      disabled={unread}
      aria-invalid={valid ? undefined : 'true'}
      aria-describedby={valid ? undefined : 'refresh-error'}
      oninput={(event) => choice.stage(event.currentTarget.valueAsNumber)}
      onkeydown={(event) => {
        if (event.key !== 'Enter' || event.isComposing || event.repeat) return;
        event.preventDefault();
        onSubmit();
      }}
    />
    <span aria-hidden="true">s</span>
  </div>
  <!-- Announced as it appears: focus stays in the field being typed in. -->
  {#if !valid}<p
      id="refresh-error"
      class="refresh-error setting-wide"
      role="alert"
    >
      {refreshError()}
    </p>{/if}
</section>
