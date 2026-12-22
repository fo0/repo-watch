//! Finds what the parser must not see in a YAML source before it is parsed.

use super::limits::{
    anchor_twice, malformed, name_unsupported, tags_unsupported, too_deep, MAX_YAML_DEPTH,
};
use super::WorkflowError;
use std::collections::BTreeSet;

/// Refuses a source that defines an anchor twice, holds a tag or nests `[`, `{` too deeply.
///
/// GitHub takes the latest definition of an anchor. The parser numbers them by how many names
/// it knows, so after a second definition an alias may resolve to an unrelated node.
pub(super) fn check(source: &str) -> Result<(), WorkflowError> {
    Scanner {
        rest: source,
        column: 0,
        flow: 0,
        blocks: vec![],
        key: None,
        named: false,
        anchors: BTreeSet::new(),
    }
    .check()
}

/// Walks the source token by token by the rules of the parser (libyaml's scanner). A `&`, `*`
/// or `!` is an anchor, alias or tag exactly where a token starts, else part of a text or a
/// comment, so both have to agree on where each token ends. A source on which the parser
/// gives up needs no agreement after that point: nothing of it is read.
struct Scanner<'a> {
    rest: &'a str,
    /// Characters before `rest` on its line.
    column: usize,
    /// How many `[` and `{` are open.
    flow: usize,
    /// The columns of the open block mappings and sequences.
    blocks: Vec<usize>,
    /// The column of the node on this line that a `:` turns into a key.
    key: Option<usize>,
    /// Whether an anchor or alias on this line set `key`: a node after it starts no key.
    named: bool,
    /// The anchors defined so far.
    anchors: BTreeSet<&'a str>,
}

/// The line ends of YAML 1.1, which the parser follows.
fn is_break(character: char) -> bool {
    matches!(character, '\n' | '\r' | '\u{85}' | '\u{2028}' | '\u{2029}')
}

impl<'a> Scanner<'a> {
    fn at(&self, index: usize) -> Option<char> {
        self.rest.chars().nth(index)
    }
    /// Whether a blank, a line end or the end of the source stands there.
    fn blank(&self, index: usize) -> bool {
        self.at(index)
            .is_none_or(|character| matches!(character, ' ' | '\t') || is_break(character))
    }
    fn skip(&mut self) {
        let mut characters = self.rest.chars();
        match characters.next() {
            Some(character) if is_break(character) => {
                self.column = 0;
                self.key = None;
                self.named = false;
            }
            _ => self.column += 1,
        }
        self.rest = characters.as_str();
    }
    /// Up to the line end, not over it.
    fn skip_line(&mut self) {
        while self.at(0).is_some_and(|character| !is_break(character)) {
            self.skip();
        }
    }
    /// The first character of the next token.
    fn next_token(&mut self) -> Option<char> {
        loop {
            match self.at(0)? {
                '#' => self.skip_line(),
                // A byte order mark may start any line.
                '\u{feff}' if self.column == 0 => self.skip(),
                _ if self.blank(0) => self.skip(),
                character => return Some(character),
            }
        }
    }
    /// `---` or `...`, which end every open block and text.
    fn document_marker(&self) -> bool {
        self.column == 0
            && (self.rest.starts_with("---") || self.rest.starts_with("..."))
            && self.blank(3)
    }
    fn open_block(&mut self, column: usize) {
        if self.flow == 0 && self.blocks.last().is_none_or(|last| *last < column) {
            self.blocks.push(column);
        }
    }

