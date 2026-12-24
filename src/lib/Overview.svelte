<script module lang="ts">
  import type { SectionPage } from './view.svelte';

  /** Rows per section before „+N weitere“ leads to the maximized page. */
  export const CAPS: Record<SectionPage, number> = {
    runs: 3,
    favorites: 4,
    repos: 10,
  };
</script>

<script lang="ts">
  import EmptyState, { type NextStep } from './EmptyState.svelte';
  import FavoriteTiles from './FavoriteTiles.svelte';
  import Icon from './Icon.svelte';
  import LiveRuns from './LiveRuns.svelte';
  import RepositoryList from './RepositoryList.svelte';
  import RunMenu from './RunMenu.svelte';
  import SectionHeader, { SECTION_ICONS } from './SectionHeader.svelte';
  import { holdFocus, landing } from './focus';
  import { m } from './i18n/index.svelte';
  import type { Modals } from './modals.svelte';
  import type { Panel } from './panel.svelte';
  import { lastRun, type repositoryActivity } from './repoActivity';
  import type { Pin, Run } from './types';
  import type { UsualDuration } from './usualDuration';
  import type { PanelView } from './view.svelte';

  let {
    panel,
    modals,
    view,
    live,
    pins,
    groups,
    repoName,
    accountName,
    usual,
    searching,
    setup,
    onClearQuery,
  }: {
    /** Starts, favorites and account state come from the panel. */
    panel: Panel;
    modals: Modals;
    view: PanelView;
    /** Open runs matching the search. */
    live: Run[];
    /** Favorites matching the search. */
    pins: Pin[];
    groups: ReturnType<typeof repositoryActivity>;
    repoName: (repoId: string) => string;
    accountName: (accountId: string) => string;
    /** How long a run's workflow usually takes. */
    usual: UsualDuration;
    /** A non-blank search query is active; it lifts the caps. */
    searching: boolean;
    /** The missing account step, shown instead of the sections. */
    setup: NextStep | null;
    onClearQuery: () => void;
  } = $props();

  const capped = <T,>(items: T[], page: SectionPage) =>
    searching ? items : items.slice(0, CAPS[page]);
  const shownLive = $derived(capped(live, 'runs'));
  const shownPins = $derived(capped(pins, 'favorites'));
  const shownGroups = $derived(capped(groups, 'repos'));
  /** A search lists only the sections with a match. */
  const showsRuns = $derived(!searching || live.length > 0);
  const showsFavorites = $derived(!searching || pins.length > 0);
  const showsRepos = $derived(!searching || groups.length > 0);
  const pinRun = (pin: Pin) =>
    panel.snapshot ? lastRun(panel.snapshot, pin.repoId, pin.workflowId) : null;

  // A refresh may move the focused row, take it or its stop button away, or
  // several rows at once, and during a search the whole section: focus stays
  // with the run, else goes to the nearest row left, else to the search field,
  // instead of dropping to the page.
  let restoreFocus = () => {};
  $effect.pre(() => {
    void [shownLive, showsRuns, showsFavorites, showsRepos];
    restoreFocus = holdFocus((active) => {
      const section = active.closest('.overview-section');
      if (!section) return undefined;
      // A run's open menu stands for its row.
      const key = active.closest<HTMLElement>('[data-run]')?.dataset.run;
      const rows = [...section.querySelectorAll<HTMLElement>('.live-row')];
      const at = rows.findIndex((row) => row.dataset.run === key);
      const near =
        at < 0 ? [] : [...rows.slice(at), ...rows.slice(0, at).reverse()];
      const targets = [
        active,
        ...near.map((row) => row.querySelector<HTMLElement>('.live-run')),
        // „+N weitere“ opens the same page as its section's maximize button.
        active.matches('.more-button')
          ? section.querySelector<HTMLElement>('[data-maximize]')
          : null,
      ];
      return () =>
        targets.find((target) => target?.isConnected) ??
        (at < 0 && section.isConnected ? null : landing());
    });
  });
  $effect(() => {
    void [shownLive, showsRuns, showsFavorites, showsRepos];
    restoreFocus();
  });
</script>

