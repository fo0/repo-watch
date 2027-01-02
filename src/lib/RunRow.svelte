<script lang="ts">
  import { onDestroy } from 'svelte';
  import Icon from './Icon.svelte';
  import RunLink, { copyLink } from './RunLink.svelte';
  import RunProgress from './RunProgress.svelte';
  import { ArmedConfirm } from './armedConfirm.svelte';
  import { dayTime, runDuration, runMoment, runningTime } from './format';
  import { m } from './i18n/index.svelte';
  import {
    isActive,
    runLabel,
    runStart,
    runTone,
    shortRepo,
    statusLabel,
    TONE_ICON,
  } from './runs';
  import { safeGitHubUrl } from './safeGitHubUrl';
  import type { NoticeTone } from './StatusBanners.svelte';
  import type { Run } from './types';
  import { expectedEnd, overtime } from './usualDuration';

  let {
    run,
    expanded,
    repo,
    account,
    demo,
    native,
    now,
    usual = null,
    canCancel = false,
    cancelling = false,
    onCancel,
    onToggle,
    onNotice,
  }: {
    run: Run;
    expanded: boolean;
    /** Full repository name, `owner/name`; the row shows the name only. */
    repo: string;
    /** Account display name; only read while expanded. */
    account: string;
    demo: boolean;
    native: boolean;
    /** Shared minute clock (ms) for relative times and running durations. */
    now: number;
    /** How long the workflow usually takes (ms); null while unknown. */
    usual?: number | null;
    /** Open, with write access: the details offer „Run abbrechen“. */
    canCancel?: boolean;
    /** A cancel request is pending or accepted; the run is still open. */
    cancelling?: boolean;
    onCancel?: () => void;
    onToggle: () => void;
    /** Panel banner for link results: copied, or why opening/copying failed. */
    onNotice: (text: string, tone: NoticeTone) => void;
  } = $props();

  const linkError = (message: string) => onNotice(message, 'warning');
  const text = $derived(m().runs.row);
  const cancelText = $derived(m().runs.cancel);
  const noLink = $derived(demo ? text.noLinkDemo : text.noLink);

  const copy = () => runUrl && copyLink(runUrl, onNotice, text.copyFailed);

  // One status icon and colour per tone everywhere, as in the repository rows.
  const tone = $derived(runTone(run));
  const open = $derived(isActive(run));
  /** A stuck run explains itself in a tooltip on its status. */
  const hint = $derived(tone === 'stuck' ? text.stuckHint : undefined);
  const runUrl = $derived(safeGitHubUrl(run.htmlUrl));
  const moment = $derived(runMoment(run, now, demo));
  const elapsed = $derived(runDuration(run, now, !demo));
  const end = $derived(expectedEnd(run, usual, now, !demo));
  const over = $derived(overtime(run, usual, now, !demo));
  /** A completed run keeps how long it took; an open one counts up instead. */
  const took = $derived(!open && tone !== 'stuck');
  /** The name replaces what the row shows, so it says all of it. */
  const name = $derived(
    [
      runLabel(run, repo),
      run.branch,
      statusLabel(run),
      took && elapsed,
      moment.spoken,
      hint,
    ]
      .filter(Boolean)
      .join(' · '),
  );
  /** „Run abbrechen“ asks once more before it cancels. */
  const confirm = new ArmedConfirm<true>();
  onDestroy(confirm.disarm);
</script>

