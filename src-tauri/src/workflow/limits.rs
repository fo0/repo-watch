//! Reads a workflow file within fixed bounds: size, nesting and what it may expand to.
//! Anchors, aliases and tags are refused. Workflow YAML is never interpreted beyond that.

use super::{error, scan, WorkflowError, MAX_WORKFLOW_BYTES};
use crate::i18n::tr;
use serde::de::{DeserializeSeed, Deserializer, EnumAccess, Error, MapAccess, SeqAccess, Visitor};
use serde_yaml_ng::{mapping::Entry, Mapping, Value};
use std::fmt;

pub(super) const MAX_YAML_DEPTH: usize = 48;

pub(super) fn too_deep() -> WorkflowError {
    error(tr(
        "Workflow-YAML ist zu tief verschachtelt.",
        "Workflow YAML is nested too deeply.",
    ))
}

pub(super) fn aliases_unsupported() -> WorkflowError {
    error(tr(
        "YAML-Anker und -Aliase werden nicht unterstützt.",
        "YAML anchors and aliases are not supported.",
    ))
}

pub(super) fn tags_unsupported() -> WorkflowError {
    error(tr(
        "YAML-Tags werden nicht unterstützt.",
        "YAML tags are not supported.",
    ))
}

pub(super) fn read_document(source: &str) -> Result<Value, WorkflowError> {
    if source.len() > MAX_WORKFLOW_BYTES {
        return Err(error(tr(
            "Workflow-YAML ist größer als 64 KiB.",
            "Workflow YAML is larger than 64 KiB.",
        )));
    }
    // The parser skips it as well; without it both count the same columns.
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    scan::check(source)?;
    build(source)
}

/// Builds the document within a budget the source sets. The parser follows an alias on every
/// use, so `scan` alone must not stand between a small file and the memory: a missed alias
/// ends here while the document is built, before it grows past the budget.
pub(super) fn build(source: &str) -> Result<Value, WorkflowError> {
    let mut budget = Budget {
        // Without aliases a node or a byte of text costs source bytes; the densest forms
        // (`{a,b}`, `"\L"`) reach one and a half per byte, a lone indicator a few more.
        left: source.len() * 2 + 16,
        refused: None,
    };
    let root = Node {
        source,
        budget: &mut budget,
        depth: 0,
    };
    root.deserialize(serde_yaml_ng::Deserializer::from_str(source))
        .map_err(|_| {
            budget.refused.unwrap_or_else(|| {
                error(tr(
                    "Workflow-YAML ist fehlerhaft oder enthält doppelte Schlüssel.",
                    "Workflow YAML is malformed or has duplicate keys.",
                ))
            })
        })
}

struct Budget {
    left: usize,
    /// Why the document was given up; the parser's own error cannot carry it.
    refused: Option<WorkflowError>,
}

impl Budget {
    fn refuse<E: Error>(&mut self, reason: WorkflowError) -> E {
        self.refused = Some(reason);
        E::custom("refused")
    }
    fn spend<E: Error>(&mut self, cost: usize) -> Result<(), E> {
        match self.left.checked_sub(cost) {
            Some(left) => self.left = left,
            None => return Err(self.refuse(aliases_unsupported())),
        }
        Ok(())
    }
}

/// The place of one node: takes any value like `Value` itself does, and pays for it first.
struct Node<'a> {
    source: &'a str,
    budget: &'a mut Budget,
    depth: usize,
}

impl Node<'_> {
    fn child(&mut self) -> Node<'_> {
        Node {
            source: self.source,
            budget: self.budget,
            depth: self.depth + 1,
        }
    }
    /// Whether `text`, a part of the source, stands there in quotes.
    fn is_quoted(&self, text: &str) -> bool {
        let start = (text.as_ptr() as usize).wrapping_sub(self.source.as_ptr() as usize);
        let after = self.source.as_bytes().get(start.wrapping_add(text.len()));
        matches!(after, Some(b'"' | b'\''))
    }
}

impl<'de> DeserializeSeed<'de> for Node<'_> {
    type Value = Value;

    fn deserialize<D: Deserializer<'de>>(self, deserializer: D) -> Result<Value, D::Error> {
        if self.depth > MAX_YAML_DEPTH {
            return Err(self.budget.refuse(too_deep()));
        }
        self.budget.spend(1)?;
        deserializer.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for Node<'_> {
    type Value = Value;

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("any YAML value")
    }
    fn visit_unit<E: Error>(self) -> Result<Value, E> {
        Ok(Value::Null)
    }
    fn visit_none<E: Error>(self) -> Result<Value, E> {
        Ok(Value::Null)
    }
    fn visit_bool<E: Error>(self, value: bool) -> Result<Value, E> {
        Ok(Value::Bool(value))
    }
    fn visit_i64<E: Error>(self, value: i64) -> Result<Value, E> {
        Ok(Value::Number(value.into()))
    }
    fn visit_u64<E: Error>(self, value: u64) -> Result<Value, E> {
        Ok(Value::Number(value.into()))
    }
    fn visit_f64<E: Error>(self, value: f64) -> Result<Value, E> {
        Ok(Value::Number(value.into()))
    }
    /// The parser takes a whole number with leading zeros for a text. GitHub's reads it as
    /// decimal unless it is quoted, so an option `007` is `7`.
    fn visit_borrowed_str<E: Error>(self, text: &'de str) -> Result<Value, E> {
        match text.parse::<i64>() {
            Ok(number) if !self.is_quoted(text) => self.visit_str(&number.to_string()),
            _ => self.visit_str(text),
        }
    }
    fn visit_str<E: Error>(self, text: &str) -> Result<Value, E> {
        self.budget.spend(text.len())?;
        Ok(Value::String(text.to_owned()))
    }
    fn visit_seq<A: SeqAccess<'de>>(mut self, mut items: A) -> Result<Value, A::Error> {
        let mut sequence = vec![];
        while let Some(item) = items.next_element_seed(self.child())? {
            sequence.push(item);
        }
        Ok(Value::Sequence(sequence))
    }
    fn visit_map<A: MapAccess<'de>>(mut self, mut entries: A) -> Result<Value, A::Error> {
        let mut mapping = Mapping::new();
        while let Some(key) = entries.next_key_seed(self.child())? {
            if is_slow_key(&key) {
                let left = self.budget.left.checked_sub(mapping.len());
                self.budget.left = left.ok_or_else(|| A::Error::custom("unusual keys"))?;
            }
            match mapping.entry(key) {
                Entry::Occupied(_) => return Err(A::Error::custom("duplicate key")),
                Entry::Vacant(entry) => entry.insert(entries.next_value_seed(self.child())?),
            };
        }
        Ok(Value::Mapping(mapping))
    }
    /// How the parser hands over a tagged value.
    fn visit_enum<A: EnumAccess<'de>>(self, _: A) -> Result<Value, A::Error> {
        Err(self.budget.refuse(tags_unsupported()))
    }
}

/// Whether the map finds a key only by comparing it with every other: a list, a mapping or a
/// fraction. Each pays for that, or a small file full of them would take seconds.
fn is_slow_key(key: &Value) -> bool {
    match key {
        Value::Sequence(_) | Value::Mapping(_) => true,
        Value::Number(number) => number.is_f64(),
        _ => false,
    }
}

#[cfg(test)]
mod tests;