    fn check(&mut self) -> Result<(), WorkflowError> {
        while let Some(first) = self.next_token() {
            while self.flow == 0 && self.blocks.last().is_some_and(|last| *last > self.column) {
                self.blocks.pop();
            }
            if self.document_marker() || (self.column == 0 && first == '%') {
                self.blocks.clear();
                if first == '%' {
                    self.skip_line();
                } else {
                    (0..3).for_each(|_| self.skip());
                }
                continue;
            }
            match first {
                '&' | '*' => {
                    self.start_key();
                    self.named = true;
                    self.skip();
                    let name = self.take_name(first)?;
                    if first == '&' && !self.anchors.insert(name) {
                        return Err(anchor_twice(name));
                    }
                }
                '!' => return Err(tags_unsupported()),
                ',' => self.skip(),
                '?' | ':' if self.flow > 0 => self.skip(),
                ']' | '}' => {
                    self.flow = self.flow.saturating_sub(1);
                    self.skip();
                }
                '-' | '?' if self.blank(1) => {
                    self.open_block(self.column);
                    self.skip();
                }
                ':' if self.blank(1) => {
                    let column = self.key.take().unwrap_or(self.column);
                    self.open_block(column);
                    self.skip();
                }
                '|' | '>' if self.flow == 0 => self.skip_block_text(),
                _ => {
                    self.start_key();
                    match first {
                        '[' | '{' => {
                            self.flow += 1;
                            if self.flow > MAX_YAML_DEPTH {
                                return Err(too_deep());
                            }
                            self.skip();
                        }
                        '"' | '\'' => self.skip_quoted(first),
                        _ => self.skip_plain(),
                    }
                }
            }
        }
        Ok(())
    }

    fn start_key(&mut self) {
        if self.flow == 0 && !self.named {
            self.key = Some(self.column);
        }
    }

    /// The name of an anchor or alias. GitHub's parser takes more characters into it than this
    /// one (`x:`, `x.y`), so one that does not end at a blank or a flow indicator is refused.
    fn take_name(&mut self, indicator: char) -> Result<&'a str, WorkflowError> {
        let start = self.rest;
        while self
            .at(0)
            .is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        {
            self.skip();
        }
        let name = &start[..start.len() - self.rest.len()];
        let ends = self.blank(0) || self.flow > 0 && matches!(self.at(0), Some(',' | ']' | '}'));
        match (ends, name) {
            (true, name) if !name.is_empty() => Ok(name),
            (false, _) if indicator == '&' => Err(name_unsupported()),
            // No anchor has the name of such an alias, often a `*.md` without quotes.
            _ => Err(malformed()),
        }
    }

    fn skip_quoted(&mut self, quote: char) {
        self.skip();
        while let Some(character) = self.at(0) {
            self.skip();
            if quote == '"' && character == '\\' || character == quote && self.is_doubled(quote) {
                self.skip();
            } else if character == quote {
                return;
            }
        }
    }
    /// Whether the single quote just passed is followed by another: `''` stands for one.
    fn is_doubled(&self, quote: char) -> bool {
        quote == '\'' && self.at(0) == Some(quote)
    }

    /// An unquoted text goes on over every following line indented deeper than its block.
    fn skip_plain(&mut self) {
        let indent = self.blocks.last().map_or(0, |block| block + 1);
        while self.at(0) != Some('#') && !self.document_marker() {
            while !self.blank(0) {
                let ends = match self.at(0) {
                    Some(':') => self.blank(1),
                    Some(',' | '[' | ']' | '{' | '}') => self.flow > 0,
                    _ => false,
                };
                if ends {
                    return;
                }
                self.skip();
            }
            while self.at(0).is_some() && self.blank(0) {
                self.skip();
            }
            if self.rest.is_empty() || self.flow == 0 && self.column < indent {
                return;
            }
        }
    }

    /// A `|` or `>` text: its first line, or a digit after the indicator (`|2-`, `|-2`; in `|#2`
    /// it stands in a comment), sets the indentation all of its lines have; the first line with
    /// less ends it.
    fn skip_block_text(&mut self) {
        self.skip();
        let parent = self.blocks.last().copied();
        let header = self.rest.chars().take(2);
        let digit = header
            .take_while(|&c| matches!(c, '+' | '-') || c.is_ascii_digit())
            .find_map(|character| character.to_digit(10));
        let mut indent = digit.map(|digit| parent.unwrap_or(0) + digit as usize);
        let mut widest = parent.map_or(1, |block| block + 1);
        self.skip_line();
        self.skip();
        loop {
            while self.at(0) == Some(' ') && indent.is_none_or(|indent| self.column < indent) {
                self.skip();
            }
            widest = widest.max(self.column);
            match self.at(0) {
                Some(character) if is_break(character) => self.skip(),
                Some(_) if self.column == *indent.get_or_insert(widest) => self.skip_line(),
                _ => return,
            }
        }
    }
}
