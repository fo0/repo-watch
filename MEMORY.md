# Memory — Long-Term

Stable project knowledge. **Read at session start.**

## Architecture Decisions

### Unsigned Windows releases, versions from the run timestamp

- **Date:** 2026-10-31
- **Context:** Releases must work without signing keys or certificates.
- **Decision:** The standard _Desktop Release_ Action publishes an unsigned NSIS EXE (`createUpdaterArtifacts: false` in `src-tauri/tauri.release.conf.json`). The version is `YYYY.MMDD.HHmm` (UTC) from the immutable run creation time, stamped only into the build workspace — Git keeps `0.1.0`, no bump commit.
- **Reason:** Retries keep the same version; no secrets beyond `GITHUB_TOKEN`. The Tauri updater stays for separately signed builds; unsigned builds update per ADR-0004. Detail: `docs/RELEASES.md`.

### Unsigned builds update in the app

- **Date:** 2026-11-01
- **Decision:** Owner reversed notify-only („Release-Seite öffnen“): unsigned builds download the release EXE, verify size + SHA-256 against GitHub's asset digest and run the NSIS installer (`/P /R /UPDATE`, no `/ARGS`), which restarts the app without `--autostart`. Trust trade-off and detail: [ADR-0004](docs/adr/0004-in-app-updates-for-unsigned-builds.md).

### Found updates install by themselves while the app is idle

