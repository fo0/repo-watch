//! What failed is read again soon and reported until then, and nothing else is.
use super::harness::*;
use crate::live::schedule::RETRY_SECONDS;

/// github-1 lists `count` repositories, idle within a 30-minute interval once loaded.
fn loaded(name: &str, count: u64) -> Harness {
    let mut remote = Remote::new();
    remote
        .repos
        .insert("github-1".into(), (1..=count).collect());
    let mut h = Harness::new(name, remote, &["github-1"]);
    h.live.set_refresh_interval(1800).unwrap();
    h.live.refresh();
    h
}

#[test]
fn a_failed_listing_keeps_its_account_stale_until_one_succeeds() {
    let mut h = loaded("retry-listing", 2);
    // An open run: GitHub answers for it every 15 seconds, whatever the listing does.
    h.remote().runs.insert(1, vec![run(1, 30, "in_progress")]);
    h.remote().listing_status.insert("github-1".into(), 502);
    advance(1800);
    for _ in 0..10 {
        h.remote().requests.clear();
        let snapshot = h.live.refresh();
        assert!(h.remote().count("github-1", "/fixture-1/actions/runs") > 0);
        assert!(snapshot.runs.iter().any(|run| run.id == 30));
        assert!(snapshot.account_states[0].stale);
        assert_eq!(
            snapshot.message.as_deref(),
            Some("Letzter Stand · GitHub-Fehler 502 bei fixture-github-1.")
        );
        assert_eq!(h.live.worker_wait(), 15);
        advance(15);
    }
    // F5 tries it at once, and an idle repository is read although it fails again.
    h.live.refresh();
    h.remote().requests.clear();
    assert!(h.live.refresh_now().stale);
    assert_eq!(h.remote().count("github-1", "/user/repos"), 1);
    assert!(h.remote().count("github-1", "/fixture-2/actions/runs") > 0);
    h.remote().listing_status.clear();
    let snapshot = h.live.refresh_now();
    assert!(!snapshot.stale, "{:?}", snapshot.message);
    // Read: it follows the interval again, also for F5.
    h.remote().requests.clear();
    advance(RETRY_SECONDS);
    h.live.refresh_now();
    assert_eq!(h.remote().count("github-1", "/user/repos"), 0);
}

#[test]
fn an_outage_names_its_account_once_and_not_each_of_its_repositories() {
    let mut h = loaded("retry-outage", 3);
    h.remote().account_status.insert("github-1".into(), 502);
    advance(1800);
    let once = "Letzter Stand · GitHub-Fehler 502 bei fixture-github-1.";
    for _ in 0..2 {
        assert_eq!(h.live.refresh_now().message.as_deref(), Some(once));
    }
    // The listing is back, two repositories are not.
    h.remote().account_status.clear();
    h.remote().runs_status.extend([(2, 502), (3, 502)]);
    let message = h.live.refresh_now().message.unwrap();
    assert!(message.contains("fixture-2") && message.ends_with("(+1 weitere)"));
}
