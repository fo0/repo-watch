//! Re-runs keep their run ID: their new result reaches the panel through idle polls, the
//! explicit refresh and a restart.
use super::harness::*;
use crate::live::*;

/// A run created and last changed `created` and `updated` seconds from `START`.
fn timed(id: u64, status: &str, conclusion: Option<&str>, created: i64, updated: i64) -> Value {
    let at = |offset: i64| {
        chrono::DateTime::from_timestamp(START as i64 + offset, 0)
            .unwrap()
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
    };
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
