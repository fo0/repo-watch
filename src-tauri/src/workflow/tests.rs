use super::*;

#[test]
fn accepts_event_forms_and_yaml_on_semantics() {
    for source in [
        "on: workflow_dispatch",
        "on: [push, workflow_dispatch]",
        "on:\n  workflow_dispatch:",
        "'on': {workflow_dispatch: {}}",
        "true: {workflow_dispatch: {}}",
    ] {
        assert!(parse_workflow_yaml(source).unwrap().dispatch);
    }
    assert!(
        !parse_workflow_yaml("on: [push, pull_request]")
            .unwrap()
            .dispatch
    );
}

#[test]
fn parses_all_typed_inputs_and_keeps_false_and_zero() {
    let source = "on:\n  workflow_dispatch:\n    inputs:\n      flag: {type: boolean, default: false, required: true}\n      count: {type: number, default: 0}\n      target: {type: choice, options: [linux, windows], default: linux}\n      env: {type: environment, required: true}\n      label: {type: string, default: hello}\njobs:\n  safe:\n    steps:\n      - run: |\n          echo *not_an_alias\n          echo &not_an_anchor\n";
    let mut workflow = parse_workflow_yaml(source).unwrap();
    assert_eq!(workflow.inputs.len(), 5);
    // The file names no environments; the repository lists them.
    workflow.inputs[3].options = vec!["staging".into()];
    let mut values = Inputs::new();
    values.insert("env".into(), InputValue::String("staging".into()));
    let normalized = validate_inputs(&workflow.inputs, &values).unwrap();
    assert_eq!(normalized["flag"], InputValue::Boolean(false));
    assert_eq!(normalized["count"], InputValue::Number(0.into()));
}

#[test]
fn rejects_unknown_aliases_tags_oversize_and_deep_documents() {
    for source in [
        "copy: *event\non: &event workflow_dispatch",
        "on: !!str workflow_dispatch",
        "on: [workflow_dispatch, *unknown]",
    ] {
        assert!(parse_workflow_yaml(source).is_err(), "{source}");
    }
    assert!(parse_workflow_yaml(&"x".repeat(MAX_WORKFLOW_BYTES + 1)).is_err());
    assert!(parse_workflow_yaml(&format!("on: {}0{}", "[".repeat(100), "]".repeat(100))).is_err());
}

