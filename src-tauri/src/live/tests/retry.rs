//! What failed is read again soon and reported until then, and nothing else is.
use super::harness::*;
use crate::live::schedule::{METADATA_SECONDS, RETRY_SECONDS};
use crate::live::*;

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

#[test]
fn a_network_lost_between_two_reads_ends_the_pass_after_one_request_of_a_kind() {
    let mut h = loaded("retry-network-lost", 5);
    h.remote().account_status.insert("github-1".into(), 0);
    // First only the runs are due, then the listing, the metadata and the runs.
    for (seconds, requests) in [(30, 1), (METADATA_SECONDS, 2), (1800, 2)] {
        advance(seconds);
        h.remote().requests.clear();
        assert!(h.live.refresh_now().stale);
        assert_eq!(h.remote().requests.len(), requests, "after {seconds} s");
    }
    h.remote().account_status.clear();
    advance(RETRY_SECONDS);
    assert!(!h.live.refresh().stale);
}

#[test]
fn a_request_that_never_gets_an_answer_keeps_no_other_repository_from_being_read() {
    type Breakage = fn(&mut Remote);
    let breakages: [(&str, Breakage); 3] = [
        ("listing", |remote| {
            remote.listing_status.insert("github-1".into(), 0);
        }),
        ("metadata", |remote| {
            remote.workflows_status.insert(1, 0);
        }),
        ("runs", |remote| {
            remote.runs_status.insert(1, 0);
        }),
    ];
    for (name, breakage) in breakages {
        let mut h = loaded(&format!("retry-silent-{name}"), 4);
        breakage(&mut h.remote());
        advance(1800);
        h.live.refresh();
        h.remote().runs.insert(3, vec![run(3, 30, "in_progress")]);
        h.remote().requests.clear();
        // The first pass may end early; the next one reads the others first.
        for _ in 0..2 {
            advance(1800);
            assert!(h.live.refresh().stale, "{name}");
        }
        let shown = h.live.snapshot().runs.iter().any(|run| run.id == 30);
        assert!(shown, "{name}");
        for repo in 2..=4 {
            let runs = format!("/fixture-{repo}/actions/runs");
            assert!(h.remote().count("github-1", &runs) > 0, "{name} {repo}");
            // Without a listing the workflows wait: every start of the account does.
            let workflows = format!("/fixture-{repo}/actions/workflows");
            let read = h.remote().count("github-1", &workflows) > 0;
            assert_eq!(read, name != "listing", "{name} {repo}");
        }
    }
}

#[test]
fn a_repository_that_answers_again_is_read_although_another_one_never_does() {
    let mut h = loaded("retry-silent-two", 3);
    h.remote().runs_status.extend([(1, 0), (2, 0)]);
    for _ in 0..3 {
        advance(1800);
        h.live.refresh();
    }
    h.remote().runs_status.remove(&2);
    h.remote().runs.insert(2, vec![run(2, 30, "completed")]);
    for _ in 0..2 {
        advance(1800);
        h.live.refresh();
    }
    assert!(h.live.snapshot().runs.iter().any(|run| run.id == 30));
}

#[test]
fn a_clock_set_back_puts_no_repository_that_never_answers_first() {
    type Silent = fn(&mut Remote) -> &mut BTreeMap<u64, u16>;
    let reads: [(&str, Silent); 2] = [
        ("runs", |remote| &mut remote.runs_status),
        ("workflows", |remote| &mut remote.workflows_status),
    ];
    // Whichever of the two fails first on the new time, the other one is back.
    for (read, silent) in reads {
        for back in [1, 2] {
            let mut h = loaded(&format!("retry-clock-{read}-{back}"), 3);
            silent(&mut h.remote()).extend([(1, 0), (2, 0)]);
            for _ in 0..4 {
                advance(1800);
                h.live.refresh();
            }
            rewind(5 * 1800);
            h.live.refresh();
            silent(&mut h.remote()).remove(&back);
            h.remote().requests.clear();
            for _ in 0..2 {
                advance(RETRY_SECONDS);
                h.live.refresh_now();
            }
            let path = format!("/fixture-{back}/actions/{read}");
            assert!(h.remote().count("github-1", &path) > 0, "{path}");
        }
    }
}

#[test]
fn runs_that_could_not_be_read_stay_due_when_the_interval_grows() {
    let mut h = loaded("retry-interval", 2);
    h.live.set_refresh_interval(60).unwrap();
    h.remote().runs_status.insert(2, 502);
    advance(60);
    assert!(h.live.refresh().stale);
    h.live.set_refresh_interval(1800).unwrap();
    advance(RETRY_SECONDS);
    assert!(h.live.refresh().stale);
    h.remote().runs_status.clear();
    h.remote().requests.clear();
    advance(RETRY_SECONDS);
    assert!(!h.live.refresh().stale);
    assert!(h.remote().count("github-1", "/fixture-2/actions/runs") > 0);
}

fn hide(live: &mut LiveStore<Fake>, number: u64) -> Snapshot {
    let repo = format!("github-1:{number}");
    live.set_repo_hidden("github-1".into(), repo, true).unwrap()
}

