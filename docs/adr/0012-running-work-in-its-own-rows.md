# ADR-0012: Running work in its own rows

- **Status:** Accepted
- **Date:** 2026-12-24
- **Decider(s):** owner
- **Tags:** ui, navigation, favorites, runs
- **Supersedes:** ADR-0002 in part — the section „Läuft gerade“ and the caps of 3 runs and 4 favorites; ADR-0003 in part — the overview's limit of 10 repositories, which one with an open run may exceed

## Context

ADR-0002 opens the overview with **Läuft gerade**. The owner finds it not worth the best place: it repeats what the favorites and the repositories right below could show themselves, so the same run is on the page twice, and it pushes the favorites down (#184). What the section did well should stay: the progress line, elapsed and usual time, the stop button and the way into the **Verlauf**.

## Decision

We will drop the section **Läuft gerade**: the overview starts with **Favoriten**, **Repositories** follow, and a run shows in the rows it belongs to. A favorite shows the run on its own branch, a repository names its open run, and progress shows as a line on the bottom edge of favorite and workflow rows and as a run strip cell that fills like a battery; a running row gets no place or height of its own, but the overview shows beyond its caps (6 favorites, 10 repositories) every one with an open run, a favorite for 10 minutes after its run ended or once it was just added, and a single row left over; while a favorite's own run may be cancelled, its start button is the stop button in place, and a button in the app bar, in the same place on every page, counts the open runs and toggles the **Verlauf**. No click may start or stop something it was not aimed at: a stop needs a second click, a button that changes between start and stop is off for a moment, rows keep their places while the user is at work in the list, a button that came to stand under a mouse at rest takes no press at first, and notices and banners move below the list, so nothing that comes and goes stands above the favorites.

## Consequences

### Positive

- The favorites have the best place and show at a glance what runs; no run is listed in detail twice.
- How far a run is reads from the row itself, on the overview and in the **Verlauf**.
- The **Verlauf** is one click away from every page.
- A notice shows wherever the list is scrolled to.

### Negative / Trade-offs

- The overview no longer lists all open runs in one place; the app bar button leads to that list.
- One button has two meanings, hence the pause after each change and the second click. Starting a favorite again while its run is open goes through its start dialog.
- Several open runs of one repository read as a count (**3 aktiv**); the **Verlauf** shows which ones.
- Without a known usual time a row shows that a run is in progress, not how far it is.
- While the user is at work in the list, its order may lag a few seconds behind the latest activity.
- A press that may have been meant for another row or state does nothing; the button dims for 1.5 s to show it.

### Neutral

- A run on another branch than the favorite's shows only at its repository.
- The page **Verlauf**, its shortcut and its back arrow stay (ADR-0002, ADR-0007).

## Alternatives Considered

- **Keep „Läuft gerade“ next to it** — rejected: the same run twice.
- **Show running favorites only inside Repositories** — rejected: the favorites at a glance are lost.
- **A second line in running rows** — rejected: rows stay single lines (`agent_docs/ux_rules.md`, rule 1).
- **Move running rows to the top** — rejected: rows would jump with every start and end.
- **Keep the notices above the list** — rejected: one that comes or goes moves the favorites by almost two rows.
- **Re-sort the rows at once, also under the pointer** — rejected: the second click on a stop could start or stop something else.

## References

- #184 (owner request), [ADR-0002](0002-single-overview-with-maximizable-sections.md), [ADR-0003](0003-automatic-repositories.md)
- `src/lib/Overview.svelte`, `src/lib/RunState.svelte`, `src/lib/RunStop.svelte`, `src/lib/RunProgress.svelte`, `src/lib/caps.ts`, `src/lib/steadyRows.svelte.ts`, `src/lib/mouseAim.ts`
