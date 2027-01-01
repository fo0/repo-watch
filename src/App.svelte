<script lang="ts">
  import { onMount, tick } from 'svelte';
  import AppBar from './lib/AppBar.svelte';
  import AppFooter from './lib/AppFooter.svelte';
  import ConnectPanel from './lib/ConnectPanel.svelte';
  import DispatchDialog from './lib/DispatchDialog.svelte';
  import Modal from './lib/Modal.svelte';
  import NativeConnect from './lib/NativeConnect.svelte';
  import PanelBody from './lib/PanelBody.svelte';
  import SearchField from './lib/SearchField.svelte';
  import SettingsDialog from './lib/SettingsDialog.svelte';
  import StatusBanners from './lib/StatusBanners.svelte';
  import appPackage from '../package.json';
  import { accountState } from './lib/accountState';
  import { bridge, native, observeSnapshots } from './lib/bridge';
  import { accountLabel, repoLabel } from './lib/format';
  import { m } from './lib/i18n/index.svelte';
  import { Modals } from './lib/modals.svelte';
  import { Panel } from './lib/panel.svelte';
  import { visibleRuns } from './lib/runs';
  import { createShortcuts } from './lib/shortcuts';
  import { scheduleShownRefresh } from './lib/shownRefresh';
  import type { Snapshot } from './lib/types';
  import { scheduleUpdateChecks } from './lib/updateSchedule';
  import { Updater } from './lib/updater.svelte';
  import { PanelView } from './lib/view.svelte';
  import { closeWebMenu } from './lib/webMenu';

  const appVersion = appPackage.version;
  const panel = new Panel({ bridge, native, observe: observeSnapshots });
  /**
   * What an automatic update must not interrupt (`isIdle`): the focused
   * panel, an open dialog, a running start, release or change.
   */
  const updater = new Updater(native, () => ({
    focused: document.hasFocus(),
    dialogOpen: modals.kind !== null,
    operating:
      panel.mutating ||
      panel.starts.any ||
      panel.starts.releasing.size > 0 ||
      panel.actions.operating,
  }));
  const snapshot = $derived(panel.snapshot);
  const demo = $derived(panel.demo);
  const accountId = $derived(panel.accountId);
  /** Footer and account dot follow the active account, not every account. */
  const health = $derived(snapshot && accountState(snapshot, accountId));

  /** The Verlauf button counts every open run, whatever the search says. */
  const openRuns = $derived(
    panel.viewSnapshot
      ? visibleRuns(panel.viewSnapshot, accountId, '', 'active')
      : [],
  );

  let demoAccountConnected = $state(false);
  let searchField = $state<ReturnType<typeof SearchField>>();
  let appBar = $state<ReturnType<typeof AppBar>>();
  const view = new PanelView(panel);
  const modals = new Modals(panel, view.showRun);
  const { openSettings } = modals;

  const repoName = (id: string) => repoLabel(snapshot, id);
  const accountName = (id: string) => accountLabel(snapshot, id, native);
  const repoAccountName = (id: string) =>
    accountName(
      snapshot?.repos.find((repo) => repo.id === id)?.accountId ?? '',
    );
  /** Empty-state „Suche leeren“: its button goes, focus moves to the field. */
  const clearQuery = () => {
    view.query = '';
    searchField?.focus();
  };
  const warn = (value: string) => panel.showNotice(value, 'warning');
  /**
   * The brand leads home: the overview without a search, back from a page as
   * with its back arrow; on the overview itself to its top, focus stays.
   */
  function goHome() {
    view.query = '';
    if (!view.back())
      document.querySelector('.tray .content')?.scrollTo({ top: 0 });
  }

  /** A load error offers a retry before any snapshot exists. */
  const canRefresh = $derived(!!snapshot || !!panel.error);

  onMount(() => {
    const stop = panel.load(() => {
      if (native) updater.checkAtStartup();
    });
    const stopChecks = native ? scheduleUpdateChecks(updater) : undefined;
    const stopShown = native ? scheduleShownRefresh(panel, bridge) : undefined;
    return () => {
      stopShown?.();
      stopChecks?.();
      stop();
    };
  });

  /** A refresh that recovers from a load error also runs the skipped startup update check. */
  async function refreshPanel() {
    const recovering = !panel.snapshot;
    const next = await panel.refresh();
    if (native && recovering && next) updater.checkAtStartup();
  }
  function changeAccount(value: string) {
    panel.changeAccount(value);
    view.reset();
    if (modals.kind === 'dispatch') modals.close();
  }
  function connectedNative(value: Snapshot) {
    const known = new Set(panel.snapshot?.accounts.map((item) => item.id));
    panel.viewEpoch.invalidate();
    panel.accept(value);
    // An explicit connection selects that entry; the service lists it last.
    const account = value.accounts.at(-1);
    changeAccount(account?.id ?? '');
    // A new account shows its newest repositories at once: the overview, set
    // before the dialog closes, so its focus return lands there.
    if (account && !known.has(account.id)) view.home();
    // Success closes the dialog by itself; the notice confirms it.
    modals.close();
    if (account) panel.showNotice(m().shell.connect.connected(account.login));
    void updater.check(true);
  }
  function connectedDemo() {
    demoAccountConnected = true;
    modals.close();
    panel.showNotice(m().shell.connect.demoConnected);
    void tick().then(() => appBar?.focusAccount());
  }

  /** Empty-state actions open the missing step: connect or account. */
  function openNextStep() {
    if (native && !snapshot?.accounts.length) modals.show('connect');
    else appBar?.openAccountMenu();
  }
  const shortcuts = createShortcuts({
    blocked: () => modals.kind !== null,
    // Each menu keeps its own state; it is in the page only while open.
    menuOpen: () => !!document.querySelector('[role="menu"]'),
    refresh: () => void (canRefresh && refreshPanel()),
    toggleSection: view.toggle,
    focusSearch: (select) => searchField?.focus(select),
    typeInSearch: () => searchField?.focusEnd(),
    // Like the settings button: only once a snapshot is loaded.
    openSettings: () => void (snapshot && openSettings()),
    // Search first, then the open page; menus handle their own Escape.
    escape: (target) => !!searchField?.escape(target) || view.back(),
  });