- **Date:** 2026-12-14
- **Decision (owner, #157):** Settings → Updates „Updates automatisch installieren“ (on by default, `AppSettings.autoUpdate`, staged) installs a release found by a background check via `install_update { automatic: true }` only when `isIdle` (`src/lib/autoUpdate.ts`) holds; silent NSIS `/S /R /UPDATE /ARGS --autostart`; `AppSettings.autoUpdateAttempt` stops a second automatic try of the same version. [ADR-0011](docs/adr/0011-automatic-updates.md).

### Uncertain starts are released only by an explicit confirmation

- **Date:** 2026-11-01
- **Context:** An ambiguous dispatch quarantines its target; the lock used to have no way out.
- **Decision:** Claims persist with `claimed_at`, appear as `Snapshot.uncertainStarts`, and are released only by `release_uncertain_start` after the user confirms „Ich habe die Runs auf GitHub geprüft – Sperre aufheben“; release never dispatches and must match the exact claim. Disconnecting an account deletes its claims (the confirmation warns).
- **Reason:** Keeps "never auto-retry an uncertain dispatch" while giving users a deliberate way out.

### Favorites start directly; the refresh interval is a setting

- **Date:** 2026-11-03
- **Decision (owner, #28):** a favorite's start button sends at once when its stored ref and inputs validate, otherwise opens the dialog in edit mode; the quick-start opt-in is gone (`Pin.quickStart` stays in IPC as a legacy field). Guards: one start per press (no multi-click / key repeat), 1.5 s per-favorite cooldown, uncertain targets locked. Settings → App „Aktualisierung“ (15–3600 s, default 60 s) drives idle run polling, the worker wait and the account catalog (floor 60 s); open runs stay at 15 s, metadata at 600 s, F5 polls every repository.

### Repositories can be hidden

- **Date:** 2026-11-03
- **Decision (owner, #30):** „Ausblenden“ in a repository row's „⋯“ menu hides it (8 s „Rückgängig“); Settings → App „Ausgeblendete Repositories“ shows it again, staged until „Speichern“. Stored natively in `AppSettings.hiddenRepos` (account + repository ID, owner, name), sent as `Snapshot.hiddenRepos`, changed by `set_repo_hidden`. A hidden repository takes none of the 10 newest places and leaves every list and run list; a favorite keeps it selected and polled, and the search still finds it. Disconnect drops an account's entries. Partly supersedes ADR-0003: [ADR-0008](docs/adr/0008-hidden-repositories.md).

### Owners are a per-account filter

- **Date:** 2026-11-26
- **Decision (owner, #108):** Settings → App „Organisationen“ (above „Ausgeblendete Repositories“): per account with more than one owner, one toggle per owner (personal account and organizations from the listing's `Repo.owner` — no `/user/orgs`, no `read:org`), all on by default, at least one stays, staged until „Speichern“. Stored in `AppSettings.ownerFilters` (`{ accountId, owners[] }`, none = all owners), sent as `Snapshot.ownerFilters`, changed by `set_owner_filter` (empty = removed). A repository of an unwatched owner behaves like a hidden one; owner names compare case-insensitively; disconnect drops the filter. Partly supersedes ADR-0003: [ADR-0010](docs/adr/0010-owner-filter.md).

### Freshness is per account

- **Date:** 2026-12-07
- **Decision (owner request, #36, #133):** `Snapshot.accountStates` carries one `{ accountId, stale, connectivity, updatedAt, reposTruncated }` per account (`src-tauri/src/live/health.rs`, session-only, never cached); `Snapshot.stale` / `connectivity` / `updatedAt` stay the summary over all accounts and apply to an account without an entry (IPC mocks, the demo's „Alle Konten“). The panel reads it only through `accountState()` (`src/lib/accountState.ts`): footer (stale mark and time), account dot and start gates follow the active or target account, the warning banner stays snapshot-wide. Dispatch refuses only a stale account. `reposTruncated` (listing cut at 20 pages) shows „Repository-Liste unvollständig“ on that account's Repositories page.

### Snapshots are ordered, ended runs can change

- **Date:** 2026-12-22
- **Decision (owner, #170):** a re-run changes a finished run's result, so each changed newest run page is read in full; a failure that may pass is retried within 60 s whatever interval is set; update checks go on while an update is known; a start on an older branch or tag leaves out untouched inputs it does not declare, and asks first where their default says something (`leftOut` / `leaveOut`), as a dropped `dry_run` cannot be taken back; a changed one is refused; inputs are not loaded per ref. GitHub answers are requested gzip-compressed (`reqwest` feature `gzip`), the other clients stay without.
- **How:** every native snapshot carries `Snapshot.revision`, and the panel drops one older than the last it took, so a late answer never overwrites a newer push. Never compare whole snapshots in a test without leaving the revision out.

### Runs show in their own rows, „Läuft gerade“ is gone

- **Date:** 2026-12-24
- **Decision (owner, #184):** the overview is **Favoriten**, then **Repositories**; a favorite shows the run on its own branch, a repository names its open run, progress is a line on the row and a battery cell in the run strip. Rows stay single lines, and running gives none another place or height; one with an open run shows beyond the caps (6 favorites, 10 repositories). While a favorite's run may be cancelled, its start button is the two-click stop in place; whenever its meaning changes it is off for 1.5 s, rows keep their places while the user is at work in the list, and the first press on a button that came to stand under a mouse at rest only dims it for 1.5 s, so a click never starts or stops something else. The **Verlauf** opens from an app bar button that counts the open runs. Partly supersedes ADR-0002 and ADR-0003: [ADR-0012](docs/adr/0012-running-work-in-its-own-rows.md).

### The app speaks German or English

- **Date:** 2026-11-04
- **Decision (owner, #34):** Settings → App „Sprache“: System (default, `navigator.languages` → German for German, English otherwise), Deutsch, English; staged, stored in `localStorage` like the theme. Panel texts live in typed per-area catalogs (`src/lib/i18n/{de,en}/`, read via `m()` at render time — never in module-level constants); the panel reports the resolved language to Rust via `set_locale`, which picks native texts with `i18n::tr` / `trf!` and relabels the tray. Tests run German (Playwright `locale: 'de-DE'`). [ADR-0009](docs/adr/0009-app-language.md).

### A local log file, written without a logging dependency

- **Date:** 2026-11-22
- **Decision (owner request, #96):** `src-tauri/src/app_log.rs` writes `logs/repowatch.log` under the app data directory (1 MiB, one predecessor), level info by default, debug via Settings → App „Protokoll“ (`AppSettings.log_level`); the folder opens from there and from the tray menu. Every line passes one sanitiser; only method, URL path, status, duration, logins, `owner/repo` and user-facing error text are logged — never headers, bodies, ETags or tokens. A lasting refresh failure is logged once (`FailureLog`).
- **Reason:** std-only because new runtime dependencies need owner approval.

### Browser / GitHub App sign-in is paused

- **Date:** 2026-10-31
- **Context:** No publisher GitHub App is registered.
- **Decision:** New device-flow sign-ins are disabled in UI and native commands, even in configured builds; the code and its Rust tests stay. PAT and explicit local gh import are the active paths.
- **Reason:** Re-enabling needs owner-side GitHub App setup (`docs/BROWSER_AUTH.md`); do not "fix" the disabled button.

## Gotchas & Pitfalls

- **Releases are manual only** (owner decision) — _Actions → Desktop Release → Run workflow_ on `main` runs `ci.yml` for that commit, then builds and publishes; merges and commit messages never release. Never start one unprompted. (2026-11-01)
- **`pnpm lint` is `prettier --check . && eslint .`** — prettier covers Markdown and JSON too; `pnpm check` runs svelte-check on `tsconfig.app.json` and `tsconfig.node.json`. The husky pre-commit hook (`.husky/pre-commit` → lint-staged → `prettier --write --ignore-unknown`, `rustfmt` for `*.rs`) formats staged files; it is installed by the `prepare` script on `pnpm install`. Never `--no-verify`. (2026-11-01)
- **`--features desktop` is built and tested only on Windows in CI** (Linux/macOS need Tauri system libraries and are unvalidated). Linux Rust checks use `--no-default-features --features network,native-credentials`; Win32 popup tests (`--features desktop --bin repowatch`) run only in the CI Windows job. A Linux Windows-target compile is compilation evidence only. With Tauri's Linux libs installed (`libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libxdo-dev`), `cargo clippy --features desktop` runs on Linux too — `cfg(windows)` code stays Windows-CI-only. (2026-11-01)
- **`release:test` skips the workflow tests without PowerShell 7** (`# SKIP Install PowerShell 7`); CI runners have it, a cloud container usually does not — a local pass there does not cover `desktop-release.yml`. A portable PowerShell 7 plus `POWERSHELL_EXECUTABLE=<path>/pwsh` runs them for real. (2026-11-01)
- **gh `--no-refresh` only when the installed gh supports it** — passing it unconditionally broke older gh versions during local-account discovery (`src-tauri/src/local_auth/gh.rs` probes the command help first). (2026-10-31)
- **Popup dismissal is generation-guarded**: blur hides after 120 ms, every tray gesture/focus/reopen bumps a generation that cancels stale hides — keep that when touching `src-tauri/src/tray_popup.rs` / `popup.rs`. (2026-10-31)
- **Release git reads run without credentials** — checkouts use `persist-credentials: false`; `git ls-remote`/`fetch` in `desktop-release.yml` rely on the repository being public. If it goes private, pass the token explicitly to those steps. (2026-11-01)
- **PR Checks skip `rust-core` / `windows-desktop` when the PR touches none of their paths** — the `changes` job in `ci.yml` decides; extend its patterns when Rust or release code starts reading files elsewhere (Rust tests already embed `fixtures/`). Release runs always run everything. (2026-11-01)
- **Every `run:` line of `desktop-release.yml` executes in `scripts/release-workflow.test.mjs`** under PowerShell with mocked `gh`, `pnpm`, `cargo`, `rustup` — a new tool in a release step needs a mock there, or the test runs the real one. (2026-11-01)
- **Local Playwright in the cloud container** needs `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium-<rev>/chrome-linux64/chrome` (the project pins a newer Playwright than the preinstalled browser); `E2E_PORT` gives each checkout its own dev server. (2026-11-01)
- **Agent worktrees start from local `main`**, which can be stale — reset a worktree onto the working branch before editing. (2026-11-01)
- **The SQLite cache is versioned (`PRAGMA user_version`)** — a build refuses a newer schema, so downgrading after a migration fails at startup by design. (2026-11-01)
- **`docs/review/` and screenshots are gitignored** and never published; capture scripts assert demo mode. Exception: the README images in `docs/images/` are committed — regenerate them with `pnpm capture:readme` after visible panel changes. (2026-11-03)
- **Playwright emulates a light OS by default**; `playwright.config.ts` sets `colorScheme: 'dark'` so specs that assert token colors see the dark set. Light and the override live in `tests/theme.spec.ts`; capture scripts run both themes. New colors go into `src/styles/00-tokens.css` (both light blocks) — `tokens.test.ts` rejects literals elsewhere. Its contrast pairs lay one tint on an opaque surface: a tinted element inside another tint needs its own opaque base (`linear-gradient(var(--x-soft), var(--x-soft)), var(--raised)`). (2026-11-01)

## External Dependencies

- **GitHub paging may switch to `repositories/{id}/…`** for a `repos/{owner}/{repo}/…` listing; `same_resource` in `github/client.rs` follows that alias (one id per traversal). Unauthenticated requests echo the requested path, so it does not reproduce without a token. (2026-11-22)
- **GitHub REST `2026-03-10`** — dispatch responses include the exact run ID; a legacy 204, timeout or malformed response stays _uncertain_ and is quarantined, never re-sent. (2026-10-31)
- **gh CLI / Git Credential Manager** — gh accounts are imported only after explicit consent (`auth token --user <login>`); GCM is metadata-only, never `git credential fill`. Child processes get a minimal env, closed stdin, 64 KiB output and 20 s caps. (2026-10-31)
- **Credential namespaces** — PAT `github-<id>`, imported gh `github-gh-<id>`, device flow `github-device-<id>`; one GitHub user can have several distinct connections. (2026-10-31)
- **OpenQuota** (`fo0/OpenQuota`) informed the desktop/popup architecture; it was only read, never modified or bundled. (2026-10-31)

## User Preferences

- **Chat in German, direct, no filler**; generated files and commits in English (owner, 2026-11-01)
- **Simple subagent work may run at effort `high`** on the session's model instead of inheriting the session effort (owner, 2026-11-01)
- **Never reintroduce manual repository selection** — the owner asked three times before the picker went; repositories are automatic ([ADR-0003](docs/adr/0003-automatic-repositories.md)), UI rules in `agent_docs/ux_rules.md`; hiding a noisy repository ([ADR-0008](docs/adr/0008-hidden-repositories.md), 2026-11-03) and the per-account owner filter ([ADR-0010](docs/adr/0010-owner-filter.md), 2026-11-26) are the only narrowing the owner allows — never a picker or add (owner, 2026-11-01)
