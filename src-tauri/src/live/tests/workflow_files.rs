//! What the engine makes of a workflow file: its inputs, one it cannot parse or read.
use super::harness::*;
use crate::live::schedule::{METADATA_SECONDS, RETRY_SECONDS};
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

/// The panel sends the default branch's inputs for every ref; `v1` declares only `version`.
fn with_an_older_ref(name: &str) -> Harness {
    let mut remote = Remote::new();
    remote.workflow_source = Some(
        "on:\n  workflow_dispatch:\n    inputs:\n      version: {type: string, default: '1'}\n      publish: {type: boolean, default: true}\n      retries: {type: number, default: 3.0}\n      channel: {type: choice, options: [beta, stable], default: beta}\n      note: {type: string}\n      force: {type: boolean}\n      quiet: {type: boolean, default: false}\n      suffix: {type: string, default: ''}\n",
    );
    remote.ref_sources.insert(
        "v1".into(),
        "on:\n  workflow_dispatch:\n    inputs:\n      version: {type: string, default: '0'}\n",
    );
    remote.dispatches.push_back(confirmation(1, 77));
    let mut h = Harness::new(name, remote, &["github-1"]);
    h.load(&["github-1:1"]);
    h
}

/// Starts `v1` with these values, the names in `leave_out` confirmed.
fn start_older(
    h: &mut Harness,
    id: &str,
    inputs: &[(&str, Value)],
    leave_out: &[&str],
) -> DispatchOutcome {
    let mut start = request(id, "v1");
    start.inputs = inputs
        .iter()
        .map(|(name, value)| {
            (
                name.to_string(),
                serde_json::from_value(value.clone()).unwrap(),
            )
        })
        .collect();
    start.leave_out = leave_out.iter().map(|name| name.to_string()).collect();
    h.live.dispatch(start)
}
fn assert_nothing_started(h: &Harness) {
    assert_eq!(h.remote().posts(), 0);
    assert!(h.live.snapshot().uncertain_starts.is_empty());
}

#[test]
fn a_blank_or_unticked_input_an_older_ref_does_not_declare_is_left_out_silently() {
    let mut h = with_an_older_ref("older-ref-blank");
    let inputs = [
        ("version", "1".into()),
        // Without a declared default the panel shows a blank or an unticked field.
        ("note", "".into()),
        ("force", false.into()),
        ("quiet", false.into()),
        ("suffix", "".into()),
    ];
    let outcome = start_older(&mut h, "start-1", &inputs, &[]);
    assert_eq!(
        outcome.state,
        DispatchState::Accepted,
        "{}",
        outcome.message
    );
    assert!(outcome.left_out.is_empty());
    // The ref's own input is sent as chosen, also when the default branch declares its value.
    assert_eq!(
        h.remote().bodies[0]["inputs"],
        serde_json::json!({"version": "1"})
    );
}

#[test]
fn a_start_asks_before_it_leaves_out_a_default_an_older_ref_does_not_declare() {
    let mut h = with_an_older_ref("older-ref-asks");
    let inputs = [
        ("version", "1".into()),
        ("retries", 3.into()),
        ("publish", true.into()),
        ("channel", "beta".into()),
        ("note", "".into()),
    ];
    let asked = start_older(&mut h, "start-1", &inputs, &[]);
    assert_eq!(asked.state, DispatchState::Rejected);
    assert_eq!(asked.left_out, ["channel", "publish", "retries"]);
    assert_eq!(
        asked.message,
        "„v1“ kennt diese Eingaben nicht: „channel“, „publish“, „retries“. Es wurde nichts gestartet."
    );
    assert_nothing_started(&h);
    // Without all of them confirmed it asks again, naming every one.
    let again = start_older(&mut h, "start-2", &inputs, &["publish"]);
    assert_eq!(again, asked);
    assert_nothing_started(&h);

    // The confirmed start sends once. `version` is declared, so it is sent although named.
    let names = ["channel", "publish", "retries", "version", "unsent"];
    let outcome = start_older(&mut h, "start-3", &inputs, &names);
    assert_eq!(
        outcome.state,
        DispatchState::Accepted,
        "{}",
        outcome.message
    );
    assert!(outcome.left_out.is_empty());
    assert_eq!(start_older(&mut h, "start-3", &inputs, &names), outcome);
    assert_eq!(h.remote().posts(), 1);
    assert_eq!(
        h.remote().bodies[0]["inputs"],
        serde_json::json!({"version": "1"})
    );
}

#[test]
fn the_question_names_a_single_input_in_both_languages() {
    let mut h = with_an_older_ref("older-ref-one");
    let inputs = [("publish", true.into())];
    let asked = start_older(&mut h, "start-1", &inputs, &[]);
    assert_eq!(
        asked.message,
        "„v1“ kennt diese Eingabe nicht: „publish“. Es wurde nichts gestartet."
    );
    let english = crate::i18n::with_locale(crate::i18n::Locale::En, || {
        start_older(&mut h, "start-2", &inputs, &[]).message
    });
    assert_eq!(
        english,
        "“v1” does not know this input: “publish”. Nothing was started."
    );
}

