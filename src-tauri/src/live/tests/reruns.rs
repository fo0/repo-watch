//! Re-runs keep their run ID: their new result reaches the panel through idle polls, the
//! explicit refresh and a restart.
use super::harness::*;
use crate::live::*;

fn at(offset: i64) -> String {
    chrono::DateTime::from_timestamp(START as i64 + offset, 0)
        .unwrap()
        .to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}
/// A run created and last changed `created` and `updated` seconds from `START`.
fn timed(id: u64, status: &str, conclusion: Option<&str>, created: i64, updated: i64) -> Value {
    let mut value = run(1, id, status);
    value["conclusion"] = conclusion.into();
    value["created_at"] = at(created).into();
    value["updated_at"] = at(updated).into();
    value
}
fn find(snapshot: &Snapshot, id: u64) -> Option<&Run> {
    snapshot.runs.iter().find(|run| run.id == id)
}

#[test]
fn a_rerun_that_ended_between_two_polls_or_while_the_app_was_closed_shows_its_new_result() {
    let failed = || timed(30, "completed", Some("failure"), -600, -300);
    let green = || timed(30, "completed", Some("success"), -600, 50);
    let conclusion = |snapshot: &Snapshot| find(snapshot, 30).unwrap().conclusion;
    let mut remote = Remote::new();
    remote.runs.insert(1, vec![failed()]);
    let mut h = Harness::new("rerun", remote, &["github-1"]);
    h.load(&["github-1:1"]);
    assert_eq!(conclusion(&h.live.snapshot()), Some(Conclusion::Failure));
    let mut closed = h.restart();

    h.remote().runs.insert(1, vec![green()]);
    h.remote().requests.clear();
    advance(60);
    assert_eq!(conclusion(&h.live.refresh()), Some(Conclusion::Success));
    // The idle poll: five active lists and the newest page, no request for the known ID.
    assert_eq!(h.remote().count("github-1", "/actions/runs"), 6);
    assert_eq!(h.remote().count("github-1", "/actions/runs/30"), 0);

    assert_eq!(conclusion(&closed.snapshot()), Some(Conclusion::Failure));
    assert_eq!(conclusion(&closed.refresh()), Some(Conclusion::Success));
}

#[test]
fn a_later_change_to_a_finished_run_keeps_its_end() {
    let mut remote = Remote::new();
    remote
        .runs
        .insert(1, vec![timed(30, "completed", Some("failure"), -600, -300)]);
    let mut h = Harness::new("touched", remote, &["github-1"]);
    h.load(&["github-1:1"]);
    let touched = timed(30, "completed", Some("failure"), -600, 50);
    h.remote().runs.insert(1, vec![touched]);
    advance(60);
    let snapshot = h.live.refresh();
    let run = find(&snapshot, 30).unwrap();
    assert_eq!(run.updated_at, at(-300));
}

#[test]
fn a_rerun_of_a_run_older_than_the_kept_history_stays_listed_once_it_completes() {
    let history: Vec<_> = (100..150)
        .map(|id| timed(id, "completed", Some("success"), id as i64 - 1000, -500))
        .collect();
    let rerun = |status, conclusion, updated| {
        let mut value = timed(7, status, conclusion, -900_000, updated);
        value["run_started_at"] = at(10).into();
        value
    };
    let with = |value: Value| [history.clone(), vec![value]].concat();
    let mut remote = Remote::new();
    remote.runs.insert(1, history.clone());
    let mut h = Harness::new("old-rerun", remote, &["github-1"]);
    h.load(&["github-1:1"]);

    h.remote()
        .runs
        .insert(1, with(rerun("in_progress", None, 10)));
    advance(60);
    let open = h.live.refresh();
    assert_eq!(
        find(&open, 7).unwrap().started_at.as_deref(),
        Some(at(10).as_str())
    );

    h.remote()
        .runs
        .insert(1, with(rerun("completed", Some("failure"), 70)));
    advance(15);
    let done = h.live.refresh();
    assert_eq!(
        find(&done, 7).unwrap().conclusion,
        Some(Conclusion::Failure)
    );
    assert_eq!(done.runs[0].id, 7, "the latest start leads");
    // The cap still holds: the run that started first made room.
    assert_eq!(done.runs.len(), 50);
    assert!(find(&done, 100).is_none());
}
