<script lang="ts">
  import Icon from './Icon.svelte';
  import { m } from './i18n/index.svelte';
  import { repositoryStatus } from './runs';
  import { sectionKey } from './shortcuts';
  import type { Run } from './types';

  let {
    runs,
    open,
    disabled,
    onToggle,
  }: {
    /** The account's open runs, whatever the search says. */
    runs: readonly Run[];
    /** The Verlauf is the shown page; a press leads back. */
    open: boolean;
    disabled: boolean;
    /** Gets this button, which takes focus back when the Verlauf closes. */
    onToggle: (opener: HTMLElement) => void;
  } = $props();

  const key = sectionKey('runs');
  const count = $derived(runs.length);
  const tone = $derived(repositoryStatus(runs, undefined)?.tone);
  const name = $derived(m().shell.pages.runs);
</script>

<!-- The badge hangs in the corner without a place in the layout: a run that
     starts or ends moves nothing in the bar. Where the Verlauf was opened from
     may be gone when it closes: focus then lands here (`data-maximize`). -->
<button
  type="button"
  class="icon-button history-button"
  data-maximize="runs"
  data-tone={tone}
  aria-label={count ? `${name}, ${m().shell.appBar.activeRuns(count)}` : name}
  aria-pressed={open}
  aria-keyshortcuts={`Control+${key}`}
  title={open
    ? m().shell.sections.backTitle
    : [
        name,
        ...(count ? [m().runs.active(count)] : []),
        m().shell.appBar.historyKey(key),
      ].join(' · ')}
  onclick={(event) => onToggle(event.currentTarget)}
  {disabled}
>
  <Icon name="activity" size={17} />{#if count}<span
      class="history-badge"
      aria-hidden="true"
    >
      {count > 99 ? '99+' : count}
    </span>{/if}
</button>
