<script lang="ts">
  import Icon from './Icon.svelte';
  import { minuteClock } from './clock';
  import { clockTime, dateTime, relativeTime, sameDay } from './format';
  import { m } from './i18n/index.svelte';
  import type { Snapshot } from './types';

  let {
    stale,
    demo,
    connectivity,
    accountCount,
    demoAccountConnected,
    updatedAt,
    refreshing,
    canRefresh,
    onRefresh,
  }: {
    stale: boolean;
    demo: boolean;
    /** Undefined while the first snapshot loads. */
    connectivity: Snapshot['connectivity'] | undefined;
    accountCount: number;
    /** The browser demo simulated a connection for demo-dev. */
    demoAccountConnected: boolean;
    /** When the shown data was read; undefined before it was. */
    updatedAt: string | undefined;
    refreshing: boolean;
    /** False while the first snapshot loads; true again after a load error. */
    canRefresh: boolean;
    onRefresh: () => void;
  } = $props();
  const text = $derived(m().shell.footer);
  /**
   * Data from another day, e.g. after a night offline: it reads how old it is,
   * since a bare „09:42“ would pass for today; the exact time is in the tooltip.
   */
  const old = $derived(
    updatedAt !== undefined && !sameDay(updatedAt, $minuteClock),
  );
  const stamp = $derived(
    updatedAt === undefined
      ? ''
      : text.stamp(
          old ? relativeTime(updatedAt, $minuteClock) : clockTime(updatedAt),
        ),
  );
  const exact = $derived(
    old && updatedAt !== undefined
      ? ` · ${text.stamp(dateTime(updatedAt))}`
      : '',
  );
  /** Named after its text; the dot takes its colour from the same state. */
  const status = $derived(
    connectivity === 'offline' || connectivity === 'forbidden'
      ? connectivity
      : !demo && accountCount
        ? 'connected'
        : demoAccountConnected
          ? 'demoSimulated'
          : 'disconnected',
  );
</script>

<footer class="app-footer">
  <div
    class="connection"
    role="status"
    aria-label={text.connection}
    title={demo ? text.demoTitle : text.liveTitle}
  >
    <span
      class="connection-dot"
      class:offline={status === 'offline'}
      class:forbidden={status === 'forbidden'}
      class:disconnected={status === 'disconnected'}
    ></span>
    <span class="connection-copy">
      <span class="demo-tag">{demo ? 'Demo' : 'GitHub'}</span><span
        aria-hidden="true"
      >
        ·
      </span><span>{text[status]}</span>
    </span>
  </div>
  {#if stale}<span class="footer-stale">
      {demo ? text.staleDemo : text.stale}
    </span>{/if}
  <button
    onclick={() => !refreshing && onRefresh()}
    disabled={!canRefresh}
    aria-disabled={refreshing ? 'true' : undefined}
    title={`${demo ? text.refreshDemo : text.refreshLive}${exact}`}
    aria-label={!refreshing && stamp ? text.refreshStamp(stamp) : undefined}
  >
    {refreshing
      ? text.refreshing
      : stamp
        ? stamp
        : canRefresh
          ? text.reload
          : text.loading}<Icon name="refresh" size={12} />
  </button>
</footer>
