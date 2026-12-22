use super::harness::*;
use crate::live::hidden::{hidden_too_many, hidden_unknown, MAX_HIDDEN_REPOS};
use crate::live::schedule::{METADATA_SECONDS, RETRY_SECONDS};
use crate::live::*;

/// `github-1:<number>` for each number.
fn ids(numbers: impl IntoIterator<Item = u64>) -> Vec<String> {
    numbers
        .into_iter()
        .map(|number| format!("github-1:{number}"))
        .collect()
}
fn hidden(number: u64) -> HiddenRepo {
    HiddenRepo {
        account_id: "github-1".into(),
        repo_id: format!("github-1:{number}"),
        owner: "fixture-owner".into(),
        name: format!("fixture-{number}"),
    }
}
/// Eleven repositories of github-1, the lower the number the newer its push; 1 has a run.
fn eleven() -> Harness {
    let mut remote = Remote::new();
    remote.repos.insert("github-1".into(), (1..=11).collect());
    for n in 1..=11 {
        remote
            .pushed
            .insert(n, format!("2026-10-{:02}T08:00:00Z", 30 - n));
    }
    remote.runs.insert(1, vec![run(1, 10, "completed")]);
    let mut h = Harness::new("hidden", remote, &["github-1"]);
    let first = ids(1..=10);
    h.load(&first.iter().map(String::as_str).collect::<Vec<_>>());
    h
}
fn selected(snapshot: &Snapshot) -> Vec<String> {
    selected_ids(snapshot)
        .into_iter()
        .map(String::from)
        .collect()
}

fn hide(h: &mut Harness, number: u64) -> Snapshot {
    let repo = format!("github-1:{number}");
    h.live
        .set_repo_hidden("github-1".into(), repo, true)
        .unwrap()
}

#[test]
fn hiding_frees_the_place_at_once_and_survives_a_restart() {
    let mut h = eleven();
    h.remote().requests.clear();
    let snapshot = h
        .live
        .set_repo_hidden("github-1".into(), "github-1:1".into(), true)
        .unwrap();
    assert!(h.remote().requests.is_empty(), "no network round trip");
    assert_eq!(snapshot.hidden_repos, vec![hidden(1)]);
    assert_eq!(selected(&snapshot), ids(2..=11), "11 moves up");
    assert!(!snapshot.runs.iter().any(|run| run.repo_id == "github-1:1"));
    // Hiding again changes nothing.
    let again = h
        .live
        .set_repo_hidden("github-1".into(), "github-1:1".into(), true)
        .unwrap();
    assert_eq!(again.hidden_repos, vec![hidden(1)]);

    let restarted = h.restart().snapshot();
    assert_eq!(restarted.hidden_repos, vec![hidden(1)]);
    assert_eq!(selected(&restarted), ids(2..=11));

    // The next refresh loads 11's initial history and leaves 1 alone, also after a
    // catalog listing.
    advance(METADATA_SECONDS);
    h.remote().requests.clear();
    let snapshot = h.live.refresh();
    assert_eq!(selected(&snapshot), ids(2..=11));
    assert_eq!(
        h.remote()
            .count("github-1", "/fixture-11/actions/runs?per_page=50"),
        1
    );
    assert_eq!(h.remote().count("github-1", "/fixture-1/"), 0);
}

#[test]
fn showing_again_restores_the_newest_and_a_missing_entry_is_no_error() {
    let mut h = eleven();
    h.live
        .set_repo_hidden("github-1".into(), "github-1:1".into(), true)
        .unwrap();
    let snapshot = h
        .live
        .set_repo_hidden("github-1".into(), "github-1:1".into(), false)
        .unwrap();
    assert!(snapshot.hidden_repos.is_empty());
    assert_eq!(selected(&snapshot), ids(1..=10));
    assert!(h.restart().snapshot().hidden_repos.is_empty());
    // Showing an entry that is gone succeeds and changes nothing.
    let unchanged = h
        .live
        .set_repo_hidden("github-1".into(), "github-1:404".into(), false)
        .unwrap();
    assert_eq!(selected(&unchanged), ids(1..=10));
}

#[test]
fn a_repository_that_moves_up_is_loaded_at_the_workers_next_tick() {
    let mut h = eleven();
    h.live.set_refresh_interval(1800).unwrap();
    assert_eq!(h.live.worker_wait(), 1800);
    assert!(unread_ids(&h.live.snapshot()).is_empty());
    let set_hidden = |h: &mut Harness, number: u64, hidden| {
        h.remote().requests.clear();
        let repo = format!("github-1:{number}");
        let snapshot = h
            .live
            .set_repo_hidden("github-1".into(), repo, hidden)
            .unwrap();
        assert!(h.remote().requests.is_empty(), "no network round trip");
        snapshot
    };
    // Hiding 1 brings up 11, which was never read; showing 1 again brings itself back.
    for (hidden, moved_up) in [(true, "github-1:11"), (false, "github-1:1")] {
        let snapshot = set_hidden(&mut h, 1, hidden);
        assert_eq!(unread_ids(&snapshot), [moved_up]);
        assert_eq!(h.live.worker_wait(), 0, "refresh at the next tick");
        let snapshot = h.live.refresh();
        assert!(unread_ids(&snapshot).is_empty());
        assert!(snapshot.workflows.iter().any(|w| w.repo_id == moved_up));
        assert_eq!(h.live.worker_wait(), 1800, "once");
    }
    assert!(h.live.snapshot().runs.iter().any(|run| run.id == 10));
    // Nothing moves up: nothing to load.
    set_hidden(&mut h, 11, true);
    assert_eq!(h.live.worker_wait(), 1800);
}

