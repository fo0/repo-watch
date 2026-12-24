<script lang="ts">
  import { onDestroy } from 'svelte';
  import EmptyState, { type NextStep } from './EmptyState.svelte';
  import FavoriteTiles from './FavoriteTiles.svelte';
  import Icon from './Icon.svelte';
  import RepositoryList from './RepositoryList.svelte';
  import RunMenu from './RunMenu.svelte';
  import SectionHeader, { SECTION_ICONS } from './SectionHeader.svelte';
  import { CAPS, SteadyCap } from './caps';
  import { minuteClock } from './clock';
  import { holdFocus, landing, nearestRow } from './focus';
  import { m } from './i18n/index.svelte';
  import type { Modals } from './modals.svelte';
  import type { Panel } from './panel.svelte';
  import {
    favoriteRun,
    isCurrent,
    type repositoryActivity,
  } from './repoActivity';
  import type { RunAccess } from './runAccess';
  import { isActive } from './runs';
  import type { Pin } from './types';
  import type { PanelView } from './view.svelte';

  let {
    panel,
    modals,
    view,
    pins,
    groups,
    repoName,
    accountName,
    access,
    searching,
    held,
    setup,
    onClearQuery,
  }: {
    /** Starts, favorites and account state come from the panel. */
    panel: Panel;
    modals: Modals;
    view: PanelView;
    /** Favorites matching the search. */
    pins: Pin[];
    groups: ReturnType<typeof repositoryActivity>;
    repoName: (repoId: string) => string;
    accountName: (accountId: string) => string;
    access: RunAccess;
    /** A non-blank search query is active; it lifts the caps. */
    searching: boolean;
    /** The user is at work: no row comes or goes because of its run. */
    held: boolean;
    /** The missing account step, shown instead of the sections. */
    setup: NextStep | null;
    onClearQuery: () => void;
  } = $props();

  const pinRun = (pin: Pin) =>
    panel.snapshot ? favoriteRun(panel.snapshot, pin) : null;
  const pinCap = new SteadyCap<Pin>(
    CAPS.favorites,
    ({ id }) => id,
    (pin) => {
      const last = pinRun(pin);
      return (
        panel.favorites.added.has(pin.id) ||
        (!!last && isCurrent(last, $minuteClock))
      );
    },
  );
  // What the user added shows until they leave the overview.
  onDestroy(() => (panel.favorites.added = new Set()));
  const groupCap = new SteadyCap<(typeof groups)[number]>(
    CAPS.repos,
    ({ repo }) => repo.id,
    ({ runs }) => runs.some(isActive),
  );
  /** Which favorites the user has, also of a repository that is gone. */
  const saved = $derived(
    [
      panel.accountId,
      ...(panel.snapshot?.pins ?? []).map(({ id }) => id),
    ].join(),
  );
  const shownPins = $derived(
    searching ? pinCap.all(pins) : pinCap.show(pins, held, saved),
  );
  const shownGroups = $derived(
    searching ? groupCap.all(groups) : groupCap.show(groups, held),
  );
  /** A search lists only the sections with a match. */
  const showsFavorites = $derived(!searching || pins.length > 0);
  const showsRepos = $derived(!searching || groups.length > 0);

  // A refresh may take a favorite beyond the cap away with its run, „+N
  // weitere“ with the last hidden row, and during a search a whole section:
  // focus goes to the nearest favorite, the section's maximize button or the
  // search field instead of dropping to the page. A repository row that leaves
  // is up to its list, a favorite that is removed to who removes it.
  let restoreFocus = () => {};
  $effect.pre(() => {
    void [shownPins, showsFavorites, showsRepos];
    restoreFocus = holdFocus((active) => {
      const section = active.closest('.overview-section');
      if (!section) return undefined;
      const maximize = active.matches('.more-button')
        ? section.querySelector<HTMLElement>('[data-maximize]')
        : null;
      const pinId = active.closest('.pin-row')?.getAttribute('data-pin-id');
      const nearest = nearestRow(active, 'data-pin-id', '.pin-open');
      return () => {
        const kept = [active, maximize].find((target) => target?.isConnected);
        if (kept) return kept;
        if (!section.isConnected) return landing();
        return pins.some(({ id }) => id === pinId) ? nearest?.() : null;
      };
    });
  });
  $effect(() => {
    void [shownPins, showsFavorites, showsRepos];
    restoreFocus();
  });
</script>

{#snippet more(page: keyof typeof CAPS, hidden: number)}
  {#if hidden > 0}<button
      class="text-button more-button"
      data-focus-key={`more:${page}`}
      aria-label={m().shell.sections.moreLabel[page](hidden)}
      onclick={() => void view.open(page)}
    >
      {m().shell.sections.more(hidden)}<Icon name="maximize" size={12} />
    </button>{/if}
{/snippet}

{#if setup}<EmptyState icon="tray" iconSize={25} {...setup} />
{:else if searching && !pins.length && !groups.length}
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
          {access}
          settled={pinCap.settled}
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
      <RepositoryList
        groups={shownGroups}
        onopen={(workflow) => modals.openDispatch(undefined, workflow)}
        onfavorite={(workflow) => void modals.toggleFavorite(workflow)}
        favorite={panel.favorites.find}
        gate={panel.starts.gate}
        uncertainRefs={panel.starts.uncertainRefs}
        {access}
        expanded={panel.expandedRepos}
        onToggle={panel.toggleRepo}
        onOpen={(repoId) => void panel.actions.openRepository(repoId)}
        opening={panel.actions.opening}
        native={panel.native}
        demo={panel.demo}
        onNotice={(text, tone) => panel.showNotice(text, tone)}
        onHide={(repo, hidden) => void panel.actions.setHidden(repo, hidden)}
      />{#if !groups.length}<p class="section-empty">
          {m().shell.overview.noRepos}
        </p>{/if}
      {@render more('repos', groups.length - shownGroups.length)}
    </section>{/if}

  <!-- One menu for the runs of every section. -->
  <RunMenu
    runs={panel.snapshot?.runs ?? []}
    {repoName}
    native={panel.native}
    demo={panel.demo}
    onNotice={(text, tone) => panel.showNotice(text, tone)}
  />
{/if}
