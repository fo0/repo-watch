//! Unit tests of the native engine, by topic. Every name is a labelled fixture.

/// The automatic selection of each account's newest repositories.
mod auto_select;
/// Repositories opened from the panel search.
mod browse;
mod browser_permission;
/// Run cancellation: one POST, mapped refusals, no local status change.
mod cancel;
mod connect;
/// Favorites: their order and the repository a restored one brings back.
mod favorites;
/// The synthetic GitHub, vault and engine shared by the orchestration and connect tests.
mod harness;
/// Freshness and catalog completeness per account (`Snapshot.accountStates`).
mod health;
/// Repositories the user hid: the freed place, restarts, favorites and disconnects.
mod hidden;
/// The latest run of workflows the run history does not show.
mod last_run;
/// A cancelled access the vault would not give up.
mod leftover;
mod local_identity;
/// Runs reported as ended, once per run, whichever accounts see them.
mod notices;
/// The refresh and dispatch orchestration against a synthetic GitHub. No real account,
/// token or repository is involved; every name below is a labelled fixture.
mod orchestration;
/// The owners each account watches: the freed places, restarts, validation and disconnects.
mod owners;
/// The user's refresh interval: stored, validated, and followed by the catalog.
mod refresh_interval;
mod refresh_scope;
/// Re-runs under their known run ID: results, times and the kept history.
mod reruns;
/// Startup with an unreadable cache row: what stays, what is skipped and what is refused.
mod restore;
/// What failed is read again soon and reported until then, and nothing else is.
mod retry;
/// The order of the snapshots handed out (`Snapshot.revision`).
mod revision;
mod store;
mod workflow_files;
