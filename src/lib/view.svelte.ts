import { tick } from 'svelte';
import { focusRevealedRun, hasDom, inView, landing, usable } from './focus';
import { m } from './i18n/index.svelte';
import type { Notices } from './notices.svelte';
import type { ActivityFilter } from './runs';

/** The Verlauf, or a section of the overview maximized to fill the panel body. */
export type SectionPage = 'runs' | 'favorites' | 'repos';
/** The overview or a page. */
export type Page = 'overview' | SectionPage;
/** Every page with its own header and way back. */
export type SubPage = Exclude<Page, 'overview'>;

/** A page's title in the language in effect. */
export const pageTitle = (page: SubPage) => m().shell.pages[page];

/** The panel state „Im Verlauf anzeigen“ changes: expanded run and notices. */
export interface RunReveal {
  expandedRun: number | null;
  readonly notices: Pick<Notices, 'dismissRun'>;
}

/** The focused element, or null when focus rests on the page itself. */
function focused() {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body
    ? active
    : null;
}
/**
 * The overview is rebuilt when a page closes, so an opener on it comes back
 * as a new element: `data-focus-key` names it across that rebuild.
 */
const focusKey = (opener: HTMLElement | null) =>
  opener?.closest<HTMLElement>('[data-focus-key]')?.dataset.focusKey ?? null;
/**
 * The opener, else its rebuilt twin, else the button that opens the page. An
 * overview that came back at its place (`kept`) stays there, unless the opener
 * was `seen` when the page opened and its row moved out of sight meanwhile.
 */
function focusBack(
  opener: HTMLElement | null,
  key: string | null,
  page: SubPage,
  { kept, seen }: { kept: boolean; seen: boolean },
) {
  const twin = key
    ? document.querySelector<HTMLElement>(
        `[data-focus-key="${CSS.escape(key)}"]`,
      )
    : null;
  const target =
    [opener, twin].find(usable) ??
    document.querySelector<HTMLElement>(`[data-maximize="${page}"]`) ??
    landing();
  const gone = seen && !!target && !inView(target);
  target?.focus({ preventScroll: kept && !gone });
}

/**
 * Which page the panel body shows, the search and the Verlauf filter. A page
 * remembers the element that opened it, so going back returns focus there.
 * The query stays across page switches; only a new account or „Im Verlauf
 * anzeigen“ of a run clears it, and that of a repository lends its own to the
 * Verlauf.
 */
export class PanelView {
  page = $state<Page>('overview');
  filter = $state<ActivityFilter>('all');
  query = $state('');
  /** Element that opened the current page; not reactive, focus only. */
  opener: HTMLElement | null = null;
  /** Set by the body: the overview is back at the place it was left at. */
  placeKept = false;
  #openerKey: string | null = null;
  #openerSeen = false;
  /** The query „Im Verlauf anzeigen“ of a repository set, and the one before. */
  #lent: { query: string; before: string } | null = null;
  #panel: RunReveal;

  constructor(panel: RunReveal) {
    this.#panel = panel;
  }

  /** Opens a page and moves focus to its landing: the section's title. */
  open = async (
    page: SubPage,
    { opener }: { opener?: HTMLElement | null } = {},
  ) => {
    if (this.page !== page) {
      this.#remember(opener);
      this.#leaveLent();
      this.page = page;
    }
    if (!hasDom()) return;
    await tick();
    landing()?.focus();
  };

  /** Ctrl+1/2/3: opens the page, or returns to the overview when it is open. */
  toggle = (page: SectionPage) => {
    if (this.page === page) this.back();
    else void this.open(page);
  };

  /**
   * The app bar's Verlauf button: opens the Verlauf, or goes back from it.
   * With open runs a filter that hides them („Fehlgeschlagen“,
   * „Abgeschlossen“) gives way to „Alle“, so the runs its badge counts are
   * listed.
   */
  toggleHistory = (openRuns: boolean, opener: HTMLElement) => {
    if (this.page === 'runs') {
      this.back();
      return;
    }
    if (openRuns && (this.filter === 'failed' || this.filter === 'recent'))
      this.filter = 'all';
    void this.open('runs', { opener });
  };

  /** Returns to the overview; false when it is already shown (Esc chain). */
  back = () => {
    if (this.page === 'overview') return false;
    const left = this.page;
    const [opener, key, seen] = [
      this.opener,
      this.#openerKey,
      this.#openerSeen,
    ];
    this.#leaveLent();
    this.page = 'overview';
    this.#remember(null);
    if (hasDom())
      void tick().then(() =>
        focusBack(opener, key, left, { kept: this.placeKept, seen }),
      );
    return true;
  };

  /**
   * Straight to the overview without moving focus, e.g. right before a
   * closing dialog returns it.
   */
  home = () => {
    this.#leaveLent();
    this.page = 'overview';
    this.#remember(null);
  };

  /**
   * „Im Verlauf anzeigen“: the full Verlauf, unfiltered, with this run's
   * details open and focused. `opener` gets focus back on `back()`.
   */
  showRun = async (runId: number | null, opener?: HTMLElement | null) => {
    this.#panel.notices.dismissRun(runId);
    this.filter = 'all';
    this.query = '';
    this.#panel.expandedRun = runId;
    if (this.page !== 'runs') {
      this.#remember(opener);
      this.page = 'runs';
    }
    if (!hasDom()) return;
    await tick();
    focusRevealedRun();
  };

  /**
   * „Im Verlauf anzeigen“ of a repository: the unfiltered Verlauf searched for
   * its name. The search that stood before comes back when the page is left,
   * unless the user changed this one.
   */
  searchRuns = (query: string) => {
    const before = this.query;
    this.filter = 'all';
    this.#panel.expandedRun = null;
    const opened = this.open('runs');
    this.query = query;
    this.#lent = { query, before };
    return opened;
  };

  /** Gives back the search „Im Verlauf anzeigen“ of a repository replaced. */
  #leaveLent() {
    if (this.#lent && this.query === this.#lent.query)
      this.query = this.#lent.before;
    this.#lent = null;
  }

  /** Stores the opener: the given one, else the focused element. */
  #remember(opener: HTMLElement | null | undefined) {
    const dom = hasDom();
    this.opener = opener !== undefined ? opener : dom ? focused() : null;
    this.#openerKey = dom ? focusKey(this.opener) : null;
    this.#openerSeen = dom && !!this.opener && inView(this.opener);
  }

  /** A changed account starts with an empty search. */
  reset = () => {
    this.#lent = null;
    this.query = '';
  };
}