#[test]
fn a_message_names_an_input_with_the_label_its_field_shows() {
    let mut h = with_an_older_ref("older-ref-label");
    let long = "x".repeat(80);
    let source = format!(
        "on:\n  workflow_dispatch:\n    inputs:\n      dry_run: {{type: boolean, default: true, description: 'Only simulate, publish nothing'}}\n      level: {{type: number, default: 2, description: '{long}'}}\n      plain: {{type: string, default: x, description: ' '}}\n"
    );
    h.remote().workflow_source = Some(source.leak());
    let inputs = [
        ("dry_run", true.into()),
        ("level", 2.into()),
        // A blank description labels nothing: its name does.
        ("plain", "x".into()),
    ];
    let asked = start_older(&mut h, "start-1", &inputs, &[]);
    assert_eq!(asked.left_out, ["dry_run", "level", "plain"]);
    assert_eq!(
        asked.message,
        format!(
            "„v1“ kennt diese Eingaben nicht: „Only simulate, publish nothing“, „{}…“, „plain“. Es wurde nichts gestartet.",
            "x".repeat(64)
        )
    );
    let refused = start_older(&mut h, "start-2", &[("dry_run", false.into())], &[]);
    assert_eq!(
        refused.message,
        "Der Workflow auf „v1“ kennt die Eingabe „Only simulate, publish nothing“ nicht."
    );
    assert_nothing_started(&h);
}

#[test]
fn a_ref_that_lost_another_input_since_the_question_asks_again() {
    let mut h = with_an_older_ref("older-ref-moved");
    let inputs = [("version", "1".into()), ("publish", true.into())];
    let asked = start_older(&mut h, "start-1", &inputs, &[]);
    assert_eq!(asked.left_out, ["publish"]);
    h.remote()
        .ref_sources
        .insert("v1".into(), "on: workflow_dispatch\n");
    let asked = start_older(&mut h, "start-2", &inputs, &["publish"]);
    assert_eq!(asked.state, DispatchState::Rejected);
    assert_eq!(asked.left_out, ["publish", "version"]);
    assert_nothing_started(&h);
}