<article class="run" class:expanded data-run={`${run.repoId}:${run.id}`}>
  <button
    class="run-button"
    aria-expanded={expanded}
    aria-label={name}
    onclick={() => onToggle()}
  >
    <!-- A running run turns a spinner, or shows the still icon when reduced
         motion is asked for (02-activity.css picks one). -->
    <span class="status-tile" data-tone={tone} title={hint}>
      {#if tone === 'run'}<Icon
          name="spinner"
          size={15}
          class="tile-spinner"
        />{/if}<Icon name={TONE_ICON[tone]} size={15} />
    </span>
    <!-- The repository leads, since every repository may name its workflow
         „Release“; workflow and run number open the meta line. -->
    <span class="run-body">
      <span class="run-repo" title={repo}>{shortRepo(repo)}</span><span
        class="run-meta"
      >
        <!-- The number drops out at the minimum width. -->
        <span class="run-workflow" title={`${run.name} #${run.id}`}>
          {run.name}<span class="run-number">#{run.id}</span>
        </span><span class="branch-chip" title={run.branch}>
          <Icon name="branch" size={11} /><span>{run.branch}</span>
        </span>{#if took}<span class="run-took">
            <span class="meta-dot" aria-hidden="true">·</span><span
              class="run-duration"
            >
              {elapsed}
            </span>
          </span>{/if}
      </span>
    </span>
    <!-- Open runs count up since their start; completed ones say when. -->
    <span class="run-side">
      <span class="run-status tone-dot" data-tone={tone} title={hint}>
        {statusLabel(run)}
      </span><time
        class="run-time"
        datetime={moment.datetime}
        title={moment.title}
      >
        {open ? text.since(elapsed) : moment.relative}
      </time>
    </span>
    <RunProgress {run} {usual} {demo} />
  </button>
  {#if expanded}<div class="run-details">
      <div class="run-fact">
        <span>{text.account}</span><strong>{account}</strong>
      </div>
      <div class="run-fact">
        <span>{m().common.moment.started}</span><strong>
          {dayTime(runStart(run), now)}{demo ? m().common.demoTime : ''}
        </strong>
      </div>
      <div class="run-fact">
        <span>{text.updated}</span><strong>
          {dayTime(run.updatedAt, now)}{demo ? m().common.demoTime : ''}
        </strong>
      </div>
      {#if open && usual}<div class="run-fact">
          <span>{m().runs.usual.fact}</span><strong>
            {runningTime(usual)}
          </strong>
        </div>{/if}{#if end}<div class="run-fact">
          <span>{m().runs.usual.endFact}</span><strong>
            {dayTime(end, now)}{demo ? m().common.demoTime : ''}
          </strong>
        </div>{/if}{#if over}<div class="run-fact">
          <span>{m().runs.usual.overFact}</span><strong>
            {runningTime(over)}
          </strong>
        </div>{/if}
      <!-- The actions of a run appear with its details, never on the row. -->
      <div class="run-links">
        {#if runUrl}<RunLink
            url={runUrl}
            label={text.open}
            {native}
            onError={linkError}
            button
          />{:else}<button
            class="secondary-button compact"
            disabled
            aria-label={text.open}
            title={noLink}
          >
            <Icon name="external" size={13} />GitHub
          </button>{/if}<button
          class="secondary-button compact run-copy"
          disabled={!runUrl}
          aria-label={text.copy}
          title={runUrl ? text.copy : noLink}
          onclick={() => void copy()}
        >
          <Icon name="copy" size={13} /><span>{text.copy}</span>
        </button>{#if canCancel}<button
            class="secondary-button compact run-cancel"
            class:armed={confirm.is(true)}
            aria-disabled={cancelling ? 'true' : undefined}
            title={confirm.is(true) ? cancelText.confirmTitle : undefined}
            onclick={(event) =>
              !cancelling &&
              confirm.press(true, event.detail, () => onCancel?.())}
            onblur={confirm.disarm}
            onkeydown={(event) => confirm.keydown(event, true)}
          >
            <!-- The longer texts stand without the icon, as on a row’s stop:
                 the actions stay in one row. -->
            {#if cancelling}{cancelText.pendingTitle}{:else if confirm.is(true)}{cancelText.armedLong}{:else}<Icon
                name="stop"
                size={17}
              />{cancelText.run}{/if}
          </button>{/if}
      </div>
      {#if !runUrl}<p class="run-link-note">{noLink}.</p>{/if}
    </div>{/if}
</article>
