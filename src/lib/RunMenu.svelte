<script lang="ts">
  import Icon from './Icon.svelte';
  import { copyLink, openRunLink, openRunLinkAux } from './RunLink.svelte';
  import type { NoticeTone } from './StatusBanners.svelte';
  import { focusLost, landing, usable } from './focus';
  import { m } from './i18n/index.svelte';
  import { menu } from './menu';
  import { place, type Point } from './menuPlace';
  import { runKey } from './runAccess';
  import { isActive, runLabel } from './runs';
  import { safeGitHubUrl } from './safeGitHubUrl';
  import type { Run } from './types';
  import { onSelectedText } from './webMenu';

  let {
    runs,
    repoName,
    native,
    demo,
    onNotice,
  }: {
    /** Every run the page's rows show; a row names its own in `data-run`. */
    runs: Run[];
    /** Full repository name, e.g. `owner/name`. */
    repoName: (repoId: string) => string;
    native: boolean;
    demo: boolean;
    /** Panel banner for link results. */
    onNotice: (text: string, tone: NoticeTone) => void;
  } = $props();

  interface Opening {
    key: string;
    active: boolean;
    row: HTMLElement;
    trigger: HTMLElement;
    /** What holds the row's run state; null in a list of runs. */
    holder: HTMLElement | null;
    pointer: Point | null;
  }
  let opening = $state.raw<Opening | null>(null);
  let popup = $state<HTMLElement>();

  const find = (key: string | undefined) =>
    runs.find((run) => runKey(run) === key);
  /**
   * The run the menu is open for. One that ends leaves the running rows or is
   * drawn anew among the completed ones, so its menu goes with the old row;
   * the list then moves focus as for the row itself (`holdFocus`). A row with
   * a run state gets it back here.
   */
  const run = $derived.by(() => {
    const found = find(opening?.key);
    return found && isActive(found) === opening?.active ? found : undefined;
  });
  $effect(() => {
    if (!opening || run) return;
    const { trigger, holder } = opening;
    if (holder) close();
    else opening = null;
    if (focusLost() && usable(trigger)) trigger.focus({ preventScroll: true });
  });

  const text = $derived(m().runs.row);
  const noLink = $derived(demo ? text.noLinkDemo : text.noLink);
  const url = $derived(run ? safeGitHubUrl(run.htmlUrl) : null);
  const linkError = (message: string) => onNotice(message, 'warning');
  /**
   * The control the menu was opened from may be gone by now, as a run state
   * turns into plain text once the Verlauf no longer lists its run. Focus then
   * goes to the row's name, its first button, unless it has moved on already.
   */
  function close() {
    if (!opening) return;
    const { trigger, holder } = opening;
    opening = null;
    if (usable(trigger)) return;
    if (!focusLost() && !popup?.contains(document.activeElement)) return;
    const name = holder?.querySelector('button');
    (usable(name) ? name : landing())?.focus({ preventScroll: true });
  }
  /** Closes first, so focus is on the row when the action runs. */
  function act(action: (link: string) => void) {
    const link = url;
    opening?.trigger.focus();
    close();
    if (link) action(link);
  }

  /**
   * The row under an event with its run and the button that gets focus back:
   * the one that is the row, or, where a run state names the run beside other
   * controls, the control the event came from. `state` is that run state; it
   * lies in the row or is all of it, and its text stands for its button.
   */
  function hit({ target }: MouseEvent) {
    if (!(target instanceof Element)) return null;
    const own = target.closest<HTMLElement>('[data-run]');
    const row = own?.parentElement?.closest<HTMLElement>('[data-run]') ?? own;
    const run = find(row?.dataset.run);
    if (!row || !run) return null;
    const state = row.matches('.run-state')
      ? row
      : row.querySelector<HTMLElement>('.run-state');
    const control = state?.contains(target)
      ? state.querySelector('button')
      : state && target.closest('button');
    const trigger = control ?? row.querySelector('button');
    if (!trigger) return null;
    return { target, row, state, run, trigger, inMenu: row.role === 'menu' };
  }
  function onContext(event: MouseEvent) {
    const at = hit(event);
    if (!at || (!at.inMenu && onSelectedText(at.target))) return;
    event.preventDefault();
    // Inside the open menu a right click changes nothing.
    if (at.inMenu) return;
    const { row, state, run, trigger } = at;
    trigger.focus({ preventScroll: true });
    opening = {
      key: runKey(run),
      active: isActive(run),
      row,
      trigger,
      holder: state && (state === row ? row.parentElement : row),
      // The context-menu key reports no pointer: open under the row.
      pointer:
        event.button === 2 ? { x: event.clientX, y: event.clientY } : null,
    };
  }
  /** A middle press would start the browser's autoscroll. */
  function onPress(event: MouseEvent) {
    if (event.button === 1 && hit(event)) event.preventDefault();
  }
  /**
   * A middle click opens the run, except on the row's other controls; a row
   * with a run state does so there only.
   */
  function onAux(event: MouseEvent) {
    const at = hit(event);
    if (!at || at.inMenu) return;
    const control = at.target.closest('a, button');
    if (
      at.state
        ? !at.state.contains(at.target)
        : control && control !== at.trigger
    )
      return;
    const url = safeGitHubUrl(at.run.htmlUrl);
    if (url) openRunLinkAux(event, url, native, linkError);
  }
</script>

<svelte:document
  oncontextmenu={onContext}
  onmousedown={onPress}
  onauxclick={onAux}
/>

{#if opening && run}
  <!-- tabindex="-1": takes focus while no item is enabled, and on a press on
       the padding, so focusout does not close it. -->
  <div
    class="menu placed-menu"
    bind:this={popup}
    role="menu"
    tabindex="-1"
    aria-label={runLabel(run, repoName(run.repoId))}
    data-run={opening.key}
    use:place={{
      trigger: opening.trigger,
      // A run state has no box of its own.
      owner: opening.row.matches('.run-state') ? undefined : opening.row,
      pointer: opening.pointer,
      onClose: close,
    }}
    use:menu={{ trigger: opening.trigger, onClose: close }}
  >
    {#if url}<a
        class="menu-item"
        role="menuitem"
        tabindex="-1"
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onclick={(event) =>
          act((link) => openRunLink(event, link, native, linkError))}
        onauxclick={(event) => {
          if (event.button === 1)
            act((link) => openRunLinkAux(event, link, native, linkError));
        }}
      >
        <Icon name="external" size={16} />{text.open}
      </a>{:else}<button
        type="button"
        class="menu-item"
        role="menuitem"
        tabindex="-1"
        disabled
        title={noLink}
      >
        <Icon name="external" size={16} />{text.open}
      </button>{/if}
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      tabindex="-1"
      disabled={!url}
      title={url ? undefined : noLink}
      onclick={() =>
        act((link) => void copyLink(link, onNotice, text.copyFailed))}
    >
      <Icon name="copy" size={16} />{text.copy}
    </button>
  </div>
{/if}