#[test]
fn a_repository_that_moved_up_stays_unread_until_github_answers_for_it() {
    let mut h = eleven();
    h.live.set_refresh_interval(1800).unwrap();
    h.remote().account_status.insert("github-1".into(), 502);
    h.live
        .set_repo_hidden("github-1".into(), "github-1:1".into(), true)
        .unwrap();
    let snapshot = h.live.refresh();
    assert!(snapshot.stale);
    assert_eq!(unread_ids(&snapshot), ["github-1:11"]);
    assert_eq!(h.live.worker_wait(), RETRY_SECONDS);
    assert_eq!(unread_ids(&h.restart().snapshot()), ["github-1:11"]);
    // The network is back, but GitHub still fails for its workflows: the runs load.
    h.remote().account_status.clear();
    h.remote().workflows_status.insert(11, 502);
    advance(10);
    let snapshot = h.live.refresh_now();
    assert!(snapshot.stale);
    assert_eq!(unread_ids(&snapshot), ["github-1:11"]);
    assert_eq!(h.live.worker_wait(), RETRY_SECONDS);
    // The runs alone make neither the repository read nor its account current.
    advance(RETRY_SECONDS / 2);
    let snapshot = h.live.refresh_now();
    assert!(snapshot.stale);
    assert_eq!(unread_ids(&snapshot), ["github-1:11"]);
    assert_eq!(h.live.worker_wait(), RETRY_SECONDS);
    h.remote().workflows_status.clear();
    advance(RETRY_SECONDS);
    assert!(unread_ids(&h.live.refresh()).is_empty());
    assert_eq!(h.live.worker_wait(), 1800);
}

#[test]
fn a_repository_whose_runs_fail_stays_unread_until_they_are_read() {
    let mut h = eleven();
    h.live.set_refresh_interval(1800).unwrap();
    h.remote().runs_status.insert(11, 502);
    h.live
        .set_repo_hidden("github-1".into(), "github-1:1".into(), true)
        .unwrap();
    let snapshot = h.live.refresh();
    let loaded = |w: &Workflow| w.repo_id == "github-1:11";
    assert!(snapshot.workflows.iter().any(loaded));
    // Not „Noch keine Runs“ yet, also after a restart.
    assert_eq!(unread_ids(&snapshot), ["github-1:11"]);
    assert_eq!(unread_ids(&h.restart().snapshot()), ["github-1:11"]);
    assert_eq!(h.live.worker_wait(), RETRY_SECONDS);
    h.remote().runs_status.clear();
    h.remote().requests.clear();
    advance(RETRY_SECONDS);
    let snapshot = h.live.refresh();
    assert!(!snapshot.stale, "{:?}", snapshot.message);
    assert!(unread_ids(&snapshot).is_empty());
    assert_eq!(h.remote().count("github-1", "/fixture-11/branches"), 0);
    assert_eq!(h.live.worker_wait(), 1800);
}

#[test]
fn a_moved_up_repository_is_retried_soon_only_for_what_may_pass() {
    let mut h = eleven();
    h.live.set_refresh_interval(1800).unwrap();
    // Its workflow listing never fits the page budget, its runs fail for now.
    h.remote().endless_workflows = true;
    h.remote().runs_status.insert(11, 502);
    h.live
        .set_repo_hidden("github-1".into(), "github-1:1".into(), true)
        .unwrap();
    assert!(h.live.refresh().stale);
    assert_eq!(h.live.worker_wait(), RETRY_SECONDS);
    h.remote().runs_status.clear();
    advance(RETRY_SECONDS);
    let snapshot = h.live.refresh();
    assert_eq!(unread_ids(&snapshot), ["github-1:11"]);
    assert_eq!(h.live.worker_wait(), 1800, "no request can bring the rest");
}

#[test]
fn a_repository_without_access_stays_marked_as_never_read() {
    let mut h = eleven();
    h.live.data.repos[10].permission = Permission::Denied;
    let snapshot = h
        .live
        .set_repo_hidden("github-1".into(), "github-1:1".into(), true)
        .unwrap();
    assert_eq!(selected(&snapshot), ids(2..=11));
    // Without the mark its row would claim that it has no workflows and no runs.
    assert_eq!(snapshot.repos[10].permission, Permission::Denied);
    assert_eq!(unread_ids(&snapshot), ["github-1:11"]);
}

