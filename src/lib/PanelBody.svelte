<script lang="ts">
  import type { Snippet } from 'svelte';
  import ActivityView from './ActivityView.svelte';
  import EmptyState, { type NextStep } from './EmptyState.svelte';
  import FavoritesPage from './FavoritesPage.svelte';
  import Icon from './Icon.svelte';
  import Overview from './Overview.svelte';
  import ReposPage from './ReposPage.svelte';
  import SearchAnnouncer from './SearchAnnouncer.svelte';
  import SectionPage from './SectionPage.svelte';
  import { m } from './i18n/index.svelte';
  import type { Modals } from './modals.svelte';
  import { trackMouse, trackWheel } from './mouseAim';
  import type { Panel } from './panel.svelte';
  import { repositoryActivity } from './repoActivity';
  import { runAccess } from './runAccess';
  import { historyRuns } from './runs';
  import { matchesTerms, searchTerms } from './search';
  import { SteadyRows, keepOrder } from './steadyRows.svelte';
  import { pageTitle, type PanelView } from './view.svelte';

  let {
    panel,
    modals,
    view,
    repoName,
    accountName,
    repoAccountName,
    onClearQuery,
    onNextStep,
    top,
  }: {
    panel: Panel;
    modals: Modals;
    view: PanelView;
    repoName: (repoId: string) => string;
    accountName: (accountId: string) => string;
    repoAccountName: (repoId: string) => string;
    /** Empties the search and returns focus to the field. */
    onClearQuery: () => void;
    /** Opens the missing step: connect or account. */
    onNextStep: () => void;
    /** The search field: one instance above every page, never remounted. */
    top: Snippet;
  } = $props();

  let content = $state<HTMLElement>();
  const snapshot = $derived(panel.snapshot);
  /** Native mode shows no repository data before an account is chosen. */
  const data = $derived(panel.viewSnapshot);
  const accountId = $derived(panel.accountId);
  const query = $derived(view.query);
  /** Whitespace alone filters nothing, so it is no search on any page. */
  const searching = $derived(query.trim() !== '');
  const runs = $derived(
    data ? historyRuns(data, accountId, query, view.filter) : [],
  );
  const access = $derived(
    runAccess(data, accountId, {
      canCancel: panel.canCancel,
      isCancelling: panel.actions.isCancelling,
      cancel: (run) => void panel.actions.cancelRun(run),
      showRun: (id) => void view.showRun(id),
      searchRuns: (value) => void view.searchRuns(value),
    }),
  );
  /** Runs a filter chip would list, under the same cap and search. */
  const count = (filter: 'active' | 'failed') =>
    data ? historyRuns(data, accountId, query, filter).length : 0;
  const pins = $derived.by(() => {
    const terms = searchTerms(query);
    return (
      snapshot?.pins.filter(
        (pin) =>
          panel.repos.some((repo) => repo.id === pin.repoId) &&
          matchesTerms(
            `${pin.label} ${repoName(pin.repoId)} ${pin.ref}`,
            terms,
          ),
      ) ?? []
    );
  });
  const sorted = $derived(
    data ? repositoryActivity(data, accountId, query) : [],
  );
  const steady = new SteadyRows();
  type Group = (typeof sorted)[number];
  const repoId = ({ repo }: Group) => repo.id;
  /** An order and a place in the list hold for one account and search. */
  const list = $derived(`${accountId}|${query}`);
  /** What the body showed after its last update. */
  let shown = { page: '', list: '', ids: [] as string[] };
  const groups = $derived(
    steady.held && shown.page === view.page && shown.list === list
      ? keepOrder(sorted, shown.ids, repoId)
      : sorted,
  );
  /** The same next step on every page while no account is chosen. */
  const setup = $derived.by((): NextStep | null => {
    const hasAccounts = !!snapshot?.accounts.length;
    if (!panel.needsAccount) return null;
    const text = m().shell.setup;
    return hasAccounts
      ? {
          title: text.pickTitle,
          text: panel.accountNotice || text.pickText,
          action: { label: text.pickAction, icon: 'down', run: onNextStep },
        }
      : {
          title: text.connectTitle,
          text: panel.accountNotice || text.connectText,
          action: { label: text.connectAction, icon: 'plus', run: onNextStep },
        };
  });

  // A page starts at its top; the overview comes back at the place it was left.
  let left = { list: '', top: 0 };
  $effect.pre(() => {
    if (view.page !== 'overview' && shown.page === 'overview')
      left = { list: shown.list, top: content?.scrollTop ?? 0 };
  });
  $effect(() => {
    if (content && shown.page !== view.page) {
      view.placeKept = view.page === 'overview' && left.list === list;
      content.scrollTop = view.placeKept ? left.top : 0;
    }
    shown = { page: view.page, list, ids: groups.map(repoId) };
  });