#[test]
fn a_changed_input_an_older_ref_does_not_declare_still_rejects_the_start() {
    for (name, value) in [
        ("publish", Value::from(false)),
        ("publish", "true".into()),
        ("retries", 4.into()),
        ("note", "text".into()),
        ("force", true.into()),
    ] {
        let mut h = with_an_older_ref("older-ref-changed");
        // Confirming it changes nothing, and the others are not asked about first.
        let inputs = [("channel", "beta".into()), (name, value)];
        let outcome = start_older(&mut h, "start-1", &inputs, &[name]);
        assert_eq!(outcome.state, DispatchState::Rejected, "{name}");
        assert_eq!(
            outcome.message,
            format!("Der Workflow auf „v1“ kennt die Eingabe „{name}“ nicht.")
        );
        assert!(outcome.left_out.is_empty());
        assert_nothing_started(&h);
    }
    // The default branch does not declare it either.
    let mut h = with_an_older_ref("older-ref-gone");
    let outcome = start_older(&mut h, "start-1", &[("gone", "".into())], &["gone"]);
    assert_eq!(outcome.state, DispatchState::Rejected);
    assert_eq!(
        outcome.message,
        "Der Workflow kennt die Eingabe „gone“ nicht (mehr)."
    );
    assert_nothing_started(&h);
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

const ENVIRONMENT_INPUT: &str =
    "on:\n  workflow_dispatch:\n    inputs:\n      target: {type: environment}\n";

/// Starts `v1`, whose `target` takes an environment, with `value`; the repository has only
/// `staging`, and `main` declares its inputs as in `source`.
fn start_with_environment(name: &str, source: &'static str, value: &str) -> DispatchOutcome {
    start_among_environments(name, source, value, false)
}

/// The same; `cut_off` leaves the list of environments unread to its end.
fn start_among_environments(
    name: &str,
    source: &'static str,
    value: &str,
    cut_off: bool,
) -> DispatchOutcome {
    let mut remote = Remote::new();
    remote.endless_environments = cut_off;
    remote.workflow_source = Some(source);
    remote.ref_sources.insert("v1".into(), ENVIRONMENT_INPUT);
    remote.environments = vec!["staging".into()];
    remote.dispatches.push_back(confirmation(1, 77));
    let mut h = Harness::new(name, remote, &["github-1"]);
    h.load(&["github-1:1"]);
    let mut start = request("start-1", "v1");
    start.inputs = Inputs::from([("target".into(), InputValue::String(value.into()))]);
    let outcome = h.live.dispatch(start);
    let sent = usize::from(outcome.state == DispatchState::Accepted);
    assert_eq!(h.remote().posts(), sent, "{name}");
    outcome
}

#[test]
fn a_start_takes_only_an_environment_the_repository_lists() {
    let outcome = start_with_environment("listed", ENVIRONMENT_INPUT, "staging");
    assert_eq!(outcome.state, DispatchState::Accepted);
    let outcome = start_with_environment("unlisted", ENVIRONMENT_INPUT, "production");
    assert_eq!(outcome.state, DispatchState::Rejected);
    assert_eq!(
        outcome.message,
        "Der Wert von „target“ ist keine der erlaubten Optionen."
    );
}

#[test]
fn an_environment_nothing_can_check_or_the_panel_offers_starts_on_another_ref() {
    for (name, source) in [
        // The list is read only for an environment input on the default branch.
        (
            "never-listed",
            "on:\n  workflow_dispatch:\n    inputs:\n      target: {type: string}\n",
        ),
        (
            "default-of-main",
            "on:\n  workflow_dispatch:\n    inputs:\n      target: {type: environment, default: production}\n",
        ),
    ] {
        let outcome = start_with_environment(name, source, "production");
        assert_eq!(
            outcome.state,
            DispatchState::Accepted,
            "{name}: {}",
            outcome.message
        );
    }
    let main = "on:\n  workflow_dispatch:\n    inputs:\n      target: {type: environment, default: production}\n";
    for (value, state) in [
        ("production", DispatchState::Accepted),
        ("staging", DispatchState::Rejected),
    ] {
        let outcome = start_among_environments(value, main, value, true);
        assert_eq!(outcome.state, state, "{value}: {}", outcome.message);
    }
}

#[test]
fn a_transient_failure_of_the_files_keeps_the_known_workflow_and_is_retried_soon() {
    for (name, contents, environments) in
        [("file", Some(502), None), ("environments", None, Some(503))]
    {
        let mut remote = Remote::new();
        remote.workflow_source = Some(ENVIRONMENT_INPUT);
        remote.environments = vec!["production".into()];
        let mut h = Harness::new(name, remote, &["github-1"]);
        h.load(&["github-1:1"]);
        let known = h.live.data.workflows[0].clone();
        assert!(known.dispatch);
        advance(METADATA_SECONDS);
        h.remote().contents_status = contents;
        h.remote().environments_status = environments;
        h.remote().runs.insert(1, vec![run(1, 40, "in_progress")]);
        let failed = h.live.refresh();
        assert_eq!(failed.workflows.len(), 1, "{name}");
        assert!(failed.workflows[0].dispatch, "{name}");
        assert_eq!(failed.workflows[0].inputs, known.inputs, "{name}");
        assert!(failed.runs.iter().any(|run| run.id == 40), "{name}");
        // The listings and the runs were read: the account stays current.
        assert!(!failed.stale, "{name}: {:?}", failed.message);
        assert_eq!(failed.message, None);
        // The retry waits a minute, not the whole metadata interval.
        h.remote().contents_status = None;
        h.remote().environments_status = None;
        let reads = h.remote().count("github-1", "/contents/");
        advance(RETRY_SECONDS - 1);
        h.live.refresh();
        assert_eq!(h.remote().count("github-1", "/contents/"), reads);
        advance(1);
        h.live.refresh();
        assert_eq!(h.remote().count("github-1", "/contents/"), reads + 1);
    }
}

/// Two repositories with a startable `build.yml` (ID 9) and `bad.yml` (ID 10) each; github-1
/// is idle within a 30-minute interval once loaded.
fn with_bad_file(name: &str) -> Harness {
    let mut remote = Remote::new();
    remote.repos.insert("github-1".into(), vec![1, 2]);
    remote.extra_workflows = vec![serde_json::json!({
        "id": 10, "name": "Bad", "path": ".github/workflows/bad.yml", "state": "active"
    })];
    let mut h = Harness::new(name, remote, &["github-1"]);
    h.live.set_refresh_interval(1800).unwrap();
    h
}
fn startable(snapshot: &Snapshot) -> Vec<(&str, u64, bool)> {
    let workflows = snapshot.workflows.iter();
    workflows
        .map(|w| (w.repo_id.as_str(), w.id, w.dispatch))
        .collect()
}

#[test]
fn one_file_that_keeps_failing_takes_nothing_else_of_its_account_down() {
    let mut h = with_bad_file("one-bad-file");
    h.load(&["github-1:1", "github-1:2"]);
    let loaded = h.live.snapshot();
    assert!(loaded.workflows.iter().all(|workflow| workflow.dispatch));
    h.remote().file_status.insert("bad.yml", 500);
    h.remote().branches.push("later".into());
    advance(METADATA_SECONDS);
    for _ in 0..3 {
        let snapshot = h.live.refresh();
        assert!(!snapshot.stale, "{:?}", snapshot.message);
        assert_eq!(snapshot.message, None);
        // What is known of its workflow stays, everything else is taken over.
        assert_eq!(startable(&snapshot), startable(&loaded));
        let later = |workflow: &Workflow| workflow.refs.iter().any(|name| name == "later");
        assert!(snapshot.workflows.iter().all(later));
        assert_eq!(h.live.worker_wait(), RETRY_SECONDS);
        advance(RETRY_SECONDS);
    }
    // The other workflow starts meanwhile.
    h.remote().dispatches.push_back(confirmation(1, 77));
    let outcome = h.live.dispatch(request("start-1", "main"));
    assert_eq!(
        outcome.state,
        DispatchState::Accepted,
        "{}",
        outcome.message
    );
}

#[test]
fn a_file_that_fails_from_the_first_load_leaves_only_its_workflow_not_startable() {
    let mut h = with_bad_file("bad-first-load");
    h.remote().file_status.insert("bad.yml", 500);
    let expected = |bad| {
        [
            ("github-1:1", 9, true),
            ("github-1:1", 10, bad),
            ("github-1:2", 9, true),
            ("github-1:2", 10, bad),
        ]
    };
    for _ in 0..3 {
        let snapshot = h.live.refresh();
        assert!(!snapshot.stale, "{:?}", snapshot.message);
        assert!(unread_ids(&snapshot).is_empty());
        assert_eq!(startable(&snapshot), expected(false));
        advance(RETRY_SECONDS);
    }
    h.remote().file_status.clear();
    assert_eq!(startable(&h.live.refresh()), expected(true));
    // Read completely: the next one waits the whole metadata interval.
    h.remote().requests.clear();
    advance(METADATA_SECONDS - 1);
    h.live.refresh();
    assert_eq!(h.remote().count("github-1", "/contents/"), 0);
}

#[test]
fn an_account_level_failure_of_a_file_still_fails_the_account() {
    let mut h = with_bad_file("throttled-file");
    h.load(&["github-1:1", "github-1:2"]);
    let known = h.live.data.workflows.clone();
    h.remote().file_status.insert("build.yml", 429);
    advance(METADATA_SECONDS);
    let snapshot = h.live.refresh();
    assert!(snapshot.stale);
    assert!(snapshot
        .message
        .is_some_and(|message| message.contains("GitHub-Limit erreicht")));
    assert_eq!(snapshot.workflows, known);

    // Without a network every further file would wait for its own timeout.
    let mut h = with_bad_file("unreachable-file");
    h.load(&["github-1:1", "github-1:2"]);
    h.remote().file_status.insert("build.yml", 0);
    let files = "fixture-1/contents/.github/workflows/bad.yml";
    let before = h.remote().count("github-1", files);
    advance(METADATA_SECONDS);
    let snapshot = h.live.refresh();
    assert_eq!(snapshot.connectivity, Connectivity::Offline);
    assert_eq!(h.remote().count("github-1", files), before);

    let mut h = with_bad_file("revoked-file");
    h.load(&["github-1:1", "github-1:2"]);
    h.remote().file_status.insert("build.yml", 401);
    advance(METADATA_SECONDS);
    let snapshot = h.live.refresh();
    assert_eq!(snapshot.connectivity, Connectivity::Forbidden);
}

#[test]
fn metadata_and_runs_failing_together_name_the_repository_once() {
    let mut h = Harness::new("both", Remote::new(), &["github-1"]);
    h.load(&["github-1:1"]);
    advance(METADATA_SECONDS);
    h.remote().workflows_status.insert(1, 502);
    h.remote().runs_status.insert(1, 502);
    let message = h.live.refresh().message.unwrap();
    assert!(message.contains("502"), "{message}");
    assert!(!message.contains("weitere"), "{message}");
}

#[test]
fn a_definite_answer_makes_the_workflow_not_startable_and_leaves_the_account_fresh() {
    for (name, contents, environments) in [
        ("gone", Some(404), None),
        ("blocked", Some(451), None),
        ("no-environments", None, Some(403)),
    ] {
        let mut remote = Remote::new();
        remote.workflow_source = Some(ENVIRONMENT_INPUT);
        let mut h = Harness::new(name, remote, &["github-1"]);
        h.load(&["github-1:1"]);
        assert!(h.live.data.workflows[0].dispatch);
        advance(METADATA_SECONDS);
        h.remote().contents_status = contents;
        h.remote().environments_status = environments;
        let snapshot = h.live.refresh();
        assert!(!snapshot.workflows[0].dispatch, "{name}");
        assert!(!snapshot.stale, "{name}: {:?}", snapshot.message);
    }
}
