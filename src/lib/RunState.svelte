<script lang="ts">
  import Icon from './Icon.svelte';
  import { minuteClock } from './clock';
  import { ignoreHeld } from './focus';
  import { dayTime, lastRunMoment, runDuration, runningTime } from './format';
  import { m } from './i18n/index.svelte';
  import type { LastRun } from './repoActivity';
  import { runKey, type RunAccess } from './runAccess';
  import { runLabel, runTone, statusLabel, TONE_ICON } from './runs';
  import { expectedEnd, overtime } from './usualDuration';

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
    /** Not the default branch: name and tooltip give it, the text does not. */
    branch?: string | undefined;
    demo: boolean;
  } = $props();

  const run = $derived(last.run);
  const tone = $derived(run && runTone(run));
  const show = $derived(run ? access.show(run) : null);
  const moment = $derived(lastRunMoment(last, $minuteClock, demo));
  /**
   * While the run is open: how long already, and once it runs its usual time
   * and when it should end by it, or by how much it exceeds it.
   */
  const open = $derived.by(() => {
    if (!run || !last.active) return null;
    const running = run.status === 'in_progress';
    const usual = running ? access.usual(run) : null;
    const end = expectedEnd(run, usual, $minuteClock, !demo);
    const over = overtime(run, usual, $minuteClock, !demo);
    return {
      running,
      elapsed: runDuration(run, $minuteClock, !demo),
      usual: usual && runningTime(usual),
      end:
        end &&
        `${dayTime(end, $minuteClock)}${demo ? m().common.demoTime : ''}`,
      over: over && runningTime(over),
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
    const { active, row, usual } = m().runs;
    const facts = open
      ? [
          several && active(several),
          branch,
          `${statusLabel(run)} ${row.since(open.elapsed)}`,
          open.usual && usual.title(open.usual),
          open.end && usual.end(open.end),
          open.over && usual.over(open.over),
        ]
          .filter(Boolean)
          .join(' · ')
      : `${moment.title} · ${statusLabel(run)}`;
    return show ? `${facts}\n${m().common.showInHistory}` : facts;
  });
</script>

<!-- Two items of the row's line (`.run-line`): the icon or dot, which is the
     button, and the text, which drops out whole when the line has no room for
     it and opens the run too, as a label. Both carry the tooltip: a label's own
     would be read as one more name. A running run turns a spinner, or shows the
     still icon when reduced motion is asked for (22-run-parts.css picks one).
     Focus may come from a stop that went while its key was held. -->
{#snippet mark()}{#if open && tone}{#if open.running}<Icon
        name="spinner"
        size={12}
        class="run-spinner"
      />{/if}<Icon name={TONE_ICON[tone]} size={12} />{:else}<span
      class="tone-dot"
      data-tone={tone}
    ></span>{/if}{/snippet}

{#snippet words()}<span
    class="run-state-text"
    role={tone ? undefined : 'img'}
    aria-label={tone ? undefined : label}
    aria-hidden={tone ? 'true' : undefined}
    {title}
  >
    {#if open}{text}{:else}<time datetime={moment.datetime}>
        {text}
      </time>{/if}
  </span>{/snippet}

{#if run && show}<label
    class="run-state"
    class:open
    data-run={runKey(run)}
    data-tone={tone}
  >
    <button
      class="run-state-mark"
      data-focus-key={focusKey}
      aria-label={label}
      {title}
      onclick={show}
      onkeydown={ignoreHeld}
    >
      {@render mark()}
    </button>{@render words()}
  </label>{:else}<span
    class="run-state"
    class:open
    data-run={run && runKey(run)}
    data-tone={tone}
  >
    {#if tone}<span
        class="run-state-mark"
        role="img"
        aria-label={label}
        {title}
      >
        {@render mark()}
      </span>{/if}{@render words()}
  </span>{/if}