#[test]
fn rejects_unknown_inputs_wrong_types_missing_required_and_invalid_choices() {
    let parsed = parse_workflow_yaml("on:\n  workflow_dispatch:\n    inputs:\n      flag: {type: boolean, required: true}\n      target: {type: choice, options: [linux, windows]}\n      note: {type: string, required: true, default: x}\n").unwrap();
    assert_eq!(
        validate_inputs(&parsed.inputs, &Inputs::new()).unwrap_err(),
        error("Pflichtfeld „flag“ fehlt.")
    );
    let supplied: Inputs = serde_json::from_value(serde_json::json!({"flag": "true"})).unwrap();
    let english = crate::i18n::with_locale(crate::i18n::Locale::En, || {
        validate_inputs(&parsed.inputs, &supplied).unwrap_err()
    });
    assert_eq!(english, error("Input “flag” expects true or false."));
    let long = "u".repeat(80);
    for (supplied, message) in [
        (
            serde_json::json!({"flag": "true"}),
            "Eingabe „flag“ erwartet true oder false.".to_string(),
        ),
        (
            serde_json::json!({"flag": true, "unknown": "x"}),
            "Der Workflow kennt die Eingabe „unknown“ nicht (mehr).".to_string(),
        ),
        (
            serde_json::json!({"flag": true, long.clone(): "x"}),
            format!(
                "Der Workflow kennt die Eingabe „{}…“ nicht (mehr).",
                "u".repeat(64)
            ),
        ),
        (
            serde_json::json!({"flag": true, "target": "macos"}),
            "Der Wert von „target“ ist keine der erlaubten Optionen.".to_string(),
        ),
        (
            serde_json::json!({"flag": true, "target": 1}),
            "Eingabe „target“ erwartet eine der Optionen.".to_string(),
        ),
        (
            serde_json::json!({"flag": true, "note": ""}),
            "Pflichtfeld „note“ darf nicht leer sein.".to_string(),
        ),
    ] {
        let supplied: Inputs = serde_json::from_value(supplied).unwrap();
        assert_eq!(
            validate_inputs(&parsed.inputs, &supplied).unwrap_err(),
            error(message)
        );
    }
    assert_eq!(
        parse_workflow_yaml(
            "on: {workflow_dispatch: {inputs: {x: {type: boolean, default: 'false'}}}}"
        )
        .unwrap_err(),
        error("Eingabe „x“ erwartet true oder false.")
    );
    for (source, message) in [
        (
            "on: [",
            "Workflow-YAML ist fehlerhaft oder enthält doppelte Schlüssel.",
        ),
        (
            "on: {workflow_dispatch: {inputs: {x: {type: file}}}}",
            "Eingabe „x“ hat einen nicht unterstützten Typ.",
        ),
        (
            "on: {workflow_dispatch: {inputs: {x: {type: choice, options: []}}}}",
            "Eingabe „x“ braucht mindestens eine Option.",
        ),
        (
            "on: {workflow_dispatch: {inputs: {x: {type: number, default: five}}}}",
            "Eingabe „x“ erwartet eine Zahl.",
        ),
        (
            "on: &a workflow_dispatch\nname: &a x",
            "Der YAML-Anker „a“ ist mehrfach vergeben – das unterstützt RepoWatch nicht.",
        ),
        (
            "on: {workflow_dispatch: {inputs: {x: {<<: {type: file}}}}}",
            "YAML-Merge-Keys („<<“) unterstützt GitHub Actions nicht.",
        ),
        (
            "on: !!str workflow_dispatch",
            "YAML-Tags werden nicht unterstützt.",
        ),
    ] {
        assert_eq!(
            parse_workflow_yaml(source).unwrap_err(),
            error(message),
            "{source}"
        );
    }
}

#[test]
fn shell_characters_in_plain_and_quoted_strings_are_only_metadata() {
    let source = "on: workflow_dispatch\njobs:\n  sample:\n    steps:\n      - run: echo foo && echo *glob\n      - run: 'echo &anchor *alias'\n      - run: \"echo !tag\"\n";
    assert!(parse_workflow_yaml(source).unwrap().dispatch);
}

#[test]
fn a_continued_plain_text_is_no_anchor_alias_tag_or_block() {
    for (name, rest) in [
        ("key", "    if: github.ref == 'refs/heads/main'\n      && github.actor != 'x'\n      || !cancelled()\n"),
        ("after an empty line", "    if: a\n\n      && b\n"),
        ("value below its key", "    if:\n        a\n      && b\n      *c\n"),
        ("quote", "    if: a ==\n      'x' && b ==\n      \"y\"\n"),
        ("sequence item", "    steps:\n      - if: a\n          && b\n      - echo\n        *glob\n"),
        ("flow", "    env: {a: b\n      && c, d: [e\n      *f]}\n"),
        ("dash", "    if: a\n      - b\n      && c\n"),
    ] {
        let source = format!("on: workflow_dispatch\njobs:\n  a:\n{rest}    runs-on: linux\n");
        assert!(
            parse_workflow_yaml(&source).is_ok_and(|parsed| parsed.dispatch),
            "{name}: {:?}",
            parse_workflow_yaml(&source)
        );
    }
}

