<script lang="ts">
  import Icon from './Icon.svelte';
  import { copyLink, openRunLink } from './RunLink.svelte';
  import type { NoticeTone } from './StatusBanners.svelte';
  import { m } from './i18n/index.svelte';
  import { menu, openingFocus, type MenuFocus } from './menu';
  import { place, type Point } from './menuPlace';
  import { fullRepo } from './model';
  import { safeGitHubUrl, safeRepoUrl } from './safeGitHubUrl';
  import type { Repo, Run } from './types';

  let {
    repo,
    latest,
    hidden,
    native,
    demo,
    onNotice,
    onHide,
  }: {
    repo: Repo;
    /** The repository's latest run, if any. */
    latest: Run | undefined;
    /** Hidden from the lists; only a search shows it. */
    hidden: boolean;
    native: boolean;
    demo: boolean;
    /** Panel banner for link results. */
    onNotice: (text: string, tone: NoticeTone) => void;
    /** Hides the repository (true) or shows it again (false), at once. */
    onHide: (hidden: boolean) => void;
  } = $props();

  const id = $props.id();
  let open = $state(false);
  let initial = $state<MenuFocus>('first');
  /** Where a right click opened the menu; null: under the button. */
  let pointer = $state<Point | null>(null);
  let trigger = $state<HTMLButtonElement>();

  const name = $derived(fullRepo(repo));
  const runUrl = $derived(latest ? safeGitHubUrl(latest.htmlUrl) : null);
  // Demo repositories are fictional: no link to a real page.
  const repoUrl = $derived(demo ? null : safeRepoUrl(repo.owner, repo.name));
  const linkError = (message: string) => onNotice(message, 'warning');
  function copy() {
    if (repoUrl) void copyLink(repoUrl, onNotice, m().repos.menu.copyFailed);
  }

  function show(focus: MenuFocus, at: Point | null = null) {
    initial = focus;
    pointer = at;
    open = true;
  }
  /** Closes first, so focus is on the button when the action runs. */
  function run(action: () => void) {
    trigger?.focus();
    open = false;
    action();
  }
  function onTriggerKey(event: KeyboardEvent) {
    const focus = openingFocus(event.key);
    if (!focus) return;
    event.preventDefault();
    show(focus);
  }

  function close() {
    open = false;
  }

  // A right click on the repository's row opens the same menu at the pointer,
  // but on a run state that opens its run: there the run's own menu opens.
  $effect(() => {
    const row = trigger?.closest<HTMLElement>('[data-repo-id]');
    if (!row) return;
    const onContext = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('label.run-state')) return;
      event.preventDefault();
      // Inside the open menu a right click changes nothing.
      if (target?.closest('[role="menu"]')) return;
      trigger?.focus();
      // The context-menu key reports no pointer: open under the button.
      show(
        'first',
        event.button === 2 ? { x: event.clientX, y: event.clientY } : null,
      );
    };
    row.addEventListener('contextmenu', onContext);
    return () => row.removeEventListener('contextmenu', onContext);
  });
</script>

<div class="repo-menu">
  <button
    bind:this={trigger}
    type="button"
    class="icon-button repo-menu-button"
    class:open
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls={open ? `${id}-menu` : undefined}
    aria-label={m().repos.menu.actionsFor(name)}
    title={m().repos.menu.actionsTitle}
    onclick={() => (open ? (open = false) : show('first'))}
    onkeydown={onTriggerKey}
  >
    <Icon name="more" size={16} />
  </button>
  {#if open}
    <!-- tabindex="-1": a press on the padding focuses the menu
         itself, so focusout does not close it. -->
    <div
      id={`${id}-menu`}
      class="menu placed-menu"
      role="menu"
      tabindex="-1"
      aria-label={m().repos.menu.actionsFor(name)}
      use:place={{ trigger, pointer, onClose: close }}
      use:menu={{ trigger, initial, onClose: close }}
    >
      {#if latest}{#if runUrl}<a
            class="menu-item"
            role="menuitem"
            tabindex="-1"
            href={runUrl}
            target="_blank"
            rel="noopener noreferrer"
            onclick={(event) =>
              run(() => openRunLink(event, runUrl, native, linkError))}
            onauxclick={(event) => {
              if (event.button === 1)
                run(() => openRunLink(event, runUrl, native, linkError));
            }}
          >
            <Icon name="external" size={16} />{m().repos.menu.openLastRun}
          </a>{:else}<button
            type="button"
            class="menu-item"
            role="menuitem"
            tabindex="-1"
            disabled
            title={demo
              ? m().repos.menu.demoRunNoLink
              : m().repos.menu.runNoLink}
          >
            <Icon name="external" size={16} />{m().repos.menu.openLastRun}
          </button>{/if}{/if}
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        tabindex="-1"
        disabled={!repoUrl}
        title={repoUrl
          ? repoUrl
          : demo
            ? m().repos.demoRepoNoLink
            : m().repos.repoNoLink}
        onclick={() => run(copy)}
      >
        <Icon name="copy" size={16} />{m().repos.menu.copyLink}
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        tabindex="-1"
        title={hidden ? m().repos.menu.showTitle : m().repos.menu.hideTitle}
        onclick={() => run(() => onHide(!hidden))}
      >
        <Icon name={hidden ? 'eye' : 'eyeOff'} size={16} />{hidden
          ? m().repos.menu.show
          : m().repos.menu.hide}
      </button>
    </div>
  {/if}
</div>
