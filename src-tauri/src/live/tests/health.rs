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

/// github-1 lists three repositories, idle within a 30-minute interval once loaded; the runs
/// of the first `failing` ones answer 502.
fn failing_repositories(name: &str, failing: u64) -> Harness {
    let mut remote = Remote::new();
    remote.repos.insert("github-1".into(), vec![1, 2, 3]);
    for number in 1..=failing {
        remote.runs_status.insert(number, 502);
    }
    let mut h = Harness::new(name, remote, &["github-1"]);
    h.live.set_refresh_interval(1800).unwrap();
    h.load(&["github-1:1", "github-1:2", "github-1:3"]);
    h.remote().requests.clear();
    h
}
fn hide(h: &mut Harness, number: u64) -> Snapshot {
    let repo = format!("github-1:{number}");
    h.live
        .set_repo_hidden("github-1".into(), repo, true)
        .unwrap()
}

#[test]
fn a_failing_repository_that_is_hidden_no_longer_keeps_its_account_stale() {
    let mut h = failing_repositories("health-hidden", 2);
    let failing = h.live.snapshot();
    assert!(state(&failing, "github-1").stale);
    assert_eq!(state(&failing, "github-1").updated_at, None);
    // The other failing one still does.
    let snapshot = hide(&mut h, 1);
    assert!(state(&snapshot, "github-1").stale);
    assert_eq!(
        snapshot.message.as_deref(),
        Some("Letzter Stand · GitHub-Fehler 502 bei fixture-owner/fixture-2.")
    );
    let snapshot = hide(&mut h, 2);
    assert!(h.remote().requests.is_empty(), "no refresh needed");
    assert!(!snapshot.stale);
    assert_eq!(snapshot.connectivity, Connectivity::Online);
    assert_eq!(snapshot.message, None);
    // Current as of the refresh that read the others.
    assert!(state(&snapshot, "github-1").updated_at.is_some());
    assert_eq!(h.live.worker_wait(), 1800);
    h.remote().dispatches.push_back(confirmation(3, 77));
    let start = DispatchRequest {
        repo_id: "github-1:3".into(),
        ..request("start-1", "main")
    };
    let outcome = h.live.dispatch(start);
    assert_eq!(
        outcome.state,
        DispatchState::Accepted,
        "{}",
        outcome.message
    );
}

#[test]
fn hiding_a_repository_never_makes_an_unchecked_or_revoked_account_current() {
    let mut h = failing_repositories("health-hidden-revoked", 0);
    let mut restarted = h.restart();
    let snapshot = restarted
        .set_repo_hidden("github-1".into(), "github-1:1".into(), true)
        .unwrap();
    assert!(state(&snapshot, "github-1").stale, "not checked yet");
    assert_eq!(snapshot.message.as_deref(), Some(unchecked_notice()));
    // Refused on the runs of one repository, which concerns the whole account.
    h.remote().account_status.insert("github-1".into(), 401);
    h.live.refresh_now();
    let snapshot = hide(&mut h, 1);
    assert_eq!(
        state(&snapshot, "github-1").connectivity,
        Connectivity::Forbidden
    );
}

#[test]
fn a_failing_repository_github_then_denies_no_longer_keeps_its_account_stale() {
    // Denied on a later refresh, or on the runs right after its workflows failed.
    for later in [true, false] {
        let mut h = failing_repositories("health-denied", u64::from(later));
        if later {
            advance(60);
        } else {
            h.remote().workflows_status.insert(1, 502);
            advance(600);
        }
        h.remote().runs_status.insert(1, 404);
        h.live.poll_at.remove("github-1:1");
        let snapshot = h.live.refresh();
        assert_eq!(snapshot.repos[0].permission, Permission::Denied);
        assert!(!snapshot.stale, "{:?}", snapshot.message);
        assert_eq!(snapshot.connectivity, Connectivity::Online);
        assert!(state(&snapshot, "github-1").updated_at.is_some());
        assert!(snapshot
            .message
            .is_some_and(|message| message.starts_with("Kein Zugriff auf Workflows")));
        assert_eq!(h.live.worker_wait(), 1800);
    }
}

#[test]
fn a_failing_listing_keeps_its_account_stale_until_it_is_read_or_hidden() {
    let mut h = failing_repositories("health-listing", 0);
    // An open run elsewhere in the account: GitHub answers for it every 15 seconds.
    h.remote().runs.insert(2, vec![run(2, 30, "in_progress")]);
    h.remote().workflows_status.insert(1, 502);
    advance(600);
    h.live.refresh_now();
    for _ in 0..10 {
        advance(15);
        h.remote().requests.clear();
        let snapshot = h.live.refresh();
        assert!(h.remote().count("github-1", "/fixture-2/actions/runs") > 0);
        assert!(state(&snapshot, "github-1").stale);
        assert_eq!(
            snapshot.message.as_deref(),
            Some("Letzter Stand · GitHub-Fehler 502 bei fixture-owner/fixture-1.")
        );
    }
    // Read again a minute after each failure, or at once with F5.
    h.remote().workflows_status.clear();
    let snapshot = h.live.refresh_now();
    assert!(!snapshot.stale, "{:?}", snapshot.message);

    h.remote().workflows_status.insert(1, 502);
    advance(600);
    assert!(h.live.refresh().stale);
    assert!(!hide(&mut h, 1).stale);
    advance(15);
    assert!(!h.live.refresh().stale);
}

