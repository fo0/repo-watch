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