#[test]
fn an_anchor_alias_or_tag_after_a_finished_text_is_still_one() {
    for rest in [
        "a: b\nc: &x d\n",
        "a: b\n&x c: d\n",
        "a:\n  b: c\n  &x d: e\n",
        "a:\n  - b: c\n    &x d: e\n",
        "a:\n  - b\n  - *x\n",
        "a:\n  -\n    &x b\n",
        "a: b # text ends here\n  &x c: d\n",
        "a: 'b'\n  &x c: d\n",
        "a: [b,\n  &x c]\n",
        "a: {b: c\n  d, e: *x}\n",
        "a: b\n  || c\nd:\n  e: &x f\n",
    ] {
        let source = format!("on: workflow_dispatch\n{rest}");
        // One that no anchor precedes, or that the parser gives up on, is malformed.
        let plain = serde_yaml_ng::from_str::<Value>(&source);
        let parsed = parse_workflow_yaml(&source);
        assert_eq!(parsed.is_ok(), plain.is_ok(), "{source}: {parsed:?}");
        let tagged = source.replace(['&', '*'], "!");
        let refused = scan::check(&tagged).unwrap_err().0;
        assert_eq!(refused, "YAML-Tags werden nicht unterstützt.", "{tagged}");
    }
    assert!(
        parse_workflow_yaml("---\n&x on: workflow_dispatch\n")
            .unwrap()
            .dispatch
    );
}

#[test]
fn an_input_without_a_telling_description_is_labelled_with_its_name() {
    for (settings, label) in [
        ("{type: string}", "x"),
        ("{description: , type: string}", "x"),
        ("{description: ' ', type: string}", "x"),
        ("{description: Version, type: string}", "Version"),
    ] {
        let source = format!("on:\n  workflow_dispatch:\n    inputs:\n      x: {settings}\n");
        let inputs = parse_workflow_yaml(&source).unwrap().inputs;
        assert_eq!(inputs[0].label, label, "{settings}");
    }
}

#[test]
fn a_choice_whose_default_is_not_listed_has_to_be_made() {
    for (default, required) in [("c", true), ("a", false), ("''", false)] {
        let source = format!(
            "on:\n  workflow_dispatch:\n    inputs:\n      x: {{type: choice, options: [a, b], default: {default}}}\n"
        );
        let inputs = parse_workflow_yaml(&source).unwrap().inputs;
        assert_eq!(inputs[0].required, required, "{default}");
        let empty = Inputs::from([("x".into(), InputValue::String("".into()))]);
        assert_eq!(
            validate_inputs(&inputs, &empty).is_ok(),
            default == "''",
            "{default}"
        );
        assert_eq!(
            validate_inputs(&inputs, &Inputs::new()).is_err(),
            required,
            "{default}"
        );
    }
}

#[test]
fn inputs_github_accepts_are_startable() {
    let text = |value: &str| Some(InputValue::String(value.into()));
    fn number(value: impl Into<serde_json::Value>) -> Option<InputValue> {
        serde_json::from_value(value.into()).ok()
    }
    for (settings, default, options) in [
        ("{type: string, required: true, default: ''}", None, vec![]),
        ("{type: string, required: true, default: ' '}", None, vec![]),
        ("{type: string, default: }", None, vec![]),
        ("{type: number, default: ''}", None, vec![]),
        ("{type: environment, default: ''}", None, vec![]),
        (
            "{type: choice, options: [18, 1.10, 1.0, true, x], default: 18}",
            text("18"),
            vec!["18", "1.1", "1", "true", "x"],
        ),
        (
            "{type: choice, options: ['', a], default: ''}",
            None,
            vec!["a"],
        ),
        (
            "{type: choice, options: [007, -010, +00, '007', \"\\x30007\"], default: 007}",
            text("7"),
            vec!["7", "-10", "0", "007", "0007"],
        ),
        (
            "{description: 5, type: string, default: ' '}",
            text(" "),
            vec![],
        ),
        ("{type: string, default: 007}", text("7"), vec![]),
        ("{type: string, default: '007'}", text("007"), vec![]),
        ("{type: number, default: '5'}", number(5), vec![]),
        ("{type: number, default: 007}", number(7), vec![]),
        ("{type: number, default: ' -1.5 '}", number(-1.5), vec![]),
        (
            "{type: choice, options: [a, b], default: c}",
            None,
            vec!["a", "b"],
        ),
        (
            "{type: choice, required: true, options: [b, a, b, 1.10, 1.1], default: a}",
            text("a"),
            vec!["b", "a", "1.1"],
        ),
    ] {
        let source = format!("on:\n  workflow_dispatch:\n    inputs:\n      x: {settings}\n");
        let spec = &parse_workflow_yaml(&source).unwrap().inputs[0];
        assert_eq!(spec.default, default, "{settings}");
        assert_eq!(spec.options, options, "{settings}");
    }
    let source = "on:\n  workflow_dispatch:\n    inputs:\n      x: {required: true, default: ''}\n";
    let specs = parse_workflow_yaml(source).unwrap().inputs;
    let supplied = |value: &str| Inputs::from([("x".into(), InputValue::String(value.into()))]);
    assert!(validate_inputs(&specs, &supplied("")).is_err());
    assert!(validate_inputs(&specs, &supplied("1.2")).is_ok());
}

