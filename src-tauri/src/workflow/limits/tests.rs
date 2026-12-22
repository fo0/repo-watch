use super::*;
use crate::workflow::parse_workflow_yaml;

/// What the parser alone makes of a source, aliases followed.
fn plain(source: &str) -> Value {
    serde_yaml_ng::from_str(source).unwrap()
}

#[test]
fn aliases_are_followed_until_the_document_grows_too_large() {
    let nested = |first: &str, levels: usize| {
        let mut source = format!("- &a0 {first}\n");
        for level in 1..=levels {
            let alias = format!("*a{}", level - 1);
            source += &format!("- &a{level} [{}]\n", vec![alias; 8].join(", "));
        }
        source
    };
    let text = "x".repeat(9_000);
    for (first, fits, bursts) in [("x", 3, 6), ("x", 3, 40), (&text, 1, 2)] {
        let source = nested(first, fits);
        assert_eq!(read_document(&source), Ok(plain(&source)));
        assert_eq!(read_document(&nested(first, bursts)), Err(too_large()));
    }
    // An alias to a node around itself never ends.
    for source in ["a: &a [*a]\n", "&a\na: {b: *a}\n", "a: &a {b: {c: *a}}\n"] {
        assert!(read_document(source).is_err(), "{source}");
    }
}

#[test]
fn an_anchor_defined_twice_is_refused_because_the_parser_mixes_it_up() {
    let source = "- &a 1\n- &a 2\n- &b 3\n- *a\n";
    assert_eq!(plain(source)[3], 3, "GitHub reads 2");
    assert_eq!(read_document(source), Err(anchor_twice("a")));
    // The digit stands in a comment, so it does not end the text before its `"`.
    let hidden = "- |#9\n  \"\n- &x 1\n- &x 2\n- &y 3\n- *x # \"\n";
    assert_eq!(plain(hidden)[4], 3, "GitHub reads 2");
    assert_eq!(read_document(hidden), Err(anchor_twice("x")));
    let several = "- &a 1\n- &a-b 2\n- &A 3\n- [*a, *a-b, *A]\n";
    assert_eq!(read_document(several), Ok(plain(several)));
}

#[test]
fn a_name_github_reads_differently_is_refused() {
    // GitHub's parser takes the colon into the name: another anchor, or none it knows.
    for source in ["- &x: a\n", "- &x.y a\n", "- &é a\n"] {
        assert_eq!(read_document(source), Err(name_unsupported()), "{source}");
    }
    let unknown = ["- &x a\n- *x: b\n", "- *.md\n", "[**]\n", "- * a\n"];
    for source in unknown.into_iter().chain(["- & a\n"]) {
        assert_eq!(read_document(source), Err(malformed()), "{source}");
    }
    let key = "- &x a\n- *x : b\n- [*x, {*x : *x}]\n";
    assert_eq!(read_document(key), Ok(plain(key)));
}

