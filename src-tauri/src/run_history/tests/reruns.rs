//! New results of known runs, short new runs, and which pages a poll reads for them.
use super::super::*;
use super::{parse_run, repo, run, Mock, Remote};
use std::sync::{Arc, Mutex};

fn changed(id: u64, status: &str, conclusion: Option<&str>, updated: &str) -> Value {
    let mut value = run(id, status);
    value["conclusion"] = serde_json::json!(conclusion);
    value["updated_at"] = serde_json::json!(updated);
    value
}
fn known(id: u64, conclusion: &str, updated: &str) -> Run {
    let value = changed(id, "completed", Some(conclusion), updated);
    parse_run(&repo().id, &value).unwrap()
}
fn poll(remote: Remote, previous: &[Run], since: Option<u64>) -> (Vec<Run>, Vec<String>) {
    let remote = Arc::new(Mutex::new(remote));
    let client = ApiClient::new(Mock(remote.clone()));
    let runs = refresh_repo_runs(&client, &repo(), previous, since, 115).unwrap();
    let calls = remote.lock().unwrap().calls.clone();
    (runs, calls)
}

#[test]
fn a_later_result_of_a_completed_run_replaces_the_known_one_and_an_older_one_never_does() {
    let old = known(1, "failure", "2026-10-31T10:01:00Z");
    // On the first poll of a process and on every later one.
    for since in [None, Some(100)] {
        let rerun = changed(1, "completed", Some("success"), "2026-10-31T12:00:00Z");
        let remote = Remote {
            recent: vec![run(3, "completed"), rerun],
            ..Remote::default()
        };
        let (runs, calls) = poll(remote, std::slice::from_ref(&old), since);
        let new = runs.iter().find(|run| run.id == 1).unwrap();
        assert_eq!(new.conclusion, Some(crate::models::Conclusion::Success));
        assert_eq!(new.updated_at, "2026-10-31T12:00:00Z");
        assert!(runs.iter().any(|run| run.id == 3), "a short new run");
        // No request for a completed ID; five active lists and the newest page.
        assert_eq!(calls.len(), 6, "{calls:?}");
        assert!(calls.iter().all(|uri| uri.contains("/runs?")));
    }
    let latest = known(1, "success", "2026-10-31T12:00:00Z");
    for stale in [
        changed(1, "completed", Some("failure"), "2026-10-31T10:01:00Z"),
        // The list still shows the last state before the run completed.
        changed(1, "in_progress", None, "2026-10-31T11:59:00Z"),
        changed(1, "in_progress", None, "2026-10-31T12:00:00Z"),
    ] {
        let remote = Remote {
            recent: vec![stale],
            ..Remote::default()
        };
        let (runs, _) = poll(remote, std::slice::from_ref(&latest), Some(100));
        assert_eq!(runs, std::slice::from_ref(&latest));
    }
}

#[test]
fn a_rerun_in_progress_opens_a_completed_run_again() {
    let old = known(1, "failure", "2026-10-31T10:01:00Z");
    let rerun = changed(1, "in_progress", None, "2026-10-31T12:00:00Z");
    let remote = Remote {
        active: vec![rerun],
        ..Remote::default()
    };
    let (runs, _) = poll(remote, &[old], Some(100));
    assert_eq!(runs[0].status, RunStatus::InProgress);
}

#[test]
fn a_poll_pages_the_window_only_when_the_newest_page_does_not_reach_back_to_it() {
    let created = |id: u64| parse_run(&repo().id, &run(id, "completed")).unwrap();
    let at = time(&created(1).created_at).unwrap().timestamp() as u64;
    let burst = || Remote {
        recent: vec![run(2, "completed")],
        created: vec![run(2, "completed"), run(1, "completed")],
        endless_created: true,
        ..Remote::default()
    };
    let windows = |calls: &[String]| calls.iter().filter(|uri| uri.contains("created=")).count();
    // Every run on the page is newer than the last poll: more may have started since.
    let (runs, calls) = poll(burst(), &[], Some(at));
    assert!(windows(&calls) > 0);
    assert_eq!(runs.len(), 2);
    // The page holds a run from before the last poll: it lists all newer ones.
    let (runs, calls) = poll(burst(), &[], Some(at + 3600));
    assert_eq!(windows(&calls), 0);
    assert_eq!(runs.len(), 1);
}

#[test]
fn the_window_reaches_back_minutes_so_a_run_listed_late_is_still_found() {
    let at = |offset: i64| {
        let seconds = 1_800_000_000 + offset;
        chrono::DateTime::from_timestamp(seconds, 0)
            .unwrap()
            .to_rfc3339()
    };
    let created = |id: u64, offset: i64| {
        let mut value = run(id, "completed");
        value["created_at"] = serde_json::json!(at(offset));
        value
    };
    let since = 1_800_000_000;
    let known = parse_run(&repo().id, &created(1, -200)).unwrap();
    // The local clock is ahead of GitHub's: run 2 started after the last poll, yet reads
    // earlier, and a burst pushed it off the newest page.
    let remote = Remote {
        recent: vec![created(4, 30), created(3, -60)],
        created: vec![
            created(4, 30),
            created(3, -60),
            created(2, -90),
            created(1, -200),
        ],
        endless_created: true,
        ..Remote::default()
    };
    let (runs, calls) = poll(remote, std::slice::from_ref(&known), Some(since));
    let windows: Vec<_> = calls
        .iter()
        .filter_map(|uri| {
            let uri = reqwest::Url::parse(uri).unwrap();
            let created = uri.query_pairs().find(|(key, _)| key == "created")?;
            Some(created.1.into_owned())
        })
        .collect();
    assert_eq!(windows.first(), Some(&format!(">={}", at(-300))));
    // The known run inside the overlap is listed once and unchanged.
    let ids: Vec<_> = runs.iter().map(|run| run.id).collect();
    assert_eq!(ids, [4, 3, 2, 1]);
    assert!(runs.contains(&known));
}
