<script lang="ts">
  import Icon from './Icon.svelte';
  import ReleaseLock from './ReleaseLock.svelte';
  import RunLink from './RunLink.svelte';
  import { holdFocus } from './focus';
  import { m } from './i18n/index.svelte';
  import { safeGitHubUrl } from './safeGitHubUrl';
  import type { DispatchOutcome, Run, UncertainStart } from './types';

  let {
    outcome,
    error,
    notice,
    noticeTone,
    uncertain,
    demo,
    native,
    checking,
    releasable,
    claim,
    openRun,
    releasing,
    startOff,
    onStartWithout,
    onCheckStatus,
    onRelease,
    onShowRun,
    onLinkError,
  }: {
    /** This dialog's start result, if it has one. */
    outcome: DispatchOutcome | null;
    error: string;
    notice: string;
    noticeTone: 'subtle' | 'warning';
    /** The target is quarantined by an earlier start with unknown outcome. */
    uncertain: boolean;
    demo: boolean;
    native: boolean;
    /** A status refresh is running. */
    checking: boolean;
    /** A claim (persisted, or this session's untimed lock) exists, so it can be released. */
    releasable: boolean;
    /** The claim the confirmation holds on to when it opens (untimed for a session lock). */
    claim?: UncertainStart | undefined;
    /** An open run of the chosen workflow on the chosen ref, shown without a result. */
    openRun?: Run | null | undefined;
    releasing: boolean;
    /** Why no start can go out right now, as the start button's tooltip. */
    startOff: string | null;
    /** Starts without the inputs the outcome asks about. */
    onStartWithout: (leaveOut: string[]) => void;
    onCheckStatus: () => void;
    onRelease: (claim?: UncertainStart) => Promise<void>;
    onShowRun: (runId: number) => void;
    onLinkError: (message: string) => void;
  } = $props();
  let box = $state<HTMLElement>();
  let errorBox = $state<HTMLElement>();
  let noticeBox = $state<HTMLElement>();
  /** The start waits for an answer; nothing was refused for good. */
  const asks = $derived(!!outcome?.leftOut?.length);
  const runUrl = $derived(safeGitHubUrl(outcome?.htmlUrl ?? ''));

  /** Brings a fresh result or error into view and moves focus to it. */
  export function focus() {
    const target = box ?? errorBox ?? noticeBox;
    target?.scrollIntoView({ block: 'nearest' });
    target?.focus({ preventScroll: true });
  }

  // The hint about an open run goes with that run, or for a lock or an error,
  // while its button may have focus: focus then stays in the dialog, on no
  // control, so a pressed key does nothing else.
  let restoreFocus = () => {};
  $effect.pre(() => {
    void [openRun, uncertain, error];
    restoreFocus = holdFocus((active) => {
      if (!active.matches('[data-open-run]')) return undefined;
      const dialog = active.closest<HTMLElement>('[role="dialog"]');
      return () => dialog;
    });
  });
  $effect(() => {
    void [openRun, uncertain, error];
    restoreFocus();
  });
</script>

{#if error}<div
    class="alert danger"
    role="alert"
    tabindex="-1"
    bind:this={errorBox}
  >
    <Icon name="warning" size={16} /><span>{error}</span>
  </div>{/if}
{#if notice}<div
    class={`alert ${noticeTone}`}
    role="status"
    tabindex="-1"
    bind:this={noticeBox}
  >
    <Icon
      name={noticeTone === 'warning' ? 'warning' : 'check'}
      size={16}
    /><span>{notice}</span>
  </div>{/if}

<!-- A running check turns its button off via aria-disabled, not disabled,
     so a keyboard press keeps focus there instead of dropping it to <body>. -->
{#snippet checkStatus()}<button
    type="button"
    class="text-button"
    onclick={() => !checking && onCheckStatus()}
    aria-disabled={checking ? 'true' : undefined}
  >
    {m().dispatch.uncertain.checkStatus}<Icon name="refresh" size={12} />
  </button>{#if releasable}<ReleaseLock
      {releasing}
      {claim}
      {onRelease}
    />{/if}{/snippet}

{#if outcome}<div
    class="outcome"
    class:accepted={outcome.state === 'accepted'}
    class:uncertain={outcome.state === 'uncertain' || asks}
    class:rejected={outcome.state === 'rejected' && !asks}
    role="status"
    tabindex="-1"
    bind:this={box}
  >
    <Icon name={outcome.state === 'accepted' ? 'check' : 'warning'} size={18} />
    <div>
      <strong>
        {outcome.state === 'accepted'
          ? demo
            ? m().dispatch.outcome.acceptedDemo
            : m().dispatch.outcome.accepted
          : outcome.state === 'uncertain'
            ? m().dispatch.uncertain.title
            : asks
              ? m().dispatch.outcome.notStartedYet
              : m().dispatch.outcome.rejected}
      </strong>
      <p>{outcome.message}</p>
      {#if outcome.state === 'accepted' && outcome.runId}
        {@const runId = outcome.runId}
        {#if runUrl}<RunLink
            url={runUrl}
            label={m().dispatch.outcome.viewRun(runId)}
            {native}
            onError={onLinkError}
          />{/if}
        <button
          type="button"
          class="text-button"
          onclick={() => onShowRun(runId)}
        >
          {m().dispatch.outcome.showInHistory}<Icon name="arrow" size={13} />
        </button>
      {/if}
      {#if outcome.leftOut?.length}{@const names = outcome.leftOut}<button
          type="button"
          class="text-button"
          onclick={(event) =>
            event.detail <= 1 && !startOff && onStartWithout(names)}
          aria-disabled={startOff ? 'true' : undefined}
          title={startOff ?? undefined}
        >
          {m().dispatch.outcome.startWithout(names.length)}
        </button>{/if}
      {#if outcome.state === 'uncertain'}{@render checkStatus()}{/if}
    </div>
  </div>
{:else if uncertain}<div class="outcome uncertain" role="status">
    <Icon name="warning" size={18} />
    <div>
      <strong>{m().dispatch.uncertain.title}</strong>
      <p>{m().dispatch.uncertain.locked}</p>
      {@render checkStatus()}
    </div>
  </div>
{:else if openRun && !error}{@const runId = openRun.id}
  <div class="alert subtle" role="status">
    <Icon name="activity" size={16} /><span>
      {m().dispatch.dialog.alreadyRunning(runId)}
    </span><button
      type="button"
      class="text-button"
      data-open-run
      onclick={() => onShowRun(runId)}
    >
      {m().dispatch.outcome.showInHistory}<Icon name="arrow" size={13} />
    </button>
  </div>{/if}
