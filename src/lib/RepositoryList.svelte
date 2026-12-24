<script lang="ts">
  import Icon from './Icon.svelte';
  import RepoInfoRow from './RepoInfoRow.svelte';
  import RepoMenu from './RepoMenu.svelte';
  import RunStrip from './RunStrip.svelte';
  import type { NoticeTone } from './StatusBanners.svelte';
  import WorkflowRow from './WorkflowRow.svelte';
  import { minuteClock } from './clock';
  import { holdFocus, nearestRow, usable } from './focus';
  import { dateTime, lastRunMoment, relativeTime, runDuration } from './format';
  import { m } from './i18n/index.svelte';
  import { fullRepo } from './model';
  import { workflowTarget } from './pins';
  import type { repositoryActivity } from './repoActivity';
  import type { RunAccess } from './runAccess';
  import { TONE_ICON } from './runs';
  import type { StartGate } from './startReason';
  import type { DispatchTarget, Pin, Repo, Workflow } from './types';

  let {
    groups,
    onopen,
    onfavorite,
    favorite,
    gate,
    uncertainRefs,
    access,
    expanded,
    onToggle,
    onOpen,
    opening,
    native,
    demo,
    onNotice,
    onHide,
  }: {
    groups: ReturnType<typeof repositoryActivity>;
    onopen: (workflow: Workflow) => void;
    onfavorite: (workflow: Workflow) => void;
    favorite: (workflow: Workflow) => Pin | undefined;
    /** What a target's controls may do right now (`Starts.gate`). */
    gate: (target: DispatchTarget) => StartGate;
    /** Refs with a locked start in a repository or one of its workflows. */
    uncertainRefs: (scope: {
      accountId: string;
      repoId: string;
      workflowId?: number;
    }) => string[];
    access: RunAccess;
    /** Expanded repository IDs; owned by the panel so they survive view switches. */
    expanded: Set<string>;
    onToggle: (repoId: string) => void;
    /** Expands a repository the search found and loads its workflows. */
    onOpen: (repoId: string) => void;
    /** Repositories whose workflows are loading. */
    opening: Set<string>;
    native: boolean;
    demo: boolean;
    onNotice: (text: string, tone: NoticeTone) => void;
    /** Hides a repository from the lists, or shows a hidden one again. */
    onHide: (repo: Repo, hidden: boolean) => void;
  } = $props();

  // A row can change its place, e.g. one the search found and that now loaded,
  // or leave with a refresh. The list stays mounted without rows, so focus on
  // the last one that leaves is handed on too. A run state or stop that goes
  // while its workflow stays leaves focus in the workflow's row.
  let restoreFocus = () => {};
  $effect.pre(() => {
    void [groups, access];
    restoreFocus = holdFocus((active) => {
      const next = nearestRow(active, 'data-repo-id', '.repository-toggle');
      const row = active.matches('.run-state-mark, .run-stop')
        ? active.closest('.repository-action')
        : null;
      if (!next || !row) return next;
      return () =>
        [
          active,
          row.querySelector<HTMLElement>('button.run-state-mark'),
          row.querySelector<HTMLElement>('.action-copy'),
        ].find(usable) ?? next();
    });
  });
  $effect(() => {
    void [groups, access];
    restoreFocus();
  });
</script>

