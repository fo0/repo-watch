use super::*;
use crate::workflow::parse_workflow_yaml;

#[test]
fn an_alias_that_reaches_the_parser_ends_at_the_budget() {
    let aliases = |name: &str| vec![format!("*{name}"); 8].join(", ");
    let nested = format!(
        "a: &a [x, x, x, x, x, x, x, x]\nb: &b [{}]\nc: [{}]\n",
        aliases("a"),
        aliases("b")
    );
    let long = format!("a: &a {}\nb: [{}]\n", "x".repeat(99), aliases("a"));
    for source in [&nested, &long] {
        assert!(serde_yaml_ng::from_str::<Value>(source).is_ok(), "{source}");
        assert_eq!(build(source), Err(aliases_unsupported()), "{source}");
    }
    assert!(build("a: &a [*a]\n").is_err(), "an alias to itself");
}

#[test]
fn a_document_without_aliases_always_fits_the_budget() {
    let long = "x".repeat(MAX_WORKFLOW_BYTES);
    let keys: Vec<_> = ('a'..='z').map(String::from).collect();
    let separators = format!("\"{}\"", "\\L".repeat(99));
    for source in [
        "?",
        "- - - -",
        &format!("{{{}}}", keys.join(",")),
        &format!("[{}]", ["?a"; 99].join(",")),
        &separators,
        &long,
    ] {
        let parsed: Value = serde_yaml_ng::from_str(source).unwrap();
        assert_eq!(build(source), Ok(parsed), "{source:.40}");
    }
}

#[test]
fn many_keys_that_are_slow_to_look_up_end_at_the_budget() {
    fn keys(count: usize, key: fn(usize) -> String) -> String {
        (0..count).map(|n| format!("? {}\n", key(n))).collect()
    }
    let slow: [fn(usize) -> String; 3] = [
        |n| format!("{n}.5"),
        |n| format!("[{n}.5]"),
        |n| format!("{{{n}.5: }}"),
    ];
    for key in slow {
        assert!(build(&keys(20, key)).is_ok(), "{}", key(0));
        assert!(build(&keys(3_000, key)).is_err(), "{}", key(0));
    }
    assert!(build(&keys(3_000, |n| n.to_string())).is_ok());
    assert!(build(&keys(3_000, |n| format!("'{n}.5'"))).is_ok());
}

#[test]
fn nesting_ends_at_the_same_depth_in_every_form() {
    for (open, close) in [("- ", ""), ("[", "]"), ("? ", "")] {
        let nested = |depth: usize| format!("{}a{}", open.repeat(depth), close.repeat(depth));
        assert!(read_document(&nested(MAX_YAML_DEPTH)).is_ok(), "{open}");
        for depth in [MAX_YAML_DEPTH + 1, 500] {
            assert_eq!(read_document(&nested(depth)), Err(too_deep()), "{open}");
        }
    }
}

#[test]
fn an_anchor_is_found_wherever_the_parser_starts_a_token() {
    for (name, source) in [
        ("# in a text after a dash", "a: [b-#, &x c]\n"),
        ("# in a text after a colon", "a: [b:#, &x c]\n"),
        ("carriage return", "a: b # c\rd: &x e\n"),
        ("next line", "a: b # c\u{85}d: &x e\n"),
        ("line separator", "a: b # c\u{2028}d: &x e\n"),
        ("paragraph separator", "a: b # c\u{2029}d: &x e\n"),
        ("byte order mark", "\u{feff}&x a: b\n"),
        ("byte order mark on a later line", "# a\n\u{feff}&x b: c\n"),
        ("document marker", "--- &x\na: b\n"),
        ("doubled quote", "a: 'b'': \" '\nc: &x d\ne: \"f\"\n"),
        ("comment after a quote", "a: 'b'# : \"\nc: &x d\ne: \"f\"\n"),
        ("escaped line end", "a: \"b\\\n\"\nc: &x d\ne: \"f\"\n"),
        ("block text after a dash", "- a: |\n  &x b: c\n"),
    ] {
        assert!(serde_yaml_ng::from_str::<Value>(source).is_ok(), "{name}");
        assert_eq!(read_document(source), Err(aliases_unsupported()), "{name}");
    }
}

#[test]
fn a_text_or_comment_may_hold_every_indicator() {
    for (name, rest) in [
        ("doubled quote", "a: 'it''s: &x'\n"),
        ("escaped quote", "a: \"\\\": &x\"\n"),
        ("block text after a dash", "a:\n- b: |\n   &x\n   *x\n"),
        ("block text of set indentation", "a: |2\n     b\n  &x\n"),
        ("block text after an empty line", "a: >-\n\n  b\n  !x\n"),
        ("comment", "a: b # &x\n# *x\n[c]: d\n"),
        ("flow key", "{a: b}: c\n  && d\n"),
        ("indented far", &format!("a: b\n{}&& c\n", " ".repeat(200))),
    ] {
        for source in [
            format!("on: workflow_dispatch\n{rest}"),
            format!("\u{feff}on: workflow_dispatch\n{rest}"),
            format!("on: workflow_dispatch\n{rest}").replace('\n', "\r\n"),
        ] {
            let parsed = parse_workflow_yaml(&source);
            assert!(
                parsed.as_ref().is_ok_and(|parsed| parsed.dispatch),
                "{name}: {parsed:?}"
            );
        }
    }
}