/// github-1 has an open run, so it is polled every 15 seconds; github-2 is idle within a
/// 30-minute interval.
fn one_busy_one_idle(name: &str) -> Harness {
    let mut remote = Remote::new();
    remote.repos.insert("github-2".into(), vec![2]);
    remote.runs.insert(1, vec![run(1, 30, "in_progress")]);
    let mut h = Harness::new(name, remote, &["github-1", "github-2"]);
    h.live.set_refresh_interval(1800).unwrap();
    h.load(&["github-1:1", "github-2:2"]);
    h
}

#[test]
fn an_account_a_refresh_sends_nothing_for_keeps_its_time() {
    let mut h = one_busy_one_idle("health-idle");
    let first = h.live.snapshot();
    let read_at = state(&first, "github-2").updated_at.clone();
    assert!(read_at.is_some());
    h.remote().requests.clear();
    advance(15);
    let later = h.live.refresh();
    assert_eq!(h.remote().count("github-2", "/"), 0);
    assert!(!later.stale, "{:?}", later.message);
    assert_eq!(state(&later, "github-2").updated_at, read_at);
    assert!(state(&later, "github-1").updated_at > state(&first, "github-1").updated_at);
    // The summary claims no more than the account read longest ago.
    assert_eq!(Some(&later.updated_at), read_at.as_ref());
    // github-1 fails, which rewrites every cached row: each keeps its own account's time.
    h.remote().account_status.insert("github-1".into(), 502);
    advance(15);
    assert!(h.live.refresh().stale);
    let restarted = h.restart().snapshot();
    for id in ["github-1", "github-2"] {
        assert_eq!(
            state(&restarted, id).updated_at,
            state(&later, id).updated_at
        );
    }
}

#[test]
fn an_offline_account_stays_offline_until_its_listing_succeeds() {
    let mut h = one_busy_one_idle("health-offline");
    // F5 polls both; then GitHub fails for github-2 once its catalog is due.
    advance(1790);
    h.live.refresh_now();
    h.remote().account_status.insert("github-2".into(), 502);
    advance(10);
    let failed = h.live.refresh();
    assert_eq!(
        failed.message.as_deref(),
        Some("Letzter Stand · GitHub-Fehler 502 bei fixture-github-2.")
    );
    let mut silent = 0;
    for _ in 0..5 {
        h.remote().requests.clear();
        advance(15);
        let snapshot = h.live.refresh();
        silent += usize::from(h.remote().count("github-2", "/") == 0);
        assert_eq!(
            state(&snapshot, "github-2").connectivity,
            Connectivity::Offline
        );
        assert!(!state(&snapshot, "github-1").stale);
        // The summary stays with the account states.
        assert!(snapshot.stale);
        assert_eq!(snapshot.connectivity, Connectivity::Offline);
        assert_eq!(snapshot.message, failed.message);
    }
    assert!(silent > 0, "some refreshes send nothing for it");
    // Runs GitHub answers before the listing is tried again do not end it.
    h.remote().account_status.clear();
    h.remote().requests.clear();
    h.live.poll_at.remove("github-2:2");
    advance(15);
    let snapshot = h.live.refresh();
    assert!(h.remote().count("github-2", "/actions/runs") > 0);
    assert_eq!(h.remote().count("github-2", "/user/repos"), 0);
    assert!(state(&snapshot, "github-2").stale);
    assert_eq!(snapshot.message, failed.message);
    advance(45);
    let snapshot = h.live.refresh();
    assert!(!snapshot.stale, "{:?}", snapshot.message);
    assert_eq!(snapshot.message, None);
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

#[test]
fn disconnecting_a_failing_account_takes_its_warning_along() {
    let mut remote = Remote::new();
    remote.repos.insert("github-2".into(), vec![2]);
    remote.repos.insert("github-3".into(), vec![3]);
    let accounts = ["github-1", "github-2", "github-3"];
    let mut h = Harness::new("health-disconnect", remote, &accounts);
    h.load(&["github-1:1", "github-2:2", "github-3:3"]);
    h.remote().account_status.insert("github-2".into(), 401);
    h.remote().account_status.insert("github-3".into(), 502);
    advance(60);
    let snapshot = h.live.refresh();
    assert_eq!(snapshot.connectivity, Connectivity::Forbidden);
    assert_eq!(
        snapshot.message.as_deref(),
        Some("Letzter Stand · Zugang von fixture-github-2 abgelaufen oder widerrufen – verbinde das Konto neu. (+1 weitere)")
    );
    // The summary now stands for the remaining accounts only.
    h.remote().requests.clear();
    let snapshot = h.live.disconnect("github-2").unwrap();
    assert!(snapshot.stale);
    assert_eq!(snapshot.connectivity, Connectivity::Offline);
    assert_eq!(
        snapshot.message.as_deref(),
        Some("Letzter Stand · GitHub-Fehler 502 bei fixture-github-3.")
    );
    let snapshot = h.live.disconnect("github-3").unwrap();
    assert!(!snapshot.stale);
    assert_eq!(snapshot.connectivity, Connectivity::Online);
    assert_eq!(snapshot.message, None);
    assert!(h.remote().requests.is_empty(), "no refresh needed");
    // The last account leaves the invitation to connect one.
    h.remote().account_status.insert("github-1".into(), 401);
    advance(60);
    assert!(h.live.refresh().stale);
    let snapshot = h.live.disconnect("github-1").unwrap();
    assert!(!snapshot.stale);
    assert_eq!(snapshot.connectivity, Connectivity::Online);
    assert_eq!(snapshot.message, empty_snapshot().message);
}
