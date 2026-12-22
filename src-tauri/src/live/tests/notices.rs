//! What the desktop worker reports for real engine snapshots (`run_notice`).
use super::harness::*;
use crate::live::*;
use crate::run_notice::RunNotices;

fn at(offset: i64) -> String {
    chrono::DateTime::from_timestamp(START as i64 + offset, 0)
        .unwrap()
        .to_rfc3339()
}
/// A run of repository 1, created and last changed at these offsets from the start.
fn timed(id: u64, status: &str, created: i64, updated: i64) -> Value {
    let mut value = run(1, id, status);
    value["created_at"] = at(created).into();
    value["updated_at"] = at(updated).into();
    value
}
/// One worker cycle: the IDs it reports.
fn cycle(notices: &mut RunNotices, live: &mut LiveStore<Fake>) -> Vec<u64> {
    let snapshot = live.refresh();
    let cycle = notices.cycle(&snapshot, clock() as i64);
    cycle.ended.iter().map(|run| run.id).collect()
}

#[test]
fn a_run_ends_once_while_the_other_account_is_revoked() {
    let mut remote = Remote::new();
    remote.repos.insert("github-2".into(), vec![1]);
    remote
        .runs
        .insert(1, vec![timed(30, "in_progress", -60, -30)]);
    let mut h = Harness::new("notice-frozen", remote, &["github-1", "github-2"]);
    h.load(&["github-1:1", "github-2:1"]);
    let mut notices = RunNotices::new(&h.live.snapshot());
    h.remote().account_status.insert("github-2".into(), 401);
    h.remote()
        .runs
        .insert(1, vec![timed(30, "completed", -60, 10)]);
    let mut reported = vec![];
    for _ in 0..5 {
        advance(15);
        reported.extend(cycle(&mut notices, &mut h.live));
    }
    assert_eq!(reported, [30]);
}

#[test]
fn a_short_run_of_an_idle_repository_is_reported_despite_the_open_run_pace() {
    let mut remote = Remote::new();
    remote.repos.insert("github-1".into(), vec![1, 2]);
    // Repository 2 keeps the worker at 15 s; repository 1 is read every ten minutes.
    remote.runs.insert(2, vec![run(2, 90, "in_progress")]);
    remote
        .runs
        .insert(1, vec![timed(20, "completed", -9_000, -8_000)]);
    let mut h = Harness::new("notice-short", remote, &["github-1"]);
    h.live.set_refresh_interval(600).unwrap();
    let mut notices = RunNotices::new(&h.live.snapshot());
    let mut reported = cycle(&mut notices, &mut h.live);
    let runs = vec![
        timed(31, "completed", 60, 300),
        timed(20, "completed", -9_000, -8_000),
    ];
    h.remote().runs.insert(1, runs);
    for _ in 0..45 {
        advance(15);
        reported.extend(cycle(&mut notices, &mut h.live));
    }
    assert_eq!(reported, [31]);
}