{#snippet warning(label: string)}<span
    class="row-warning"
    role="img"
    aria-label={label}
    title={label}
  >
    <Icon name="warning" size={12} />
  </span>{/snippet}

{#snippet dot()}<span class="meta-dot" aria-hidden="true">·</span>{/snippet}

{#snippet tag({ permission }: Repo)}<span class="repository-tag">
    {permission === 'read' ? m().repos.list.readOnly : m().repos.list.noAccess}
  </span>{/snippet}

{#snippet when(
  moment: { datetime: string; relative: string; title: string },
  prefix = '',
)}<time class="repository-when" datetime={moment.datetime} title={moment.title}>
    {prefix}{moment.relative}
  </time>{/snippet}

<!-- A repository the search found outside the automatic ones shows its
     name and last push only; its toggle loads its workflows, then it is a
     regular row. -->
<div class="repository-list" hidden={!groups.length}>
  {#each groups as group (group.repo.id)}
    {@const id = group.repo.id}
    {@const loading = opening.has(id)}
    {@const open = expanded.has(id) && (group.loaded || loading)}
    {@const repoLocked = uncertainRefs({
      accountId: group.repo.accountId,
      repoId: group.repo.id,
    }).length}
    {@const status = group.status}
    <!-- Without access nothing tells whether a known open run still runs. -->
    {@const openRun =
      group.repo.permission === 'denied' ? undefined : status?.open}
    <!-- An older cache does not say whether a repository without access was
         ever read, so nothing known of it counts as not read. -->
    {@const read =
      !group.repo.unread &&
      (group.repo.permission !== 'denied' ||
        group.workflows.length > 0 ||
        !!group.latest)}
    {@const nothingYet = !read && !group.latest}
    <!-- Nothing to start and nothing ran: the row says only that. -->
    {@const quiet =
      group.loaded && read && !group.workflows.length && !group.latest}
    <section
      class="repository-card"
      class:open
      aria-label={fullRepo(group.repo)}
      data-repo-id={group.repo.id}
    >
      <!-- The strip sits inside the toggle, so its summary is part of what
           the row reads when it takes focus; the „⋯“ menu is its sibling,
           drawn in a slot before the chevron (20-repo-menu.css). -->
      <div class="repository-head">
        <button
          class="repository-toggle"
          class:quiet
          aria-expanded={open}
          aria-controls={`actions-${group.repo.id}`}
          onclick={() => (group.loaded || loading ? onToggle(id) : onOpen(id))}
        >
          <span class="repository-copy">
            <span class="repository-title">
              <strong class="repository-name" title={fullRepo(group.repo)}>
                <span class="repository-owner">{group.repo.owner}/</span><span
                  class="repository-short"
                >
                  {group.repo.name}
                </span>
              </strong>{#if repoLocked}{@render warning(
                  m().repos.list.repoUncertain,
                )}{/if}
            </span>
            {#if !quiet}<small class="repository-meta">
                {#if !group.loaded || (nothingYet && group.paused)}{#if group.repo.pushedAt}{@render when(
                      {
                        datetime: group.repo.pushedAt,
                        relative: relativeTime(
                          group.repo.pushedAt,
                          $minuteClock,
                        ),
                        title: `${m().repos.lastPush}: ${dateTime(group.repo.pushedAt)}${demo ? m().common.demoTime : ''}`,
                      },
                      m().repos.pushPrefix,
                    )}{/if}{#if group.loaded && group.repo.permission === 'denied'}{@render tag(
                      group.repo,
                    )}{/if}{:else if nothingYet}{m().repos.list
                    .loading}{:else}<!-- With a last run the count goes to assistive tech only: the
                     time is what the row is for, and the expanded card
                     lists the workflows. -->{#if read}<span
                      class="repository-count"
                      class:sr-only={!!group.last}
                    >
                      {m().repos.list.workflows(group.workflows.length)}
                    </span>{/if}{#if status && openRun}{@const run = openRun}
                    {@const elapsed = runDuration(
                      run,
                      $minuteClock,
                      !demo,
                    )}<!-- One open run is named; how long it runs says
                     that it does, so the word is for assistive tech. --><span
                      class="repository-status"
                      data-tone={status.tone}
                      title={`${run.name} #${run.id} · ${status.label} ${m().runs.row.since(elapsed)}`}
                    >
                      <Icon name={TONE_ICON[status.tone]} size={12} /><span>
                        {run.name}
                      </span><span class="repository-open">
                        · {#if status.tone === 'run'}<span class="sr-only">
                            {status.label} ·
                          </span>{elapsed}{:else}{status.label}{/if}
                      </span>
                    </span>{:else if status}{#if read && !group.last}{@render dot()}{/if}<span
                      class="repository-status"
                      data-tone={status.tone}
                      title={status.tone === 'stuck'
                        ? m().runs.row.stuckHint
                        : undefined}
                    >
                      <Icon name={TONE_ICON[status.tone]} size={12} /><span>
                        {status.label}
                      </span>
                    </span>{:else if !group.last}{@render dot()}<span
                      class="repository-status"
                    >
                      <span>{m().repos.list.noRunsYet}</span>
                    </span>{/if}{#if group.repo.permission !== 'write'}{@render tag(
                      group.repo,
                    )}{/if}{#if group.last && !openRun}<span
                      class="repository-last"
                    >
                      <span>
                        {@render dot()}{@render when(
                          lastRunMoment(
                            group.last,
                            $minuteClock,
                            demo,
                            group.latest,
                          ),
                        )}
                      </span>
                    </span>{/if}{/if}
              </small>{/if}
          </span>
          {#if quiet}<span class="repository-none">
              {m().repos.list.noWorkflows}
            </span>{:else if group.loaded && !nothingYet}<RunStrip
              cells={group.recent}
              usual={access.usual}
              {demo}
            />{/if}
          <Icon name="chevron" size={15} class="repository-chevron" />
        </button>
        <RepoMenu
          repo={group.repo}
          latest={group.latest}
          hidden={group.hidden}
          {native}
          {demo}
          {onNotice}
          onHide={(hidden) => onHide(group.repo, hidden)}
        />
      </div>
      <div
        id={`actions-${group.repo.id}`}
        class="repository-actions"
        hidden={!open}
        aria-busy={loading || undefined}
      >
        {#if open}<RepoInfoRow
            repo={group.repo}
            {native}
            {demo}
            {onNotice}
          />{#if !group.loaded}<p class="repository-no-actions">
              {m().repos.list.loadingWorkflows}
            </p>{:else}{#each group.workflows as workflow (workflow.id)}
              <WorkflowRow
                {workflow}
                repo={group.repo}
                runs={group.runs}
                pin={favorite(workflow)}
                can={gate(workflowTarget(group.repo, workflow))}
                locked={uncertainRefs({
                  accountId: group.repo.accountId,
                  repoId: group.repo.id,
                  workflowId: workflow.id,
                })}
                {access}
                {demo}
                onOpen={() => onopen(workflow)}
                onFavorite={() => onfavorite(workflow)}
              />
            {:else}{#if !quiet && (read || !group.paused)}<p
                  class="repository-no-actions"
                >
                  {read ? m().repos.list.noWorkflows : m().repos.list.loading}
                </p>{/if}{/each}{/if}{/if}
      </div>
    </section>
  {/each}
</div>
