<script lang="ts">
  import Icon from './Icon.svelte';
  import { minuteClock } from './clock';
  import { lastRunMoment, runDuration, runningTime } from './format';
  import { m } from './i18n/index.svelte';
  import type { LastRun } from './repoActivity';
  import { runKey, type RunAccess } from './runAccess';
  import { runLabel, runTone, statusLabel, TONE_ICON } from './runs';

  let {
    last,
    repo,
    access,
    focusKey,
    several = 0,
    branch,
    demo,
  }: {
    /** What runs or last ran; without a run only its time is known. */
    last: LastRun;
    /** Full repository name, e.g. `owner/name`. */
    repo: string;
    access: RunAccess;
    /**
     * Names the row across a rebuild of the page, not the run: focus comes
     * back from the Verlauf also when a newer run took its place.
     */
    focusKey: string;
    /** How many runs are open, when the shown one speaks for more than itself. */
    several?: number;
    /** Leads the text of an open run whose branch the row does not name. */
    branch?: string | undefined;
    demo: boolean;
  } = $props();

  const run = $derived(last.run);
  const tone = $derived(run && runTone(run));
  const show = $derived(run ? access.show(run) : null);
  const moment = $derived(lastRunMoment(last, $minuteClock, demo));
  /** While the run is open: how long already, and its usual time once it runs. */
  const open = $derived.by(() => {
    if (!run || !last.active) return null;
    const running = run.status === 'in_progress';
    const usual = running ? access.usual(run) : null;
    return {
      running,
      elapsed: runDuration(run, $minuteClock, !demo),
      usual: usual && runningTime(usual),
    };
  });
  const text = $derived(
    several
      ? m().runs.active(several)
      : !open || !run
        ? moment.relative
        : open.running
          ? open.elapsed
          : statusLabel(run),
  );
  const label = $derived.by(() => {
    if (!run) return moment.title;
    const status = access.isCancelling(run)
      ? m().runs.cancel.pending
      : statusLabel(run);
    const facts = [
      several
        ? `${repo} · ${run.name} · ${m().runs.active(several)} · #${run.id}`
        : runLabel(run, repo),
      ...(branch ? [branch] : []),
      status,
    ];
    if (!open) return [...facts, moment.relative].join(' · ');
    facts.push(open.elapsed);
    if (open.usual) facts.push(m().runs.usual.spoken(open.usual));
    return facts.join(' · ');
  });
  const title = $derived.by(() => {
    if (!run) return moment.title;
    const facts = open
      ? `${several ? `${m().runs.active(several)} · ` : ''}${branch ? `${branch} · ` : ''}${statusLabel(run)} ${m().runs.row.since(open.elapsed)}${open.usual ? ` · ${m().runs.usual.title(open.usual)}` : ''}`
      : `${moment.title} · ${statusLabel(run)}`;
    return show ? `${facts}\n${m().common.showInHistory}` : facts;
  });
</script>

<!-- A running run turns a spinner, or shows the still icon when reduced motion
     is asked for (22-run-parts.css picks one). The text drops out whole when
     the row has no room for it; icon and dot stay. Without either an empty
     mark leads, since only what follows something on the line wraps. -->
{#snippet content()}{#if open && tone}<span class="run-state-mark">
      {#if open.running}<Icon
          name="spinner"
          size={12}
          class="run-spinner"
        />{/if}<Icon name={TONE_ICON[tone]} size={12} />
    </span><span
      class="run-state-text"
      class:with-branch={branch}
      style:--letters={branch?.length}
    >
      {#if branch}<span class="run-state-branch">
          {branch}
        </span><span>
          &nbsp;·&nbsp;{text}
        </span>{:else}{text}{/if}
    </span>{:else}<span
      class="run-state-mark"
      class:tone-dot={tone}
      data-tone={tone}
    ></span><time class="run-state-text" datetime={moment.datetime}>
      {text}
    </time>{/if}{/snippet}

{#if run && show}<button
    class="run-state"
    class:open
    data-run={runKey(run)}
    data-tone={tone}
    data-focus-key={focusKey}
    aria-label={label}
    {title}
    onclick={show}
  >
    {@render content()}
  </button>{:else}<span
    class="run-state"
    class:open
    data-run={run && runKey(run)}
    data-tone={tone}
    role="img"
    aria-label={label}
    {title}
  >
    {@render content()}
  </span>{/if}
