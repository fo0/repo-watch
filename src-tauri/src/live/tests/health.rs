use super::harness::*;
use crate::live::*;

fn state<'a>(snapshot: &'a Snapshot, account: &str) -> &'a AccountState {
    snapshot
        .account_states
        .iter()
        .find(|state| state.account_id == account)
        .unwrap_or_else(|| panic!("no state for {account}"))
}

#[test]
fn a_failing_account_is_stale_alone_and_the_healthy_one_still_starts() {
    let mut remote = Remote::new();
    remote.account_status.insert("github-2".into(), 401);
    remote.account_status.insert("github-3".into(), 502);
    remote.dispatches.push_back(confirmation(1, 77));
    let mut h = Harness::new("health", remote, &["github-1", "github-2", "github-3"]);
    h.load(&["github-1:1"]);
    let snapshot = h.live.snapshot();
    // The summary still names the worst account, as before per-account states existed.
    assert!(snapshot.stale);
    assert_eq!(snapshot.connectivity, Connectivity::Forbidden);
    assert_eq!(
        snapshot
            .account_states
            .iter()
            .map(|state| state.account_id.as_str())
            .collect::<Vec<_>>(),
        ["github-1", "github-2", "github-3"],
        "one entry per account, in account order"
    );
    let healthy = state(&snapshot, "github-1");
    assert!(!healthy.stale);
    assert_eq!(healthy.connectivity, Connectivity::Online);
    let revoked = state(&snapshot, "github-2");
    assert!(revoked.stale);
    assert_eq!(revoked.connectivity, Connectivity::Forbidden);
    let failing = state(&snapshot, "github-3");
    assert!(failing.stale);
    assert_eq!(failing.connectivity, Connectivity::Offline);
    // Only the healthy account has refreshed without a failure so far.
    assert!(healthy.updated_at.is_some());
    assert_eq!(revoked.updated_at, None);
    assert_eq!(failing.updated_at, None);
    let outcome = h.live.dispatch(request("start-1", "main"));
    assert_eq!(
        outcome.state,
        DispatchState::Accepted,
        "{}",
        outcome.message
    );
}

#[test]
fn a_failing_repository_marks_only_its_account_stale_and_refuses_its_starts() {
    let mut remote = Remote::new();
    remote.repos.insert("github-2".into(), vec![2]);
    remote.runs_status.insert(1, 502);
    let mut h = Harness::new("health-repo", remote, &["github-1", "github-2"]);
    h.load(&["github-1:1", "github-2:2"]);
    let snapshot = h.live.snapshot();
    assert!(state(&snapshot, "github-1").stale);
    assert_eq!(
        state(&snapshot, "github-1").connectivity,
        Connectivity::Offline
    );
    assert!(!state(&snapshot, "github-2").stale);
    h.remote().requests.clear();
    let outcome = h.live.dispatch(request("start-1", "main"));
    assert_eq!(outcome.state, DispatchState::Rejected);
    assert_eq!(outcome.message, "Klicke zuerst auf Aktualisieren.");
    assert!(h.remote().requests.is_empty());
    // The repository answers again: the next refresh makes its account current.
    h.remote().runs_status.clear();
    let snapshot = h.live.refresh_now();
    assert!(!snapshot.stale, "{:?}", snapshot.message);
    assert!(snapshot.account_states.iter().all(|state| !state.stale));
}

#[test]
fn every_cached_account_is_stale_until_its_first_refresh() {
    let mut h = Harness::new("health-restart", Remote::new(), &["github-1"]);
    h.load(&["github-1:1"]);
    assert!(!state(&h.live.snapshot(), "github-1").stale);
    let refreshed_at = state(&h.live.snapshot(), "github-1").updated_at.clone();
    assert!(refreshed_at.is_some());
    let mut restarted = h.restart();
    let cached = restarted.snapshot();
    assert!(cached.stale);
    assert!(state(&cached, "github-1").stale);
    // Until then it shows when the cached data was read.
    assert_eq!(state(&cached, "github-1").updated_at, refreshed_at);
    assert_eq!(
        state(&cached, "github-1").connectivity,
        Connectivity::Offline
    );
    let outcome = restarted.dispatch(request("start-1", "main"));
    assert_eq!(outcome.message, "Klicke zuerst auf Aktualisieren.");
    let fresh = restarted.refresh();
    assert!(!state(&fresh, "github-1").stale);
    // The states are never written to the cache: they describe this session's refreshes.
    let row = Cache::open(&h.path)
        .unwrap()
        .load_snapshot("github-1")
        .unwrap()
        .unwrap();
    assert!(row.account_states.is_empty());
}

#[test]
fn a_cut_off_repository_listing_is_reported_for_its_account_only() {
    let mut remote = Remote::new();
    remote.repos.insert("github-2".into(), vec![2]);
    remote.endless_repos.insert("github-1".into());
    let mut h = Harness::new("health-cut", remote, &["github-1", "github-2"]);
    h.load(&["github-1:1", "github-2:2"]);
    let snapshot = h.live.snapshot();
    // A cut-off listing is not a failure: the account stays current and may start.
    assert!(!snapshot.stale, "{:?}", snapshot.message);
    assert!(state(&snapshot, "github-1").repos_truncated);
    assert!(!state(&snapshot, "github-1").stale);
    assert!(!state(&snapshot, "github-2").repos_truncated);
    // A failed listing keeps the last answer; a complete one clears the mark.
    h.remote().account_status.insert("github-1".into(), 502);
    advance(60);
    let read_at = state(&snapshot, "github-1").updated_at.clone();
    let failing = h.live.refresh();
    assert!(state(&failing, "github-1").stale);
    assert!(state(&failing, "github-1").repos_truncated);
    // A failing account keeps the time of its last good refresh.
    assert_eq!(state(&failing, "github-1").updated_at, read_at);
    h.remote().account_status.clear();
    h.remote().endless_repos.clear();
    advance(60);
    let complete = h.live.refresh();
    assert!(!state(&complete, "github-1").stale);
    assert!(!state(&complete, "github-1").repos_truncated);
}

#[test]
fn a_disconnected_account_leaves_no_state_behind() {
    let mut remote = Remote::new();
    remote.endless_repos.insert("github-1".into());
    let mut h = Harness::new("health-gone", remote, &["github-1"]);
    h.load(&["github-1:1"]);
    assert!(state(&h.live.snapshot(), "github-1").repos_truncated);
    let snapshot = h.live.disconnect("github-1").unwrap();
    assert!(snapshot.account_states.is_empty());
    assert!(!h.live.health.stale("github-1"));
}
