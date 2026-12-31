<script module lang="ts">
  export type NoticeTone = 'subtle' | 'warning' | 'danger';
</script>

<script lang="ts">
  import Icon from './Icon.svelte';
  import NoticeBanner from './NoticeBanner.svelte';
  import {
    focusAfterNotice,
    ignoreHeld,
    neighbourNotice,
    secondClick,
  } from './focus';
  import { m } from './i18n/index.svelte';
  import type { Notice } from './notices.svelte';
  import { isTypingTarget } from './shortcuts';
  import type { Snapshot, UpdateInfo } from './types';
  import type { Page } from './view.svelte';

  let {
    page,
    update,
    demo,
    snapshot,
    error,
    notices,
    showsAccount,
    paused = false,
    onShowUpdate,
    onShowRun,
    onDismissNotice,
  }: {
    page: Page;
    update: UpdateInfo | null;
    demo: boolean;
    snapshot: Snapshot | null;
    error: string;
    /** General notice and per-target start results, oldest first. */
    notices: Notice[];
    /** Whether the panel shows this account, its Verlauf included, right now. */
    showsAccount: (accountId: string) => boolean;
    /** A dialog hides the notices: none closes on its own meanwhile. */
    paused?: boolean;
    onShowUpdate: () => void;
    onShowRun: (runId: number) => void;
    onDismissNotice: (id: number) => void;
  } = $props();
  /** The version whose banner was closed this session; a newer one shows again. */
  let dismissedUpdate = $state('');
  /** Like a notice: focus moves on first, so closing never drops it to <body>. */
  function dismissUpdate(event: MouseEvent, version: string) {
    if (secondClick(event)) return;
    const banner = (event.currentTarget as HTMLElement).closest<HTMLElement>(
      '.notice-banner',
    );
    if (banner?.contains(document.activeElement))
      focusAfterNotice(neighbourNotice(banner));
    dismissedUpdate = version;
  }

  /** A notice about another account than the one shown offers no action. */
  const here = (notice: Notice) =>
    !notice.accountId || showsAccount(notice.accountId);
  /**
   * Ctrl+Z presses the newest „Rückgängig“ on offer, which by Tab is out of
   * reach within its 8 s on a long list. One per press, not one per repeat; a
   * text field keeps the key for its own text.
   */
  function undoNewest(event: KeyboardEvent) {
    const { ctrlKey, metaKey, altKey, shiftKey, repeat, target } = event;
    if (!(ctrlKey || metaKey) || altKey || shiftKey) return;
    if (event.key.toLowerCase() !== 'z' || repeat || paused) return;
    if (event.defaultPrevented || isTypingTarget(target)) return;
    const offer = notices
      .filter((item) => item.action?.label === m().common.undo && here(item))
      .at(-1);
    if (!offer) return;
    event.preventDefault();
    dock
      ?.querySelector<HTMLElement>(
        `[data-notice="${CSS.escape(offer.key)}"] .text-button`,
      )
      ?.click();
  }

  let dock = $state<HTMLElement>();
  /** The list above the dock: it gets shorter by what the banners take. */
  const list = () => document.querySelector<HTMLElement>('.tray .content');
  let before = { page: '', scrollTop: 0, height: 0, newest: 0, error: '' };
  /**
   * Empty space below the last row. A list scrolled to its end would slide
   * down once a banner goes, under a pointer that aims at a row: the banner's
   * height stays there until the user scrolls up.
   */
  let room = 0;
  function setRoom(node: HTMLElement, next: number) {
    room = next;
    node.style.setProperty('--dock-room', `${room}px`);
  }
  /** How much room the place in the list needs; the heights are rounded. */
  function missing(node: HTMLElement, scrollTop: number) {
    const over = scrollTop - (node.scrollHeight - room - node.clientHeight);
    return scrollTop > 0 && over > 0 ? over + 1 : 0;
  }
  function onListScroll(event: Event) {
    const node = event.currentTarget as HTMLElement;
    if (room) setRoom(node, Math.min(room, missing(node, node.scrollTop)));
  }
  const banners = () => [update, dismissedUpdate, snapshot, error, notices];

  $effect(() => {
    const node = list();
    node?.addEventListener('scroll', onListScroll);
    return () => node?.removeEventListener('scroll', onListScroll);
  });
  $effect.pre(() => {
    void banners();
    before.scrollTop = list()?.scrollTop ?? 0;
    before.height = dock?.offsetHeight ?? 0;
  });
  $effect(() => {
    void banners();
    const node = list();
    if (!node || !dock) return;
    // Another page starts at its own top.
    if (before.page === page) {
      const given = room + before.height - dock.offsetHeight;
      setRoom(
        node,
        Math.max(0, Math.min(given, missing(node, before.scrollTop))),
      );
      if (room) node.scrollTop = Math.max(node.scrollTop, before.scrollTop);
    }
    before.page = page;
    // What just came is in view, also when the dock scrolls: the error at its
    // end, or the newest notice before it.
    const newest = notices.at(-1)?.id ?? 0;
    if (error && error !== before.error)
      dock.lastElementChild?.scrollIntoView({ block: 'nearest' });
    else if (newest > before.newest)
      [...dock.querySelectorAll('[data-notice]')]
        .at(-1)
        ?.scrollIntoView({ block: 'nearest' });
    before.newest = newest;
    before.error = error;
  });
</script>

<svelte:window onkeydown={undoNewest} />

<!-- Between the list and the footer: a banner that comes or goes moves no row
     and shows wherever the list is scrolled to. -->
<div class="notice-dock" bind:this={dock}>
  {#if update && !demo && dismissedUpdate !== update.version}<div
      class="alert subtle notice-banner"
      role="status"
    >
      <Icon name="refresh" size={16} /><span>
        {m().shell.banners.update(update.version)}
      </span><button
        class="text-button"
        onclick={() => onShowUpdate()}
        onkeydown={ignoreHeld}
      >
        {m().shell.banners.view}
      </button><button
        class="icon-button small"
        aria-label={m().shell.banners.closeHint}
        onclick={(event) => dismissUpdate(event, update.version)}
        onkeydown={ignoreHeld}
      >
        <Icon name="close" size={13} />
      </button>
    </div>{/if}
  {#if snapshot?.stale || snapshot?.connectivity === 'forbidden' || (!demo && snapshot?.message && snapshot.accounts.length > 0)}<div
      class="alert warning"
      role="status"
    >
      <Icon name="warning" size={16} /><span>
        {snapshot.message ??
          (demo ? m().shell.banners.demoUnavailable : m().shell.banners.stale)}
      </span>
    </div>{/if}
  {#each notices as notice (notice.id)}
    {@const runId = here(notice) ? notice.runId : undefined}
    {@const action = here(notice) ? notice.action : undefined}
    <NoticeBanner
      key={notice.key}
      text={notice.text}
      tone={notice.tone}
      actionLabel={action?.label ??
        (runId ? m().common.showInHistory : undefined)}
      onAction={action?.run ?? (runId ? () => onShowRun(runId) : undefined)}
      actionOff={action?.off?.()}
      navigates={!action}
      timeout={notice.timeout}
      {paused}
      onDismiss={() => onDismissNotice(notice.id)}
    />
  {/each}
  {#if error}<div class="alert danger" role="alert">
      <Icon name="warning" size={16} /><span>{error}</span>
    </div>{/if}
</div>
