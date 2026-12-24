<script lang="ts">
  import EmptyState, { type NextStep } from './EmptyState.svelte';
  import Icon from './Icon.svelte';
  import RepositoryList from './RepositoryList.svelte';
  import RunMenu from './RunMenu.svelte';
  import { accountState } from './accountState';
  import { errorMessage } from './format';
  import { m } from './i18n/index.svelte';
  import type { Modals } from './modals.svelte';
  import type { Panel } from './panel.svelte';
  import type { repositoryActivity } from './repoActivity';
  import type { RunAccess } from './runAccess';

  let {
    panel,
    modals,
    groups,
    repoName,
    access,
    searching,
    setup,
    onClearQuery,
  }: {
    /** Starts, favorites and expanded rows come from the panel. */
    panel: Panel;
    /** Opens the start dialog for a workflow. */
    modals: Modals;
    /**
     * Every selected repository matching the search, latest activity first,
     * then the account's other repositories the search found.
     */
    groups: ReturnType<typeof repositoryActivity>;
    /** Full repository name, e.g. `owner/name`. */
    repoName: (repoId: string) => string;
    access: RunAccess;
    /** A non-blank search query is active. */
    searching: boolean;
    /** The missing account step, shown instead of the list. */
    setup: NextStep | null;
    onClearQuery: () => void;
  } = $props();

  /** A GitHub App sign-in decides on GitHub which repositories it lists. */
  const browserInstallation = $derived(
    !panel.demo &&
      !!panel.snapshot?.accounts.some((account) =>
        account.id.startsWith('github-device-'),
      ),
  );
  /** GitHub lists more repositories of the active account than the service read. */
  const truncated = $derived(
    !!panel.snapshot &&
      accountState(panel.snapshot, panel.accountId).reposTruncated,
  );
  /** Errors land in the banner; a stale refresh is announced there already. */
  async function attempt(action: () => Promise<unknown>) {
    try {
      await action();
    } catch (cause) {
      panel.showNotice(errorMessage(cause), 'warning');
    }
  }
</script>

<!-- Without rows the list stays mounted, but hidden: it hands on the focus of
     the last one that leaves. -->
<RepositoryList
  groups={setup ? [] : groups}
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
/><RunMenu
  runs={panel.snapshot?.runs ?? []}
  {repoName}
  native={panel.native}
  demo={panel.demo}
  onNotice={(text, tone) => panel.showNotice(text, tone)}
/>
{#if setup}<EmptyState icon="repo" iconSize={25} {...setup} />
{:else if !groups.length && searching}<EmptyState
    icon="search"
    iconSize={25}
    title={m().repos.page.noMatches}
    text={m().common.tryOtherSearch}
    action={{
      label: m().common.clearSearch,
      icon: 'close',
      run: onClearQuery,
    }}
  />{:else if !groups.length}<p class="section-empty">
    {m().repos.page.none}
  </p>{/if}
{#if !setup && truncated}<p
    class="list-note"
    title={m().repos.page.truncatedHint}
  >
    <Icon name="warning" size={14} />{m().repos.page.truncated}
  </p>{/if}
{#if !setup && browserInstallation}<div class="repository-access">
    <button
      class="text-button"
      disabled={panel.settingsBusy}
      onclick={() => void attempt(panel.manageInstallation)}
    >
      {m().repos.page.manageAccess}<Icon name="external" size={14} />
    </button><button
      class="text-button"
      disabled={panel.settingsBusy}
      onclick={() => void attempt(panel.refreshAccess)}
    >
      {m().repos.page.refreshAccess}<Icon name="refresh" size={14} />
    </button>
  </div>{/if}