</script>

<svelte:window
  onkeydown={shortcuts}
  oncontextmenu={native ? closeWebMenu : undefined}
/>

<!-- `inert` already hides the page from assistive tech while a dialog is
     open; aria-hidden states it for tools that do not model `inert`. -->
<main
  class="desktop"
  inert={modals.kind !== null}
  aria-hidden={modals.kind !== null ? 'true' : undefined}
>
  <section class="tray" aria-label="RepoWatch" data-page={view.page}>
    <AppBar
      bind:this={appBar}
      {native}
      {demo}
      accounts={snapshot?.accounts ?? []}
      {accountId}
      {accountName}
      connectivity={health?.connectivity}
      message={snapshot?.message}
      refreshing={panel.refreshing}
      ready={!!snapshot}
      {canRefresh}
      busy={panel.settingsBusy}
      {openRuns}
      historyOpen={view.page === 'runs'}
      onAccountChange={changeAccount}
      onHome={goHome}
      onHistory={(opener) => view.toggleHistory(openRuns.length > 0, opener)}
      onConnect={() => modals.show('connect')}
      onManageAccounts={() => openSettings('accounts')}
      onRefresh={() => void refreshPanel()}
      onSettings={() => openSettings()}
    />

    <PanelBody
      {panel}
      {modals}
      {view}
      {repoName}
      {accountName}
      {repoAccountName}
      onClearQuery={clearQuery}
      onNextStep={openNextStep}
    >
      {#snippet top()}
        <SearchField
          bind:this={searchField}
          page={view.page}
          bind:query={view.query}
        />
      {/snippet}
    </PanelBody>

    <StatusBanners
      page={view.page}
      update={updater.info}
      {demo}
      {snapshot}
      error={panel.error}
      notices={panel.notices.items}
      showsAccount={panel.showsAccount}
      paused={modals.kind !== null}
      onShowUpdate={() => openSettings('updates')}
      onShowRun={modals.showRun}
      onDismissNotice={(id) => panel.notices.dismiss(id)}
    />

    <AppFooter
      stale={!!health?.stale}
      {demo}
      connectivity={health?.connectivity}
      accountCount={snapshot?.accounts.length ?? 0}
      {demoAccountConnected}
      updatedAt={health?.updatedAt}
      refreshing={panel.refreshing}
      {canRefresh}
      onRefresh={() => void refreshPanel()}
    />
  </section>
</main>

{#if modals.kind === 'settings'}
  <SettingsDialog
    {snapshot}
    {native}
    {demo}
    {accountId}
    accountNotice={panel.accountNotice}
    scenario={panel.scenario}
    {updater}
    {appVersion}
    initialTab={modals.settingsTab}
    busy={panel.settingsBusy}
    returnFocus={modals.returnFocus}
    onClose={modals.close}
    onConnect={() => modals.show('connect')}
    onChangeAccount={changeAccount}
    onScenario={panel.changeScenario}
    onReset={panel.resetDemo}
    onDisconnect={panel.disconnectAccount}
    onUnhide={panel.actions.unhide}
    onSetOwners={panel.actions.setOwners}
  />
{:else if modals.kind === 'connect'}
  <Modal
    title={m().shell.connect.title}
    returnFocus={modals.returnFocus}
    onClose={modals.close}
  >
    {#if native}<NativeConnect
        accounts={snapshot?.accounts ?? []}
        onConnected={connectedNative}
        onClose={modals.close}
      />{:else}<ConnectPanel
        onConnected={connectedDemo}
        onClose={modals.close}
      />{/if}
  </Modal>
{:else if modals.kind === 'dispatch'}
  <DispatchDialog
    {panel}
    seed={modals.dispatchSeed}
    returnFocus={modals.returnFocus}
    onClose={modals.close}
    onShowRun={modals.showRun}
    onLinkError={warn}
  />
{/if}
