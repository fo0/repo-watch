use super::harness::*;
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
