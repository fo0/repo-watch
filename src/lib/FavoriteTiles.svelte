<script lang="ts">
  import Icon from './Icon.svelte';
  import RunProgress from './RunProgress.svelte';
  import RunState from './RunState.svelte';
  import RunStop from './RunStop.svelte';
  import UncertainStartHelp from './UncertainStartHelp.svelte';
  import { holdFocus, nearestRow, secondClick } from './focus';
  import { m } from './i18n/index.svelte';
  import type { Modals } from './modals.svelte';
  import type { Panel } from './panel.svelte';
  import type { LastRun } from './repoActivity';
  import { runKey, type RunAccess } from './runAccess';
  import { favoriteNames } from './startReason';
  import type { Pin } from './types';

  let {
    panel,
    modals,
    pins,
    repoName,
    accountName,
    lastRun,
    access,
    settled = () => true,
    help = false,
  }: {
    /** Starts and favorites come from the panel. */
    panel: Panel;
    /** Opens the start dialog for a favorite. */
    modals: Modals;
    pins: Pin[];
    /** Full repository name, e.g. `owner/name`. */
    repoName: (repoId: string) => string;
    accountName: (accountId: string) => string;
    /** What the favorite's own target does or last did (`favoriteRun`). */
    lastRun: (pin: Pin) => LastRun | null;
    access: RunAccess;
    /** Whether a row has stood long enough for a press on it to be meant. */
    settled?: (pin: Pin) => boolean;
    /** The uncertain marker opens its help (Favoriten page), not just a tooltip. */
    help?: boolean;
  } = $props();

  // A refresh may turn a focused run state into plain text or take it away:
  // focus goes to the name of its row.
  let restoreFocus = () => {};
  $effect.pre(() => {
    void [pins, access];
    restoreFocus = holdFocus((active) =>
      active.matches('.run-state-mark')
        ? nearestRow(active, 'data-pin-id', '.pin-open')
        : undefined,
    );
  });
  $effect(() => {
    void [pins, access];
    restoreFocus();
  });
</script>

<!-- One compact row per favorite, on the overview and its page alike. The
     name opens the start dialog with the stored inputs (its hit area covers
     the row), the run state opens its run in the Verlauf, the gear edits the
     stored defaults, the heart removes and the round button at the far right
     starts at once, or stops the run it shows. -->
<ul class="pin-rows">
  {#each pins as pin (pin.id)}
    {@const uncertain = panel.starts.isQuarantined(pin)}
    {@const can = panel.starts.favoriteGate(pin)}
    {@const repo = repoName(pin.repoId)}
    {@const short = repo.split('/').pop() ?? repo}
    {@const names = favoriteNames(short, pin.label)}
    {@const last = lastRun(pin)}
    <!-- `data-pin-*` lets focus move to a neighbour or a restored row; the
         name comes first, so a restored row focuses it. Name, gear, heart
         and start are off via aria-disabled: a start or a favorite change
         that locks them keeps focus. -->
    <li
      class="pin-row"
      class:uncertain
      class:open-run={last?.active}
      data-pin-id={pin.id}
      data-run={last?.run && runKey(last.run)}
    >
      <div class="run-line">
        <button
          class="pin-open"
          onclick={() => can.canOpen && modals.openDispatch(pin)}
          aria-label={names.open}
          title={can.openReason ??
            `${repo} · ${pin.label} · ${pin.ref} · ${accountName(pin.accountId)}`}
          aria-disabled={can.canOpen ? undefined : 'true'}
        >
          <strong class="pin-repo">{short}</strong><span class="pin-label">
            {pin.label}
          </span>
        </button>
        {#if last}<RunState
            {last}
            {repo}
            {access}
            focusKey={`pin-run:${pin.id}`}
            demo={panel.demo}
          />{/if}
      </div>
      <span class="branch-chip">
        <Icon name="branch" size={11} /><span>{pin.ref}</span>
      </span>
      {#if uncertain}{#if help}<UncertainStartHelp
            id={`uncertain-help-${pin.id}`}
            name={names.uncertain}
            demo={panel.demo}
          />{:else}<span
            class="pin-warning"
            title={m().dispatch.uncertain.title}
            role="img"
            aria-label={names.uncertain}
          >
            <Icon name="warning" size={13} />
          </span>{/if}{/if}
      <button
        class="icon-button small pin-edit"
        onclick={() => can.canOpen && modals.editPin(pin)}
        aria-disabled={can.canOpen ? undefined : 'true'}
        aria-label={names.edit}
        title={can.openReason ?? m().favorites.tiles.edit}
      >
        <Icon name="settings" size={14} />
      </button>
      <button
        class="icon-button small pin-heart"
        data-pin-remove
        aria-label={names.remove}
        title={m().favorites.tiles.remove}
        aria-disabled={can.canRemove ? undefined : 'true'}
        onclick={(event) =>
          can.canRemove &&
          !secondClick(event) &&
          panel.favorites.remove(pin.id)}
      >
        <Icon name="heart" size={14} />
      </button>
      <!-- The stop of the favorite's own open run; else it starts at once when
           the stored request is complete, or opens the start dialog with the
           favorite section to complete it. `Favorites.launch` adds a short
           cooldown after a start settled. -->
      <RunStop
        run={last?.run}
        {repo}
        {access}
        rowSettled={() => settled(pin)}
        start={{
          name: names.start,
          title: can.reason ?? m().favorites.tiles.start,
          off: !can.canStart,
          act: () => modals.launchPin(pin),
        }}
      />
      {#if last?.run}<RunProgress
          run={last.run}
          usual={access.usual(last.run)}
          demo={panel.demo}
        />{/if}
    </li>
  {/each}
</ul>