#[test]
fn secret_detection_covers_case_separators_and_token_values() {
    for key in [
        "token",
        "GitHubToken",
        "api_key",
        "client-secret",
        "PASSWORD",
    ] {
        let values = Inputs::from([(key.into(), InputValue::String("hidden".into()))]);
        assert!(validate_non_secret_inputs(&values).is_err());
    }
    let values = Inputs::from([("version".into(), InputValue::String("ghp_example".into()))]);
    assert!(validate_non_secret_inputs(&values).is_err());
}

#[test]
fn an_input_without_a_choice_takes_no_value_and_blocks_only_when_required() {
    let mut inputs = parse_workflow_yaml(
        "on:\n  workflow_dispatch:\n    inputs:\n      target: {type: environment}\n      stage: {type: environment, required: true}\n",
    )
    .unwrap()
    .inputs;
    for input in &mut inputs {
        input.note = Some("Fixture-Hinweis.".into());
    }
    let supplied = |name: &str, value: &str| {
        Inputs::from([(name.to_string(), InputValue::String(value.into()))])
    };
    assert_eq!(
        validate_inputs(&inputs[..1], &supplied("target", "production"))
            .unwrap_err()
            .0,
        "„target“: Fixture-Hinweis."
    );
    assert!(validate_inputs(&inputs[..1], &supplied("target", " ")).is_ok());
    assert!(validate_inputs(&inputs[..1], &Inputs::new()).is_ok());
    assert_eq!(
        validate_inputs(&inputs[1..], &Inputs::new()).unwrap_err().0,
        "Pflichtfeld „stage“ fehlt."
    );
}

#[test]
fn an_input_without_a_choice_still_takes_its_declared_default() {
    let mut inputs = parse_workflow_yaml(
        "on:\n  workflow_dispatch:\n    inputs:\n      target: {type: environment, default: production}\n",
    )
    .unwrap()
    .inputs;
    inputs[0].note = Some("Fixture-Hinweis.".into());
    let supplied =
        |value: &str| Inputs::from([("target".to_string(), InputValue::String(value.into()))]);
    assert!(validate_inputs(&inputs, &supplied("production")).is_ok());
    assert!(validate_inputs(&inputs, &Inputs::new()).is_ok());
    assert_eq!(
        validate_inputs(&inputs, &supplied("staging"))
            .unwrap_err()
            .0,
        "„target“: Fixture-Hinweis."
    );
}