</script>

<svelte:window
  onpointermove={trackMouse}
  onpointerover={trackMouse}
  onwheel={trackWheel}
/>

<!-- Keyed by page: Ctrl+1/2/3 from one page to another focuses a new title,
     which assistive tech announces; a reused, already focused one is silent. -->
{#if view.page !== 'overview'}{#key view.page}
    <SectionPage
      page={view.page}
      title={pageTitle(view.page)}
      count={view.page === 'runs'
        ? runs.length
        : view.page === 'favorites'
          ? pins.length
          : groups.length}
      onBack={view.back}
    >
      <!-- Off via aria-disabled, not disabled: it stays focusable and its
           tooltip names why it is off. -->
      {#if view.page === 'favorites'}<button
          class="add-button"
          onclick={() => panel.repos.length && modals.openDispatch()}
          aria-disabled={panel.repos.length ? undefined : 'true'}
          title={panel.repos.length
            ? undefined
            : m().shell.overview.startWorkflowOff}
        >
          <Icon name="play" size={12} />{m().shell.overview.startWorkflow}
        </button>{/if}
    </SectionPage>
  {/key}{/if}
<div class="content" bind:this={content} use:steady.watch>
  {@render top()}
  {#if !snapshot}
    <EmptyState
      icon="tray"
      iconSize={26}
      title={!panel.error
        ? m().shell.loading.title
        : panel.demo
          ? m().shell.loading.demoFailed
          : m().shell.loading.failed}
      text={!panel.error
        ? m().shell.loading.text
        : panel.demo
          ? m().shell.loading.demoFailedText
          : m().shell.loading.failedText}
    />
  {:else if view.page === 'overview'}
    <Overview
      {panel}
      {modals}
      {view}
      {pins}
      {groups}
      {repoName}
      {accountName}
      {access}
      {searching}
      held={steady.held}
      {setup}
      {onClearQuery}
    />
  {:else}
    <section class="page-body" aria-labelledby="page-title">
      {#if view.page === 'runs'}
        <ActivityView
          {runs}
          filter={view.filter}
          expanded={panel.expandedRun}
          activeRuns={count('active')}
          failedRuns={count('failed')}
          demo={panel.demo}
          native={panel.native}
          {setup}
          {searching}
          {repoName}
          {repoAccountName}
          {access}
          onFilter={(next) => (view.filter = next)}
          onToggle={panel.toggleRun}
          {onClearQuery}
          onNotice={(text, tone) => panel.showNotice(text, tone)}
        />
      {:else if view.page === 'favorites'}
        <FavoritesPage
          {panel}
          {modals}
          {pins}
          {repoName}
          {accountName}
          {access}
          {searching}
          {setup}
          {onClearQuery}
        />
      {:else}
        <ReposPage
          {panel}
          {modals}
          {groups}
          {repoName}
          {access}
          {searching}
          {setup}
          {onClearQuery}
        />
      {/if}
    </section>
  {/if}
</div>
<!-- The result count of a settled search, for screen readers only. -->
<SearchAnnouncer
  query={searching && snapshot && !setup
    ? `${view.page}|${view.filter}|${query.trim()}`
    : ''}
  count={view.page === 'overview'
    ? pins.length + groups.length
    : view.page === 'runs'
      ? runs.length
      : view.page === 'favorites'
        ? pins.length
        : groups.length}
/>
