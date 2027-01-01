<script lang="ts">
  import Icon from './Icon.svelte';
  import { copyLink, openRunLink } from './RunLink.svelte';
  import type { NoticeTone } from './StatusBanners.svelte';
  import { m } from './i18n/index.svelte';
  import { menu } from './menu';
  import { MenuButton } from './menuButton.svelte';
  import { place } from './menuPlace';
  import { fullRepo } from './model';
  import { safeGitHubUrl, safeRepoUrl } from './safeGitHubUrl';
  import type { Repo, Run } from './types';

  let {
    repo,
    latest,
    hidden,
    showRuns,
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
    /** Opens the Verlauf with this repository's runs; null without any. */
    showRuns: (() => void) | null;
    native: boolean;
    demo: boolean;
    /** Panel banner for link results. */
    onNotice: (text: string, tone: NoticeTone) => void;
    /** Hides the repository (true) or shows it again (false), at once. */
    onHide: (hidden: boolean) => void;
  } = $props();

  const id = $props.id();
  const button = new MenuButton();

  const name = $derived(fullRepo(repo));
  const runUrl = $derived(latest ? safeGitHubUrl(latest.htmlUrl) : null);
  // Demo repositories are fictional: no link to a real page.
  const repoUrl = $derived(demo ? null : safeRepoUrl(repo.owner, repo.name));
  const linkError = (message: string) => onNotice(message, 'warning');
  function copy() {
    if (repoUrl) void copyLink(repoUrl, onNotice, m().repos.menu.copyFailed);
  }

  // A right click on the repository's row opens the same menu at the pointer,
  // but on a run state that opens its run: there the run's own menu opens.
  $effect(() => {
    const row = button.trigger?.closest<HTMLElement>('[data-repo-id]');
    if (!row) return;
    const onContext = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('label.run-state')) return;
      event.preventDefault();
      // Inside the open menu a right click changes nothing.
      if (target?.closest('[role="menu"]')) return;
      button.trigger?.focus();
      // The context-menu key reports no pointer: open under the button.
      button.show(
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
    bind:this={button.trigger}
    type="button"
    class="icon-button repo-menu-button"
    class:open={button.open}
    aria-haspopup="menu"
    aria-expanded={button.open}
    aria-controls={button.open ? `${id}-menu` : undefined}
    aria-label={m().repos.menu.actionsFor(name)}
    title={m().repos.menu.actionsTitle}
    data-focus-key={`menu:${repo.id}`}
    onclick={button.toggle}
    onkeydown={button.onKey}
  >
    <Icon name="more" size={16} />
  </button>
  {#if button.open}
    <!-- tabindex="-1": a press on the padding focuses the menu
         itself, so focusout does not close it. -->
    <div
      id={`${id}-menu`}
      class="menu placed-menu"
      role="menu"
      tabindex="-1"
      aria-label={m().repos.menu.actionsFor(name)}
      use:place={button.options}
      use:menu={button.options}
    >
      {#if latest}{#if runUrl}<a
            class="menu-item"
            role="menuitem"
            tabindex="-1"
            href={runUrl}
            target="_blank"
            rel="noopener noreferrer"
            onclick={(event) =>
              button.run(() => openRunLink(event, runUrl, native, linkError))}
            onauxclick={(event) => {
              if (event.button === 1)
                button.run(() => openRunLink(event, runUrl, native, linkError));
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
          </button>{/if}{/if}{#if showRuns}<button
          type="button"
          class="menu-item"
          role="menuitem"
          tabindex="-1"
          onclick={() => button.run(showRuns)}
        >
          <Icon name="activity" size={16} />{m().common.showInHistory}
        </button>{/if}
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
        onclick={() => button.run(copy)}
      >
        <Icon name="copy" size={16} />{m().repos.menu.copyLink}
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        tabindex="-1"
        title={hidden ? m().repos.menu.showTitle : m().repos.menu.hideTitle}
        onclick={() => button.run(() => onHide(!hidden))}
      >
        <Icon name={hidden ? 'eye' : 'eyeOff'} size={16} />{hidden
          ? m().repos.menu.show
          : m().repos.menu.hide}
      </button>
    </div>
  {/if}
</div>
