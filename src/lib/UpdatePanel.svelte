<script lang="ts">
  import Icon from './Icon.svelte';
  import { onMount } from 'svelte';
  import type { AutoUpdateChoice } from './autoUpdateChoice.svelte';
  import { minuteClock } from './clock';
  import { clockTime, dateTime, relativeTime, sameDay } from './format';
  import { m } from './i18n/index.svelte';
  import type { DownloadProgress, UpdateInfo } from './types';
  import { changelogSummary, releaseDate, type UpdatePhase } from './updates';

  let {
    currentVersion,
    native,
    info,
    phase,
    progress,
    error,
    checkedAt,
    autoUpdate,
    onCheck,
    onInstall,
  }: {
    currentVersion: string;
    native: boolean;
    info: UpdateInfo | null;
    phase: UpdatePhase;
    progress: DownloadProgress;
    error: string;
    /** When the last check succeeded (epoch ms), null before. */
    checkedAt: number | null;
    /** „Updates automatisch installieren“, staged until the dialog's „Speichern“. */
    autoUpdate: AutoUpdateChoice;
    onCheck: () => void;
    /** Downloads, verifies and installs in one go; the app then restarts. */
    onInstall: () => void;
  } = $props();
  const busy = $derived(
    ['checking', 'downloading', 'verifying', 'installing'].includes(phase),
  );
  const percent = $derived(
    progress.total
      ? Math.min(100, Math.floor((progress.downloaded / progress.total) * 100))
      : undefined,
  );
  const published = $derived(info ? releaseDate(info.date) : '');
  const bullets = $derived(info ? changelogSummary(info.notes) : []);

  /** Download, check and install: one area that replaces „Installieren“. */
  let progressArea = $state<HTMLElement>();
  let installButton = $state<HTMLButtonElement>();
  /** „Installieren“ was pressed; its progress area takes the focus. */
  let follow = false;
  /** The progress area held the focus when it went; the retry takes it. */
  let refocus = $state(false);
  /** Focus fell to <body>, e.g. with a removed element. */
  const focusLost = () =>
    !document.activeElement || document.activeElement === document.body;
  // The pressed button is replaced, so focus would fall to <body> (WCAG
  // 2.4.3): it moves to the progress area, and back to the button when a
  // failed install brings it back as „Erneut versuchen“.
  $effect(() => {
    const area = progressArea;
    if (!area) return;
    if (follow) {
      follow = false;
      area.focus();
    }
    return () => {
      if (area.contains(document.activeElement) || focusLost()) refocus = true;
    };
  });
  $effect(() => {
    if (!installButton || !refocus) return;
    refocus = false;
    if (focusLost()) installButton.focus();
  });
  function install() {
    follow = true;
    onInstall();
  }
  onMount(() => void autoUpdate.read());
</script>

<section class="update-panel" aria-label={m().updates.label}>
  <div class="update-row">
    <div class="update-version">
      <strong>{m().updates.version(currentVersion)}</strong>
      <!-- From another day it says how old it is, like the footer's time: a
           bare „09:42“ would pass for today. -->
      {#if native && checkedAt !== null}{@const today = sameDay(
          checkedAt,
          $minuteClock,
        )}<span title={today ? undefined : dateTime(checkedAt)}>
          {m().updates.lastChecked(
            today
              ? clockTime(checkedAt)
              : relativeTime(checkedAt, $minuteClock),
          )}
        </span>{/if}
    </div>
    <!-- The icon spins while the check runs, like the app bar's refresh.
         Off via aria-disabled: a pressed check keeps focus here. -->
    {#if native}<button
        class="secondary-button"
        class:spinning={phase === 'checking'}
        aria-disabled={busy ? 'true' : undefined}
        onclick={() => !busy && onCheck()}
      >
        <Icon name="refresh" size={14} />{m().updates.check}
      </button>{/if}
  </div>
  <!-- The input repeats the label's tooltip: only its own title becomes the
       switch's accessible description. -->
  <label class="switch-row" title={m().updates.autoHint}>
    <span>{m().updates.auto}</span>
    <input
      type="checkbox"
      title={m().updates.autoHint}
      checked={autoUpdate.value}
      indeterminate={autoUpdate.saved === null}
      disabled={autoUpdate.saved === null}
      onchange={(event) => {
        autoUpdate.stage(event.currentTarget.checked);
        event.currentTarget.checked = autoUpdate.value;
      }}
    /><span class="switch" aria-hidden="true"></span>
  </label>
  {#if autoUpdate.error}<div class="alert danger" role="alert">
      <Icon name="warning" size={14} /><span>{autoUpdate.error}</span>
    </div>{/if}
  {#if !native}
    <p class="update-line">{m().updates.demo}</p>
  {:else if phase === 'current'}
    <p class="update-line update-ok" role="status">
      <Icon name="check" size={14} />{m().updates.current}
    </p>
  {:else if info}
    <div class="update-release">
      <!-- A status like „Aktuell.“: a check that found an update says so. -->
      <p class="update-title" role="status">
        <strong>
          {m().updates.available(info.version)}
        </strong>{#if published}<span>{published}</span>{/if}
      </p>
      {#if bullets.length}<ul
          class="update-notes"
          aria-label={m().updates.notes}
        >
          {#each bullets as bullet, index (index)}<li>{bullet}</li>{/each}
        </ul>{/if}
      {#if phase === 'downloading' || phase === 'verifying' || phase === 'installing'}
        <!-- One element through all three stages, so the focus moved here
             from „Installieren“ stays until the app restarts. -->
        <div
          class="update-step"
          role="group"
          tabindex="-1"
          aria-label={m().updates.progress}
          bind:this={progressArea}
        >
          {#if phase === 'downloading'}
            <div class="update-progress" role="status">
              <!-- The bar gives assistive tech its value: announced as text,
                   every percent would be read out. -->
              <label for="update-download">
                {m().updates.downloading}{#if percent !== undefined}<span
                    aria-hidden="true"
                  >
                    {` ${percent} %`}
                  </span>{/if}
              </label>
              {#if percent === undefined}<progress id="update-download"
                ></progress>{:else}<progress
                  id="update-download"
                  max="100"
                  value={percent}
                ></progress>{/if}
            </div>
          {:else if phase === 'verifying'}
            <p class="update-line" role="status">{m().updates.verifying}</p>
          {:else}
            <p class="update-line" role="status">
              {m().updates.installing}
            </p>
          {/if}
        </div>
      {:else}
        {#if error}<div class="alert danger" role="alert">
            <Icon name="warning" size={14} /><span>{error}</span>
          </div>{/if}
        <!-- Stays on during a background check, which it waits for. -->
        <button
          class="primary-button"
          onclick={install}
          bind:this={installButton}
        >
          {error ? m().common.retry : m().updates.install}
        </button>
      {/if}
    </div>
  {/if}
  {#if error && !info}<div class="alert danger" role="alert">
      <Icon name="warning" size={14} /><span>{error}</span>
    </div>{/if}
</section>