{#snippet more(page: SectionPage, hidden: number)}
  {#if hidden > 0}<button
      class="text-button more-button"
      data-focus-key={`more:${page}`}
      aria-label={m().shell.sections.moreLabel[page](hidden)}
      onclick={() => void view.showMore(page)}
    >
      {m().shell.sections.more(hidden)}<Icon name="maximize" size={12} />
    </button>{/if}
{/snippet}

{#if setup}<EmptyState icon="tray" iconSize={25} {...setup} />
{:else if searching && !live.length && !pins.length && !groups.length}
  <EmptyState
    icon="search"
    iconSize={25}
    title={m().shell.overview.noMatches}
    text={m().common.tryOtherSearch}
    action={{
      label: m().common.clearSearch,
      icon: 'close',
      run: onClearQuery,
    }}
  />
{:else}
  {#if showsRuns}<section
      class="overview-section"
      aria-labelledby="section-runs"
    >
      <SectionHeader
        page="runs"
        id="section-runs"
        title={m().shell.sections.runs}
        count={live.length}
        icon={SECTION_ICONS.runs}
        live={live.length > 0}
        onMaximize={() => void view.open('runs')}
      />
      {#if live.length}<LiveRuns
          runs={shownLive}
          demo={panel.demo}
          {repoName}
          {usual}
          canCancel={panel.canCancel}
          isCancelling={panel.actions.isCancelling}
          onCancel={(run) => void panel.actions.cancelRun(run)}
          onShow={(id) => void view.showRun(id)}
        /><RunMenu
          runs={shownLive}
          {repoName}
          native={panel.native}
          demo={panel.demo}
          onNotice={(text, tone) => panel.showNotice(text, tone)}
        />{:else}<p class="section-empty">
          {m().shell.overview.nothingRunning}
        </p>{/if}
      {@render more('runs', live.length - shownLive.length)}
    </section>{/if}

  {#if showsFavorites}<section
      class="overview-section"
      aria-labelledby="section-favorites"
    >
      <SectionHeader
        page="favorites"
        id="section-favorites"
        title={m().shell.pages.favorites}
        count={pins.length}
        icon={SECTION_ICONS.favorites}
        onMaximize={() => void view.open('favorites')}
      />
      {#if pins.length}<FavoriteTiles
          pins={shownPins}
          isUncertain={panel.starts.isQuarantined}
          {repoName}
          {accountName}
          gate={panel.starts.favoriteGate}
          onConfigure={(pin) => modals.openDispatch(pin)}
          onEdit={modals.editPin}
          onRemove={panel.favorites.remove}
          onLaunch={modals.launchPin}
          lastRun={pinRun}
          demo={panel.demo}
        />{:else}<p class="section-empty">
          {m().shell.overview.noFavorites}
        </p>{/if}
      {@render more('favorites', pins.length - shownPins.length)}
    </section>{/if}

  {#if showsRepos}<section
      class="overview-section"
      aria-labelledby="section-repos"
    >
      <SectionHeader
        page="repos"
        id="section-repos"
        title={m().shell.pages.repos}
        count={groups.length}
        icon={SECTION_ICONS.repos}
        onMaximize={() => void view.open('repos')}
      />
      {#if groups.length}<RepositoryList
          groups={shownGroups}
          onopen={(workflow) => modals.openDispatch(undefined, workflow)}
          onfavorite={(workflow) => void modals.toggleFavorite(workflow)}
          favorite={panel.favorites.find}
          gate={panel.starts.gate}
          uncertainRefs={panel.starts.uncertainRefs}
          expanded={panel.expandedRepos}
          onToggle={panel.toggleRepo}
          onOpen={(repoId) => void panel.actions.openRepository(repoId)}
          opening={panel.actions.opening}
          native={panel.native}
          demo={panel.demo}
          onNotice={(text, tone) => panel.showNotice(text, tone)}
          onHide={(repo, hidden) => void panel.actions.setHidden(repo, hidden)}
        />{:else}<p class="section-empty">
          {m().shell.overview.noRepos}
        </p>{/if}
      {@render more('repos', groups.length - shownGroups.length)}
    </section>{/if}
{/if}