#[test]
fn an_empty_choice_number_or_environment_is_sent_as_nothing() {
    let parsed = parse_workflow_yaml("on:\n  workflow_dispatch:\n    inputs:\n      channel: {type: choice, options: [beta, stable]}\n      retries: {type: number}\n      target: {type: environment}\n      note: {type: string, default: hello}\n").unwrap();
    let supplied: Inputs = serde_json::from_value(
        serde_json::json!({"channel": "", "retries": "", "target": " ", "note": ""}),
    )
    .unwrap();
    // A text may be empty on purpose; its default must not come back.
    assert_eq!(
        validate_inputs(&parsed.inputs, &supplied).unwrap(),
        Inputs::from([("note".into(), InputValue::String(String::new()))])
    );
}

#[test]
fn an_emptied_input_with_a_default_is_refused_instead_of_starting_with_it() {
    for (settings, message) in [
        (
            "{type: number, default: 3}",
            "Eingabe „x“ darf nicht leer sein – sonst gilt ihr Standardwert.",
        ),
        (
            "{type: choice, options: [a, b], default: b}",
            "Eingabe „x“ darf nicht leer sein – sonst gilt ihr Standardwert.",
        ),
        (
            "{type: environment, default: production}",
            "Eingabe „x“ darf nicht leer sein – sonst gilt ihr Standardwert.",
        ),
        (
            "{type: choice, options: [a, b], required: true}",
            "Pflichtfeld „x“ darf nicht leer sein.",
        ),
    ] {
        let source = format!("on:\n  workflow_dispatch:\n    inputs:\n      x: {settings}\n");
        let specs = parse_workflow_yaml(&source).unwrap().inputs;
        let emptied = Inputs::from([("x".into(), InputValue::String(String::new()))]);
        assert_eq!(
            validate_inputs(&specs, &emptied).unwrap_err(),
            error(message),
            "{settings}"
        );
    }
}

#[test]
fn pin_inputs_are_bounded_in_count_and_characters() {
    let text = |chars: usize| InputValue::String("ä".repeat(chars));
    let widest: Inputs = (0..MAX_INPUTS)
        .map(|index| {
            let name = format!("{index:0>width$}", width = MAX_INPUT_NAME_BYTES);
            (name, text(MAX_PIN_INPUT_VALUE_CHARS))
        })
        .collect();
    assert!(validate_pin_inputs(&widest).is_ok());
    let mut crowded = widest.clone();
    crowded.insert("extra".into(), InputValue::Boolean(true));
    assert_eq!(
        validate_pin_inputs(&crowded).unwrap_err().0,
        "Ein Favorit speichert höchstens 25 Eingaben."
    );
    let long_name = Inputs::from([("n".repeat(MAX_INPUT_NAME_BYTES + 1), text(1))]);
    assert_eq!(
        validate_pin_inputs(&long_name).unwrap_err().0,
        "Eingabenamen eines Favoriten dürfen höchstens 128 Zeichen lang sein."
    );
    let long_value = Inputs::from([("notes".to_string(), text(MAX_PIN_INPUT_VALUE_CHARS + 1))]);
    assert_eq!(
        validate_pin_inputs(&long_value).unwrap_err().0,
        "Eingabewerte eines Favoriten dürfen höchstens 8000 Zeichen lang sein."
    );
}

#[derive(serde::Deserialize)]
struct Vector {
    name: String,
    input: InputSpec,
    supplied: Inputs,
    /// What GitHub gets; `None` when the start is refused.
    sent: Option<Inputs>,
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Vectors {
    inputs: Vec<Vector>,
    secret_names: Vec<String>,
    other_names: Vec<String>,
}

#[test]
fn inputs_and_secret_names_follow_the_vectors_shared_with_the_panel() {
    let vectors: Vectors =
        serde_json::from_str(include_str!("../../../fixtures/dispatch-inputs.json")).unwrap();
    for vector in vectors.inputs {
        let sent = validate_inputs(&[vector.input], &vector.supplied).ok();
        assert_eq!(sent, vector.sent, "{}", vector.name);
    }
    for name in vectors.secret_names {
        assert!(sensitive_key(&name), "{name}");
    }
    for name in vectors.other_names {
        assert!(!sensitive_key(&name), "{name}");
    }
}
