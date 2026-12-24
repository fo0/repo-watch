<script lang="ts">
  import Icon from './Icon.svelte';
  import { copyLink, openRunLink, openRunLinkAux } from './RunLink.svelte';
  import type { NoticeTone } from './StatusBanners.svelte';
  import { m } from './i18n/index.svelte';
  import { menu } from './menu';
  import { place, type Point } from './menuPlace';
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
    /** The runs of the list; its rows carry `data-run`, repository and run id. */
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
    pointer: Point | null;
  }
  let opening = $state.raw<Opening | null>(null);

  const find = (key: string | undefined) =>
    runs.find((run) => `${run.repoId}:${run.id}` === key);
  /**
   * The run the menu is open for. One that ends leaves the running rows or is
   * drawn anew among the completed ones, so its menu goes with the old row;
   * the list then moves focus as for the row itself (`holdFocus`).
   */
  const run = $derived.by(() => {
    const found = find(opening?.key);
    return found && isActive(found) === opening?.active ? found : undefined;
  });
  $effect(() => {
    if (opening && !run) opening = null;
  });

  const text = $derived(m().runs.row);
  const noLink = $derived(demo ? text.noLinkDemo : text.noLink);
  const url = $derived(run ? safeGitHubUrl(run.htmlUrl) : null);
  const linkError = (message: string) => onNotice(message, 'warning');
  const close = () => (opening = null);
  /** Closes first, so focus is on the row when the action runs. */
  function act(action: (link: string) => void) {
    const link = url;
    opening?.trigger.focus();
    close();
    if (link) action(link);
  }

  /** The row under an event with its run and the button that is the row. */
  function hit({ target }: MouseEvent) {
    if (!(target instanceof Element)) return null;
    const row = target.closest<HTMLElement>('[data-run]');
    const run = find(row?.dataset.run);
    const trigger = row?.querySelector('button');
    if (!row || !run || !trigger) return null;
    return { target, row, run, trigger, inMenu: row.role === 'menu' };
  }
  function onContext(event: MouseEvent) {
    const at = hit(event);
    if (!at || (!at.inMenu && onSelectedText(at.target))) return;
    event.preventDefault();
    // Inside the open menu a right click changes nothing.
    if (at.inMenu) return;
    const { row, run, trigger } = at;
    trigger.focus({ preventScroll: true });
    opening = {
      key: `${run.repoId}:${run.id}`,
      active: isActive(run),
      row,
      trigger,
      // The context-menu key reports no pointer: open under the row.
      pointer:
        event.button === 2 ? { x: event.clientX, y: event.clientY } : null,
    };
  }
  /** A middle press would start the browser's autoscroll. */
  function onPress(event: MouseEvent) {
    if (event.button === 1 && hit(event)) event.preventDefault();
  }
  /** A middle click opens the run, except on the row's other controls. */
  function onAux(event: MouseEvent) {
    const at = hit(event);
    if (!at || at.inMenu) return;
    const control = at.target.closest('a, button');
    if (control && control !== at.trigger) return;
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
    role="menu"
    tabindex="-1"
    aria-label={runLabel(run, repoName(run.repoId))}
    data-run={opening.key}
    use:place={{
      trigger: opening.trigger,
      owner: opening.row,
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
