use super::harness::*;
use crate::live::schedule::METADATA_SECONDS;
use crate::live::*;

fn pin(id: &str, repo: u64) -> Pin {
    Pin {
        id: id.into(),
        label: format!("Fixture {id}"),
        account_id: "github-1".into(),
        repo_id: format!("github-1:{repo}"),
        workflow_id: 9,
        git_ref: "main".into(),
        inputs: Inputs::new(),
        quick_start: false,
    }
}
fn pin_ids(snapshot: &Snapshot) -> Vec<&str> {
    snapshot.pins.iter().map(|pin| pin.id.as_str()).collect()
}

#[test]
fn favorites_keep_the_order_they_were_added_in_over_edits_and_restarts() {
    let mut h = Harness::new("pin-order", Remote::new(), &["github-1"]);
    h.load(&["github-1:1"]);
    for id in ["f3", "a1", "c2"] {
        h.live.save_pin(pin(id, 1)).unwrap();
    }
    let renamed = Pin {
        label: "Renamed".into(),
        ..pin("f3", 1)
    };
    let edited = h.live.save_pin(renamed).unwrap();
    assert_eq!(pin_ids(&edited), ["f3", "a1", "c2"]);
    let restarted = h.restart().snapshot();
    assert_eq!(pin_ids(&restarted), ["f3", "a1", "c2"]);
    assert_eq!(restarted.pins[0].label, "Renamed");
}

#[test]
fn a_restored_favorite_brings_back_a_repository_a_listing_dropped_meanwhile() {
    // Eleven repositories, the lower the number the newer its push: 11 is not among the 10.
    let mut remote = Remote::new();
    remote.repos.insert("github-1".into(), (1..=11).collect());
    for n in 1..=11 {
        remote
            .pushed
            .insert(n, format!("2026-10-{:02}T08:00:00Z", 30 - n));
    }
    remote.runs.insert(11, vec![run(11, 10, "completed")]);
    remote.dispatches.push_back(confirmation(11, 77));
    let mut h = Harness::new("pin-undo", remote, &["github-1"]);
    h.live.refresh();
    h.live.open_repository("github-1:11".into()).unwrap();
    h.live.save_pin(pin("p", 11)).unwrap();
    // After a restart only the favorite keeps the repository shown.
    let mut live = h.restart();
    live.refresh();
    live.delete_pin("p".into()).unwrap();
    advance(METADATA_SECONDS);
    assert!(!selected_ids(&live.refresh()).contains(&"github-1:11"));

    let restored = live.save_pin(pin("p", 11)).unwrap();
    assert_eq!(pin_ids(&restored), ["p"]);
    assert_eq!(selected_ids(&restored).len(), 11);
    // It starts at once, before the next listing.
    let start = DispatchRequest {
        repo_id: "github-1:11".into(),
        ..request("start", "main")
    };
    let outcome = live.dispatch(start);
    assert_eq!(
        outcome.state,
        DispatchState::Accepted,
        "{}",
        outcome.message
    );
    // Its initial history is loaded, not just the runs since it was last shown.
    assert!(live.snapshot().runs.iter().any(|run| run.id == 10));
}

#[test]
fn removing_the_favorite_that_kept_a_hidden_repository_takes_its_failure_along() {
    let mut remote = Remote::new();
    remote.repos.insert("github-1".into(), vec![1, 2]);
    remote.runs.insert(1, vec![run(1, 10, "completed")]);
    let mut h = Harness::new("pin-held", remote, &["github-1"]);
    h.live.set_refresh_interval(1800).unwrap();
    h.load(&["github-1:1", "github-1:2"]);
    for id in ["p", "q"] {
        h.live.save_pin(pin(id, 1)).unwrap();
    }
    h.live
        .set_repo_hidden("github-1".into(), "github-1:1".into(), true)
        .unwrap();
    h.remote().runs_status.insert(1, 502);
    assert!(h.live.refresh_now().stale);
    // Another favorite still keeps it.
    let snapshot = h.live.delete_pin("q".into()).unwrap();
    assert!(snapshot.stale);
    assert_eq!(selected_ids(&snapshot), ["github-1:1", "github-1:2"]);
    h.remote().requests.clear();
    let snapshot = h.live.delete_pin("p".into()).unwrap();
    assert!(h.remote().requests.is_empty(), "no refresh needed");
    assert_eq!(selected_ids(&snapshot), ["github-1:2"]);
    assert!(!snapshot.stale, "{:?}", snapshot.message);
    assert_eq!(selected_ids(&h.restart().snapshot()), ["github-1:2"]);

    // „Rückgängig“ brings it back, loads it at the worker's next tick and starts at once.
    h.remote().runs_status.clear();
    let restored = h.live.save_pin(pin("p", 1)).unwrap();
    assert_eq!(selected_ids(&restored), ["github-1:1", "github-1:2"]);
    assert_eq!(unread_ids(&restored), ["github-1:1"]);
    assert_eq!(h.live.worker_wait(), 0);
    h.remote().dispatches.push_back(confirmation(1, 77));
    let outcome = h.live.dispatch(request("start", "main"));
    assert_eq!(
        outcome.state,
        DispatchState::Accepted,
        "{}",
        outcome.message
    );
    assert!(unread_ids(&h.live.refresh()).is_empty());
    assert!(h.live.snapshot().runs.iter().any(|run| run.id == 10));
}
