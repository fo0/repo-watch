//! What the engine makes of a workflow file: its inputs, one it cannot parse or read.
use super::harness::*;
use crate::live::*;

#[test]
fn a_start_leaves_unset_optional_inputs_out() {
    let mut remote = Remote::new();
    remote.workflow_source = Some(
        "on:\n  workflow_dispatch:\n    inputs:\n      channel: {type: choice, options: [beta, stable]}\n      retries: {type: number}\n",
    );
    remote.dispatches.push_back(confirmation(1, 77));
    let mut h = Harness::new("unset-inputs", remote, &["github-1"]);
    h.load(&["github-1:1"]);
    let mut start = request("start-1", "main");
    // As the panel sends untouched fields and older favorites store them.
    start.inputs = Inputs::from(
        ["channel", "retries"].map(|name| (name.to_string(), InputValue::String(String::new()))),
    );
    let outcome = h.live.dispatch(start);
    assert_eq!(
        outcome.state,
        DispatchState::Accepted,
        "{}",
        outcome.message
    );
    assert_eq!(h.remote().bodies[0]["inputs"], serde_json::json!({}));
}

#[test]
fn an_unusable_file_is_not_startable_and_its_reason_is_logged_once_per_change() {
    let mut remote = Remote::new();
    remote.workflow_source = Some("on: &event workflow_dispatch\n");
    let mut h = Harness::new("unusable-file", remote, &["github-1"]);
    h.load(&["github-1:1"]);
    assert!(!h.live.data.workflows[0].dispatch);
    assert!(!h.live.data.stale);
    let repo = h.live.data.repos[0].clone();
    let path = ".github/workflows/build.yml";
    let reason = |text: &str| BTreeMap::from([(path.to_string(), text.to_string())]);
    // The refresh already logged this reason.
    let anchors = "YAML-Anker und -Aliase werden nicht unterstützt.";
    let log = &mut h.live.file_log;
    assert!(log.lines(&repo, reason(anchors)).is_empty());
    assert_eq!(
        log.lines(&repo, reason("Anderer Grund.")),
        [format!("workflow file unusable: repo=fixture-owner/fixture-1 path={path} reason=Anderer Grund.")]
    );
    // Usable again, then broken as before: a change, so it is logged again.
    assert!(log.lines(&repo, BTreeMap::new()).is_empty());
    assert_eq!(log.lines(&repo, reason(anchors)).len(), 1);
}