#[test]
fn a_document_without_aliases_always_fits_the_budget() {
    let long = "x".repeat(MAX_WORKFLOW_BYTES);
    let keys: Vec<_> = (0..10_000).map(|key| format!("k{key}")).collect();
    let separators = format!("\"{}\"", "\\L".repeat(MAX_WORKFLOW_BYTES / 2 - 1));
    for source in [
        "?",
        "- - - -",
        &format!("{{{}}}", keys.join(",")),
        &format!("[{}]", vec!["?a"; MAX_WORKFLOW_BYTES / 3 - 1].join(",")),
        &separators,
        &long,
    ] {
        assert!(source.len() <= MAX_WORKFLOW_BYTES);
        assert_eq!(build(source), Ok(plain(source)), "{source:.40}");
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
    // Each comparison costs what the key expands to.
    let long = |count| {
        let keys = (0..count).map(|n| format!("  ? [*p, {n}.5]\n"));
        format!(
            "- &p [{}]\n-\n{}",
            ["x"; 2_000].join(", "),
            keys.collect::<String>()
        )
    };
    assert_eq!(build(&long(5)), Ok(plain(&long(5))));
    assert_eq!(build(&long(60)), Err(too_large()));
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
fn an_anchor_or_tag_is_found_wherever_the_parser_starts_a_token() {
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
        (
            "comment after a block indicator",
            "- |#9\n  \"\n- &x a # \"\n",
        ),
    ] {
        assert_eq!(read_document(source), Ok(plain(source)), "{name}");
        let tagged = source.replace("&x", "!x");
        assert_eq!(scan::check(&tagged), Err(tags_unsupported()), "{name}");
    }
}

#[test]
fn a_node_after_an_anchor_leaves_the_block_where_the_anchor_set_it() {
    // Each second `&x` stands deeper than the block, so it continues the text before it.
    for source in ["&x a: b\n  &x c\n", "a: &x b\nc: d\n &x e\n"] {
        assert_eq!(read_document(source), Ok(plain(source)), "{source}");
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

/// GitHub gives `<<` no meaning of its own; only a node to merge would be a merge key.
#[test]
fn a_text_under_the_name_of_the_merge_key_is_ordinary() {
    for value in ["'<<': a", "<<: a", "'<<':"] {
        let source = format!("on: workflow_dispatch\nenv: {{{value}}}\n");
        assert!(parse_workflow_yaml(&source).is_ok(), "{source}");
    }
    let refused = parse_workflow_yaml("on: workflow_dispatch\nenv: {<<: [a]}\n").unwrap_err();
    assert!(refused.0.contains("Merge-Keys"), "{refused:?}");
}

#[test]
fn aliases_do_not_multiply_what_the_inputs_hold() {
    let source = |length: usize| {
        let inputs = (1..25).map(|n| format!("      i{n}: {{description: *t, default: *t}}\n"));
        format!(
            "on:\n  workflow_dispatch:\n    inputs:\n      i0: {{description: &t {}}}\n{}",
            "x".repeat(length),
            inputs.collect::<String>()
        )
    };
    assert_eq!(
        parse_workflow_yaml(&source(1_300)).unwrap().inputs.len(),
        25
    );
    let refused = parse_workflow_yaml(&source(1_400));
    assert_eq!(refused.unwrap_err(), too_large());
    let options = |length: usize| {
        let inputs = (1..25).map(|n| format!("      i{n}: *i\n"));
        format!(
            "on:\n  workflow_dispatch:\n    inputs:\n      i0: &i {{type: choice, options: [{}]}}\n{}",
            "x".repeat(length),
            inputs.collect::<String>()
        )
    };
    assert!(parse_workflow_yaml(&options(2_600)).is_ok());
    let refused = parse_workflow_yaml(&options(2_700));
    assert_eq!(refused.unwrap_err(), too_large());
}

/// GitHub accepts anchors and aliases since 2025; both forms declare the same.
#[test]
fn an_alias_reads_like_the_node_its_anchor_marks() {
    let inputs = |inputs: &str| format!("on:\n  workflow_dispatch:\n    inputs:\n{inputs}");
    for (name, aliased, written) in [
        (
            "texts, numbers and lists",
            inputs("      a: {type: choice, options: &list [007, &two '02', x], default: *two}\n      b:\n        type: choice\n        options: *list\n        default: &x x\n        description: *x\n"),
            inputs("      a: {type: choice, options: [007, '02', x], default: '02'}\n      b: {type: choice, options: [7, '02', x], default: x, description: x}\n"),
        ),
        (
            "a whole input",
            inputs("      a: &input\n        type: boolean\n        default: true\n      b: *input\n"),
            inputs("      a: {type: boolean, default: true}\n      b: {type: boolean, default: true}\n"),
        ),
        (
            "a name",
            inputs("      a: {default: &name b}\n      *name : {type: number}\n"),
            inputs("      a: {default: b}\n      b: {type: number}\n"),
        ),
        (
            "the inputs of another event",
            "on:\n  workflow_call: &call\n    inputs:\n      a: {type: string, required: true}\n  workflow_dispatch: *call\n".into(),
            inputs("      a: {type: string, required: true}\n"),
        ),
        (
            "the jobs only",
            "on: &on\n- workflow_dispatch\njobs:\n  a: &job\n    runs-on: ubuntu-latest\n    env: &env\n      X: 1\n    steps:\n    - &checkout\n      uses: actions/checkout@v5\n    - &run run: |\n        echo &x *y\n      env: *env\n  b: *job\n  c:\n    steps:\n    - *checkout\n    - *run\n".into(),
            "on: workflow_dispatch\n".into(),
        ),
    ] {
        let parsed = parse_workflow_yaml(&aliased);
        assert!(parsed.as_ref().is_ok_and(|parsed| parsed.dispatch), "{name}: {parsed:?}");
        assert_eq!(parsed, parse_workflow_yaml(&written), "{name}");
    }
}