#[test]
fn a_repository_denied_before_its_first_read_loads_once_access_returns() {
    let mut h = eleven();
    h.remote().workflows_status.insert(11, 404);
    let snapshot = hide(&mut h, 1);
    assert_eq!(unread_ids(&snapshot), ["github-1:11"]);
    let snapshot = h.live.refresh();
    assert_eq!(snapshot.repos[10].permission, Permission::Denied);
    assert_eq!(unread_ids(&snapshot), ["github-1:11"]);
    // Another change of the selection meanwhile, or a restart, does not make it read.
    assert_eq!(selected(&hide(&mut h, 2)), ids(3..=11));
    assert_eq!(unread_ids(&h.restart().snapshot()), ["github-1:11"]);
    // The next listing grants access again, but GitHub fails for the repository.
    h.remote().workflows_status.insert(11, 502);
    h.remote().runs_status.insert(11, 502);
    let mut restarted = h.restart();
    advance(METADATA_SECONDS);
    for live in [&mut h.live, &mut restarted] {
        let snapshot = live.refresh();
        assert_eq!(snapshot.repos[10].permission, Permission::Write);
        assert_eq!(unread_ids(&snapshot), ["github-1:11"]);
    }
    h.remote().workflows_status.clear();
    h.remote().runs_status.clear();
    assert!(unread_ids(&h.live.refresh_now()).is_empty());
    // Denied after that, it is known: nothing has to load once access returns.
    h.remote().runs_status.insert(11, 403);
    assert_eq!(
        h.live.refresh_now().repos[10].permission,
        Permission::Denied
    );
    h.remote().runs_status.insert(11, 502);
    advance(METADATA_SECONDS);
    let snapshot = h.live.refresh();
    assert_eq!(snapshot.repos[10].permission, Permission::Write);
    assert!(unread_ids(&snapshot).is_empty());
}

#[test]
fn only_a_known_repository_of_a_connected_account_can_be_hidden() {
    let mut h = eleven();
    for (account, repo) in [
        ("github-1", "github-1:404"),
        ("github-2", "github-1:1"),
        ("", "github-1:1"),
        ("github-1", "github-1:\n1"),
        ("github-1", &"x".repeat(201)),
    ] {
        assert_eq!(
            h.live.set_repo_hidden(account.into(), repo.into(), true),
            Err(hidden_unknown().into())
        );
    }
    assert!(h.live.snapshot().hidden_repos.is_empty());
    // The list is bounded.
    h.live.hidden = (100..100 + MAX_HIDDEN_REPOS as u64).map(hidden).collect();
    assert_eq!(
        h.live
            .set_repo_hidden("github-1".into(), "github-1:1".into(), true),
        Err(hidden_too_many().into())
    );
}

#[test]
fn a_favorite_keeps_its_hidden_repository_polled() {
    let mut h = eleven();
    h.live.data.pins.push(Pin {
        id: "pin-1".into(),
        label: "Fixture".into(),
        account_id: "github-1".into(),
        repo_id: "github-1:1".into(),
        workflow_id: 9,
        git_ref: "main".into(),
        inputs: Inputs::new(),
        quick_start: false,
    });
    let snapshot = h
        .live
        .set_repo_hidden("github-1".into(), "github-1:1".into(), true)
        .unwrap();
    let mut expected = ids([1]);
    expected.extend(ids(2..=11));
    assert_eq!(selected(&snapshot), expected);
    assert!(snapshot.runs.iter().any(|run| run.id == 10));
    assert_eq!(snapshot.hidden_repos, vec![hidden(1)]);
}

#[test]
fn disconnecting_an_account_drops_its_hidden_repositories() {
    let mut h = eleven();
    h.live
        .set_repo_hidden("github-1".into(), "github-1:1".into(), true)
        .unwrap();
    // Another preference in the same row stays.
    h.live.set_refresh_interval(300).unwrap();
    assert!(h
        .live
        .disconnect("github-1")
        .unwrap()
        .hidden_repos
        .is_empty());
    assert!(h
        .live
        .cache
        .load_app_settings()
        .unwrap()
        .hidden_repos
        .is_empty());
    let restarted = h.restart();
    assert!(restarted.snapshot().hidden_repos.is_empty());
    assert_eq!(restarted.refresh_interval(), 300);
}

#[test]
fn hiding_drops_only_its_own_search_hold() {
    let mut h = eleven();
    // 11 was opened from the search; hiding it ends that hold.
    h.live.open_repository("github-1:11".into()).unwrap();
    let snapshot = h
        .live
        .set_repo_hidden("github-1".into(), "github-1:11".into(), true)
        .unwrap();
    assert_eq!(selected(&snapshot), ids(1..=10));
    // A hidden repository opened from the search stays open while another one is hidden.
    h.live.open_repository("github-1:11".into()).unwrap();
    let snapshot = h
        .live
        .set_repo_hidden("github-1".into(), "github-1:2".into(), true)
        .unwrap();
    let mut expected = ids([1]);
    expected.extend(ids(3..=11));
    assert_eq!(selected(&snapshot), expected);
    assert!(h.live.browsed.contains("github-1:11"));
}
