<script lang="ts">
  import Icon from './Icon.svelte';
  import type { NoticeTone } from './StatusBanners.svelte';
  import {
    focusAfterNotice,
    focusLost,
    ignoreHeld,
    neighbourNotice,
    secondClick,
  } from './focus';
  import { m } from './i18n/index.svelte';

  let {
    key,
    text,
    tone,
    actionLabel,
    onAction,
    actionOff,
    navigates = true,
    timeout,
    paused = false,
    onDismiss,
  }: {
    /** The notice's key; a failed action finds its own notice again by it. */
    key: string;
    text: string;
    tone: NoticeTone;
    /** Optional follow-up action, e.g. „Im Verlauf anzeigen“. */
    actionLabel?: string | undefined;
    onAction?: (() => void) | undefined;
    /** Why the action cannot run right now, as its tooltip. */
    actionOff?: string | null | undefined;
    /** The action leads elsewhere (arrow icon) rather than acting in place. */
    navigates?: boolean;
    /**
     * Closes after this many milliseconds. A notice with an action waits
     * while hovered or focused; a plain one closes regardless, but not under
     * a pointer that moved onto its ×: the click would land on the row behind
     * it. One that came up under a resting pointer closes.
     */
    timeout?: number | undefined;
    /** Holds the timeout, e.g. while a dialog hides the notice; restarts in full after. */
    paused?: boolean;
    onDismiss: () => void;
  } = $props();
  let hovered = $state(false);
  let focused = $state(false);
  let aimed = $state(false);
  /** Only an action is worth holding the notice for. */
  const holds = $derived(!!(actionLabel && onAction));

  $effect(() => {
    if (!timeout || paused || aimed || (holds && (hovered || focused))) return;
    // Starts over once the pointer and focus have left and no dialog hides
    // the notice any more.
    const timer = setTimeout(() => onDismiss(), timeout);
    return () => clearTimeout(timer);
  });
  /**
   * The tray popup hides without a `pointerleave`: a hidden or unfocused
   * window holds no notice, so none stays forever.
   */
  function release() {
    hovered = focused = aimed = false;
  }

  /** Focus target if this notice closes while focused, kept while it is listed. */
  let neighbour: HTMLElement | null = null;
  /** The action just ran and places focus itself (the run, the restored card). */
  let actionOwnsFocus = false;

  /** Tracks whether the pointer or the focus is inside the notice. */
  function engagement(node: HTMLElement) {
    const enter = () => (hovered = true);
    const leave = () => (hovered = false);
    const focusIn = () => {
      focused = true;
      neighbour = neighbourNotice(node);
    };
    // Settles after the current update: the list may be removing this notice
    // right now (Chromium fires `focusout` before the node is gone), and
    // writing state in the middle of that update throws
    // `state_unsafe_mutation`. A removed notice that held focus hands it on,
    // unless the action that closed it places focus itself.
    const focusOut = () =>
      queueMicrotask(() => {
        if (node.isConnected)
          focused =
            document.hasFocus() && node.contains(document.activeElement);
        else if (!actionOwnsFocus && focusLost()) focusAfterNotice(neighbour);
      });
    node.addEventListener('pointerenter', enter);
    node.addEventListener('pointerleave', leave);
    node.addEventListener('focusin', focusIn);
    node.addEventListener('focusout', focusOut);
    return {
      destroy() {
        node.removeEventListener('pointerenter', enter);
        node.removeEventListener('pointerleave', leave);
        node.removeEventListener('focusin', focusIn);
        node.removeEventListener('focusout', focusOut);
      },
    };
  }

  /** Moves focus on first, so closing never drops it to <body>. */
  function close(event: MouseEvent) {
    if (secondClick(event)) return;
    const self = event.currentTarget;
    if (self instanceof HTMLElement && self === document.activeElement) {
      const banner = self.closest<HTMLElement>('.notice-banner');
      focusAfterNotice(banner ? neighbourNotice(banner) : null);
    }
    onDismiss();
  }
  function act(event: MouseEvent) {
    // The second click of a double-click never runs what moved under it.
    if (actionOff || event.detail > 1) return;
    actionOwnsFocus = true;
    // The action closes the notice within this task, if at all.
    setTimeout(() => (actionOwnsFocus = false));
    onAction?.();
  }
</script>

<svelte:window onblur={release} />
<svelte:document onvisibilitychange={() => document.hidden && release()} />

<div
  class={`alert ${tone} notice-banner`}
  data-notice={key}
  role={tone === 'danger' ? 'alert' : 'status'}
  use:engagement
>
  <Icon name={tone === 'subtle' ? 'check' : 'warning'} size={16} /><span>
    {text}
  </span>{#if actionLabel && onAction}<button
      class="text-button"
      onclick={act}
      onkeydown={ignoreHeld}
      aria-disabled={actionOff ? 'true' : undefined}
      title={actionOff ?? undefined}
    >
      {actionLabel}{#if navigates}<Icon name="arrow" size={13} />{/if}
    </button>{/if}<button
    class="icon-button small"
    aria-label={m().shell.closeNotice}
    onpointermove={() => (aimed = true)}
    onpointerleave={() => (aimed = false)}
    onclick={close}
    onkeydown={ignoreHeld}
  >
    <Icon name="close" size={13} />
  </button>
</div>