#[test]
fn hiding_a_repository_hides_no_failure_of_its_whole_account() {
    // Met while reading the runs, also of a repository whose workflows failed on their own.
    for (status, workflows, message) in [
        (0, None, "GitHub nicht erreichbar"),
        (429, None, "GitHub-Limit erreicht"),
        (429, Some(502), "GitHub-Limit erreicht"),
    ] {
        let mut h = loaded("retry-account-wide", 3);
        h.remote().runs_status.insert(3, status);
        if let Some(status) = workflows {
            h.remote().workflows_status.insert(3, status);
            advance(METADATA_SECONDS);
        }
        let failing = h.live.refresh_now();
        assert!(failing.stale);
        let snapshot = hide(&mut h.live, 3);
        assert!(snapshot.account_states[0].stale);
        assert_eq!(snapshot.message, failing.message);
        assert!(snapshot.message.is_some_and(|text| text.contains(message)));
        // Nothing of the hidden repository is tried again: the listing settles the account
        // within a minute, and the idle repositories keep their interval.
        assert_eq!(h.live.worker_wait(), RETRY_SECONDS);
        h.remote().requests.clear();
        advance(RETRY_SECONDS);
        let snapshot = h.live.refresh();
        assert!(!snapshot.stale, "{:?}", snapshot.message);
        assert_eq!(h.remote().count("github-1", "/user/repos"), 1);
        assert_eq!(h.remote().requests.len(), 1);
        assert_eq!(h.live.worker_wait(), 1800);
    }
}

#[test]
fn an_account_github_never_answered_is_read_soon_once_its_failing_repositories_are_hidden() {
    let h = loaded("retry-unanswered", 2);
    // After a restart the access is refused; then the clock goes back, which ends the hold
    // but not the hour-long wait of the listing, and GitHub fails for each repository.
    let mut live = h.restart();
    live.set_refresh_interval(3600).unwrap();
    h.remote().account_status.insert("github-1".into(), 401);
    live.refresh();
    h.remote().account_status.insert("github-1".into(), 502);
    rewind(1000);
    h.remote().requests.clear();
    assert!(live.refresh().stale);
    assert_eq!(h.remote().count("github-1", "/user/repos"), 0);
    hide(&mut live, 1);
    let snapshot = hide(&mut live, 2);
    assert!(snapshot.account_states[0].stale);
    assert_eq!(snapshot.message.as_deref(), Some(unchecked_notice()));
    assert_eq!(live.worker_wait(), RETRY_SECONDS);
    h.remote().account_status.clear();
    advance(RETRY_SECONDS);
    let snapshot = live.refresh();
    assert!(!snapshot.stale, "{:?}", snapshot.message);
    assert_eq!(live.worker_wait(), 3600);
}

#[test]
fn an_unread_workflow_file_is_read_again_within_a_minute_and_nothing_else_is() {
    let mut h = loaded("retry-file", 3);
    assert_eq!(h.live.worker_wait(), 1800);
    // The file of the first repository fails, whose metadata alone is due.
    h.remote().file_status.insert("build.yml", 500);
    h.live.schedule.metadata_now("github-1:1");
    let read = |h: &mut Harness, refresh: fn(&mut LiveStore<Fake>) -> Snapshot| {
        h.remote().requests.clear();
        let snapshot = refresh(&mut h.live);
        assert!(!snapshot.stale, "{:?}", snapshot.message);
        let remote = h.remote();
        for number in [2, 3] {
            let file = format!("/fixture-{number}/contents/");
            assert_eq!(remote.count("github-1", &file), 0);
        }
        remote.count("github-1", "/fixture-1/contents/")
    };
    assert_eq!(read(&mut h, LiveStore::refresh), 1);
    // However long it fails, the idle repositories and the listing keep their interval.
    for _ in 0..3 {
        assert_eq!(h.live.worker_wait(), RETRY_SECONDS);
        advance(RETRY_SECONDS);
        assert_eq!(read(&mut h, LiveStore::refresh), 1);
        for idle in [
            "/actions/runs?",
            "/user/repos",
            "/fixture-2/",
            "/fixture-3/",
        ] {
            assert_eq!(h.remote().count("github-1", idle), 0, "{idle}");
        }
    }
    // F5 reads it at once.
    advance(10);
    assert_eq!(read(&mut h, LiveStore::refresh_now), 1);
    // Read again, the interval is back, also for F5.
    h.remote().file_status.clear();
    assert_eq!(read(&mut h, LiveStore::refresh_now), 1);
    assert_eq!(h.live.worker_wait(), 1800);
    assert_eq!(read(&mut h, LiveStore::refresh_now), 0);
}

#[test]
fn no_retry_waits_for_a_workflow_file_nothing_would_read() {
    let unread = |name: &str| {
        let mut h = loaded(name, 1);
        h.remote().file_status.insert("build.yml", 500);
        h.live.schedule.metadata_now("github-1:1");
        h.live.refresh();
        assert_eq!(h.live.worker_wait(), RETRY_SECONDS);
        h
    };
    let mut h = unread("retry-file-hidden");
    hide(&mut h.live, 1);
    assert_eq!(h.live.worker_wait(), 1800);
    for (name, status) in [("retry-file-denied", 403), ("retry-file-revoked", 401)] {
        let mut h = unread(name);
        h.remote().runs_status.insert(1, status);
        h.remote().file_status.clear();
        h.live.poll_at.clear();
        h.live.refresh();
        assert_eq!(h.live.worker_wait(), 1800, "{name}");
    }
}
