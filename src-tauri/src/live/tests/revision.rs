use super::harness::*;
use crate::live::*;

#[test]
fn every_snapshot_handed_out_has_a_higher_revision_than_the_one_before() {
    let mut h = Harness::new("revision-order", Remote::new(), &["github-1"]);
    // The worker's refresh and a command answered after it, as both reach the panel.
    let pushed = h.live.refresh();
    let answered = h
        .live
        .set_repo_hidden("github-1".into(), "github-1:1".into(), true)
        .unwrap();
    assert!(pushed.revision.is_some());
    assert!(answered.revision > pushed.revision);
    // Nothing changed, yet the later answer still counts as the newer one.
    assert!(h.live.snapshot().revision > answered.revision);
    // Losing the last account starts the data over, never the order.
    let empty = h.live.disconnect("github-1").unwrap();
    assert!(h.live.refresh().revision > empty.revision);
}

#[test]
fn a_cached_row_carries_no_revision_and_a_restart_starts_over() {
    let mut h = Harness::new("revision-restart", Remote::new(), &["github-1"]);
    h.load(&["github-1:1"]);
    let row: String = rusqlite::Connection::open(&h.path)
        .unwrap()
        .query_row("SELECT payload FROM snapshots", [], |row| row.get(0))
        .unwrap();
    assert!(!row.contains("revision"));
    // Not even when a snapshot that has one is written.
    let sent = h.live.snapshot();
    assert_eq!(
        serde_json::to_value(&sent).unwrap()["revision"].as_u64(),
        sent.revision
    );
    let mut cache = Cache::open(&h.path).unwrap();
    cache.save_snapshot("github-1", &sent).unwrap();
    let cached = cache.load_snapshot("github-1").unwrap().unwrap();
    assert_eq!(cached.revision, None);
    assert_eq!(h.restart().snapshot().revision, Some(1));
}
