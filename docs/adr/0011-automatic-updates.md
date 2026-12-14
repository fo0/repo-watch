# ADR-0011: Automatic updates

- **Status:** Accepted
- **Date:** 2026-12-14
- **Decider(s):** owner
- **Tags:** updates, release, ux
- **Supersedes:** ADR-0004 in part — the click as the only way to install, and the relaunch that opens the panel

## Context

ADR-0004 installs a newer release only after „Installieren“, and the installer's relaunch carries no `--autostart`, so the panel opens after every update. The owner wants updates to install by themselves (#157), the same way in the sibling apps, without ever interrupting the user. The native install path, its verification and its trust model stay as ADR-0004 describes them.

## Decision

We will install a release found by a startup, scheduled or background check automatically — setting „Updates automatisch installieren“ in Settings → Updates, on by default, stored as `AppSettings.autoUpdate` (absent = on) and staged until „Speichern“ — through the same `install_update` command (`automatic: true`), but only while the app is idle (`isIdle` in `src/lib/autoUpdate.ts`: the panel window is not on screen per the shell's `panel_shown`, the page has no focus, no dialog is open, no start, release or change is in flight), re-evaluated on every schedule tick and when the panel hides. The automatic install runs the NSIS installer silently and relaunches into the tray (`/S /R /UPDATE /ARGS --autostart`), records the version in `AppSettings.autoUpdateAttempt` before the installer starts, and never installs that version automatically again — only a newer one; „Nach Updates suchen“ keeps the manual offer, a failed download or verification shows today's error and is not retried automatically in that session, and with the setting off everything stays as in ADR-0004.

## Consequences

### Positive

- A found update installs without a click and without a window: no progress dialog, no panel after the restart.
- An update that does not take hold (installer failed, aborted or rolled back) costs one silent attempt; afterwards the banner and „Installieren“ offer it as before, so there is no reinstall loop.
- The decision rules are pure functions with unit tests (`isIdle`, `autoInstallAllowed`; Rust `AutoUpdate::allows`), and the shell checks the setting, the loop guard and the panel once more right before the installer starts.

### Negative / Trade-offs

- **The same trust as ADR-0004, now without a click:** whoever can publish a release in `fo0/repo-watch` can ship an installer that runs on the next idle moment of every install with the setting on. Turning the setting off restores the click.
- An open dialog — even one left open in the hidden panel — defers the automatic install until it closes; the manual offer still works.
- A transient download failure is retried automatically only at the next start; a deferral at the last moment (panel opened during the download) downloads again later.
- Builds with an updater public key keep the plugin's configured passive mode for the automatic install too (visible progress window, plugin relaunch arguments).
- Silent install, `/ARGS --autostart` relaunch and the idle detection of a real tray window are verified only on Windows (`docs/VALIDATION.md`, BACKLOG #44).

### Neutral

- The manual path keeps `/P /R /UPDATE`; after „Installieren“ the panel still opens.
- The attempt record stays after a successful update; any newer release is still newer than it.

## Alternatives Considered

- **Notify only, install on click (ADR-0004)** — rejected by the owner (#157).
- **Install at the next app exit instead of when idle** — rejected: a tray app is rarely closed, so updates would wait for days.
- **Retry a failed automatic install a few times** — rejected: an installer that fails for a lasting reason would reinstall at every start; one attempt per version, then the manual offer.
- **Keep the setting in `localStorage` like the theme** — rejected: the shell must read the setting and the loop guard itself before it starts an installer.

## References

- #157 (owner request), ADR-0004, `agent_docs/ux_rules.md` rule 9, `docs/RELEASES.md`
- tauri-bundler 2.11.0 `src/bundle/windows/nsis/installer.nsi`: `.onInit` (`/P`, `/UPDATE`; downgrade abort in silent, passive and update mode), `.onInstSuccess` (`/R` and `/ARGS` read in passive and silent mode); tauri-plugin-updater 2.14.1 `src/config.rs` (`Quiet` → `/S`)
- `src/lib/autoUpdate.ts`, `src/lib/updater.svelte.ts`, `src/lib/updateSchedule.ts`, `src/lib/autoUpdateChoice.svelte.ts`, `src-tauri/src/updates/auto.rs`, `src-tauri/src/updates/installer.rs`, `src-tauri/src/desktop_updates.rs`, `src-tauri/src/live/auto_update.rs`, `tests/update-auto.spec.ts`
